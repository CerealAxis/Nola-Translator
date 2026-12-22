import { wrapChatGptPlan } from '../../shared/chatgpt-plan-model'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogle } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { defaultSettingsMiddleware, wrapLanguageModel, streamText, type LanguageModel, type ModelMessage, type ToolSet } from 'ai'
import { CHATGPT_PLAN_SERVICE } from '../../shared/chatgpt-plan'
import { workspaceChatConnection } from '../../shared/model-workspace'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { emitTo, listen } from '@tauri-apps/api/event'
import type { ToolServices } from '../../shared/agent-tools'
import type { AgentWorkspaceSnapshot } from '../../shared/agent-workspace'
import type { AppSettings } from '../../shared/settings'
import type { ModelGatewaySnapshot } from '../../shared/model-gateway'
import type { LanguageModelStreamRequest } from '../../shared/language-model'
import { localChatSettingsOf } from '../../shared/language-model'
import { customModelsOf } from '../../shared/custom-models'
import { streamGatewayLanguageModel, resolveLanguageModelAudio, type StreamSender } from '../../shared/workbench-stream'
import { storeInvoke } from '../stores/adapter'
import { comicInvoke } from '../comic'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
type Chunk = { id: string; chunk: string; done?: boolean }

export function resolveAudio(raw: unknown) {
  resolveLanguageModelAudio(raw)
}

// The provider SDK owns parsing and tool calls. Only Rust connects to the configured endpoint.
function transport(invoke: Invoke, model: string, lifetime: AbortSignal): typeof fetch {
  return async (_url, options) => {
    const signal = options?.signal ? AbortSignal.any([lifetime, options.signal]) : lifetime
    signal.throwIfAborted()
    if (typeof options?.body !== 'string') throw new Error('Invalid model request')
    const body = JSON.parse(options.body)
    if (model.startsWith('resource:') && Array.isArray(body.tools)) {
      for (const { function: tool } of body.tools) {
        if (!tool?.parameters) continue
        // llama.cpp expands the 2,000-line bound into an oversized grammar. Keep the Zod limit on execution.
        if (tool.name === 'show_code_diff') delete tool.parameters.properties?.lines?.maxItems
        if (tool.name === 'present' || tool.name === 'prompt_user') {
          // The UI schema repeats component documentation at the root and in $defs. Keep all constraints.
          tool.parameters = JSON.parse(JSON.stringify(tool.parameters, (key, value) =>
            key === 'description' && typeof value === 'string' ? undefined : value))
        }
      }
    }
    const id = crypto.randomUUID()
    let stop: (() => void) | undefined
    let closed = false
    const release = () => {
      closed = true
      stop?.()
      signal.removeEventListener('abort', abort)
    }
    const cancel = () => {
      if (closed) return
      release()
      void invoke('app:language-model:cancel', [id]).catch(console.error)
    }
    let controller: ReadableStreamDefaultController<Uint8Array>
    const abort = () => {
      if (closed) return
      controller.error(signal.reason)
      cancel()
    }
    const readable = new ReadableStream<Uint8Array>({
      start(value) { controller = value },
      cancel,
    })
    const encoder = new TextEncoder()
    let done = false, success = false
    const finish = () => {
      if (!closed && done && success) {
        release()
        controller.close()
      }
    }
    stop = await listen<[Chunk]>('workbench:chunk', ({ payload: [event] }) => {
      if (event.id !== id || closed) return
      if (event.chunk) controller.enqueue(encoder.encode(event.chunk))
      if (event.done) { done = true; finish() }
    })
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    else void invoke('model-gateway:chat', [{ id, model, body }]).then(() => {
      success = true
      finish()
    }, error => {
      if (!closed) { release(); controller.error(error) }
    })
    return new Response(readable, { headers: { 'content-type': 'text/event-stream' } })
  }
}

export async function stream(invoke: Invoke, request: LanguageModelStreamRequest, signal: AbortSignal,
  inferModel: ToolServices['inferModel']) {
  signal.throwIfAborted()
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const runtime = createRuntime(invoke, request.source, request.modelId, signal, settings)
  const { profile } = runtime
  const tokens = new Map<string, string>()
  const sender: StreamSender = {
    send: (channel, event) => emitTo('main', channel, [event]),
    async terminalApproval(id, value, approved) {
      const token = await invoke('workbench:approval', approved === undefined ? [id, value] : [id, value, approved])
      if (approved && typeof token === 'string') tokens.set(value.toolCallId, token)
    },
  }
  const snapshot = () => invoke('app:agent-workspace', [{ action: 'snapshot' }]) as Promise<AgentWorkspaceSnapshot>
  const tool = <T>(projectId: string | undefined, name: string, input: unknown) =>
    invoke('workbench:tool', [{ projectId, name, input }]) as Promise<T>
  const services: ToolServices = {
    getSettings: () => settings,
    inferModel,
    async listDirectModels() {
      const snapshot = await invoke('model-gateway:status', []) as ModelGatewaySnapshot
      return Object.values(snapshot.availableModels ?? {}).flat()
        .map(({ binding, kind, name }) => ({ model: binding, kind, name }))
    },
    supportsComicImages: id => settings.translation.customModels?.some(item => item.id === id && item.images) === true,
    comicReader: {
      openProject: async id => await comicInvoke('comic:open', [id], invoke) as import('../../shared/comic').ComicProject,
      async readImage(projectId, pageId, kind, signal) {
        signal.throwIfAborted()
        const url = await invoke('comic:image', [{ projectId, pageId, kind, maxPixels: 2_000_000 }]) as string
        const image = new Image()
        image.src = url
        await image.decode()
        return { data: url.slice(url.indexOf(',') + 1), width: image.naturalWidth, height: image.naturalHeight }
      },
    },
    workspace: {
      async project() {
        const state = await snapshot()
        return state.projects.find(item => item.id === state.selectedProject)
      },
      skills: async () => (await snapshot()).skills,
      definitions: async () => (await snapshot()).subagents.filter(item => item.enabled),
      canUseTerminal: async () => (await snapshot()).sandbox.available,
      record: item => { void invoke('workbench:activity', [item]).catch(console.error) },
      listProjectFiles: (path, project) => tool(project, 'list_project_files', { path }),
      readProjectFile: (path, project) => tool(project, 'read_project_file', { path }),
      readProjectAudio: (path, project) => tool(project, 'read_audio', { path }),
      async terminal(project, command, signal, toolCallId) {
        signal.throwIfAborted()
        const token = tokens.get(toolCallId)
        if (!token) throw new Error('Terminal approval is missing or expired')
        tokens.delete(toolCallId)
        const cancel = () => { void invoke('workbench:cancel', [token]).catch(console.error) }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          return JSON.stringify(await tool(project.id, 'terminal', { command, toolCallId, modelId: profile.id, token }))
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      },
    },
  }
  await streamGatewayLanguageModel(services, sender, request, signal, runtime)
}

function createRuntime(invoke: Invoke, source: string | undefined, modelId: string, signal: AbortSignal, settings: AppSettings) {
  const local = source === 'local'
  const binding = (local ? 'resource:' : 'custom:') + modelId
  const localSettings = localChatSettingsOf(settings.modelWorkspace, modelId)
  const profile = local
    ? { id: binding, model: modelId, endpoint: '', apiFormat: 'chat-completions' as const, ...localSettings }
    : customModelsOf(settings.translation).find(item => item.id === modelId)
  if (!profile) throw new Error('modelNotReady')
  const fetch = transport(invoke, binding, signal)
  const workspace = local ? undefined : workspaceChatConnection(settings.modelWorkspace, profile.id)
  const options = { baseURL: 'https://ipc.localhost', apiKey: 'ipc', fetch }
  return {
    profile, local,
    redact: (message: string) => message.slice(0, 1000),
    model(effort: string, schema?: object): LanguageModel {
      if (local || profile.apiFormat === 'ollama') return createOpenAICompatible({
        ...options, name: local ? 'llama.cpp' : 'ollama', includeUsage: true,
        transformRequestBody: body => local ? { ...body, parallel_tool_calls: false,
          ...(schema && { response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema } }, temperature: 0 }),
          chat_template_kwargs: { enable_thinking: localSettings.reasoningLevels.includes('enabled')
            && (!localSettings.reasoningLevels.includes('disabled') || ['enabled', 'medium', 'high'].includes(effort)) },
        } : body,
      }).chatModel(profile.model)
      if (workspace?.protocol === 'google-native') {
        const thinkingConfig = /^gemini-2\.5/.test(profile.model) ? { thinkingBudget: 0 }
          : /^gemini-3[.-]/.test(profile.model) ? { thinkingLevel: ['minimal', 'low', 'medium', 'high'].includes(effort) ? effort : 'high' } : undefined
        return wrapLanguageModel({ model: createGoogle(options)(profile.model),
          middleware: [defaultSettingsMiddleware({ settings: { providerOptions: { google: {
            ...(thinkingConfig ? { thinkingConfig } : {}),
          } } } })],
        })
      }
      if (profile.apiFormat === 'anthropic' && workspace?.protocol !== 'azure-openai') {
        return createAnthropic(options)(profile.model)
      }
      const provider = createOpenAI(options)
      if (workspace?.service === CHATGPT_PLAN_SERVICE) return wrapChatGptPlan(provider.responses(profile.model))
      return profile.apiFormat === 'chat-responses' && workspace?.protocol !== 'azure-openai'
        ? provider.responses(profile.model) : provider.chat(profile.model)
    },
  }
}

export async function probe(invoke: Invoke, binding: string) {
  if (!/^custom:[a-zA-Z0-9_-]{1,64}$/.test(binding)) throw new Error('invalidConfiguration')
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const signal = AbortSignal.timeout(25_000)
  const runtime = createRuntime(invoke, 'custom', binding.slice(7), signal, settings)
  const output = streamText({
    model: runtime.model('disabled'), prompt: 'Reply with OK.', abortSignal: signal,
    maxOutputTokens: Math.min(32, runtime.profile.maxOutputTokens), maxRetries: 0, onError: () => {},
  })
  for await (const part of output.fullStream) {
    if (part.type === 'error') throw part.error
  }
  if (signal.aborted) throw new Error('REQUEST_TIMEOUT')
  return {}
}

export async function generate(invoke: Invoke, settings: AppSettings, binding: string, messages: ModelMessage[], signal: AbortSignal) {
  const local = binding.startsWith('resource:')
  if (!local && !binding.startsWith('custom:')) throw new Error('modelUnavailable')
  const runtime = createRuntime(invoke, local ? 'local' : 'custom', binding.slice(binding.indexOf(':') + 1), signal, settings)
  const result = streamText({
    model: runtime.model('auto'), messages, abortSignal: signal, maxOutputTokens: runtime.profile.maxOutputTokens,
  })
  let text = ''
  for await (const part of result.fullStream) {
    if (part.type === 'error') throw part.error
    if (part.type === 'text-delta') text += part.text
  }
  signal.throwIfAborted()
  return text
}

/** Assistant requests have no access to the workbench's project or command tools. */
export async function assistantCompletion(invoke: Invoke, settings: AppSettings, binding: string,
  messages: ModelMessage[], signal: AbortSignal, options: {
    effort?: string; web?: boolean; onText?: (text: string) => void; schema?: object
  } = {}) {
  const local = binding.startsWith('resource:')
  if (!local && !binding.startsWith('custom:')) throw new Error('llm')
  const id = binding.slice(binding.indexOf(':') + 1)
  const runtime = createRuntime(invoke, local ? 'local' : 'custom', id, signal, settings)
  const effort = options.effort ?? 'auto'
  const google = !local && workspaceChatConnection(settings.modelWorkspace, id)?.protocol === 'google-native'
  const search: ToolSet | undefined = options.web && !local
    ? google ? { google_search: createGoogle().tools.googleSearch({}), url_context: createGoogle().tools.urlContext({}) }
      : runtime.profile.apiFormat === 'chat-responses' ? { web_search: createOpenAI().tools.webSearch({}) } : undefined
    : undefined
  if (options.web && !search) throw new Error('web')
  const result = streamText({
    model: runtime.model(effort, options.schema), abortSignal: signal, tools: search, maxRetries: 0,
    instructions: messages.filter(message => message.role === 'system').map(message => message.content).join('\n'),
    messages: messages.filter(message => message.role !== 'system'),
    maxOutputTokens: runtime.profile.maxOutputTokens,
    ...(!local && !google && /^(minimal|low|medium|high|xhigh|max)$/.test(effort) ? {
      providerOptions: runtime.profile.apiFormat === 'anthropic' ? { anthropic: { effort } } : { openai: { reasoningEffort: effort } },
    } : {}),
  })
  let text = ''
  for await (const part of result.fullStream) {
    signal.throwIfAborted()
    if (part.type === 'error') throw part.error
    if (part.type === 'finish' && ['length', 'content-filter', 'error', 'tool-calls'].includes(part.finishReason)) throw new Error('incomplete')
    if (part.type === 'text-delta') {
      text += part.text
      options.onText?.(text)
    }
  }
  signal.throwIfAborted()
  if (!text.trim()) throw new Error('empty')
  return text
}
