import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogle } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { defaultSettingsMiddleware, generateText, streamText, wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from 'ai'
import { customCredentialSlot, customModelsOf } from '../shared/custom-models'
import { astrBotChatPresets } from '../shared/astrbot-chat-presets'
import { lowestTranslationReasoningLevel, workspaceChatConnection, workspaceTranslationReasoningLevel } from '../shared/model-workspace'
import { CHATGPT_PLAN_ENDPOINT, CHATGPT_PLAN_SERVICE } from '../shared/chatgpt-plan'
import { localChatSettingsOf } from '../shared/language-model'
import type { CustomTranslationModel } from '../shared/settings'
import type { DirectModelServices } from './direct-model'
import { measureCloudFetch } from './gateway-performance'

export interface GatewayLanguageModel {
  profile: Pick<CustomTranslationModel, 'id' | 'model' | 'endpoint' | 'apiFormat' | 'contextWindow' | 'maxOutputTokens'>
  name: string
  local: boolean
  streamOnly?: boolean
  model(effort: string, purpose?: 'translation'): LanguageModel
  redact(message: string): string
  onFailed?(listener: () => void): () => void
  close(): Promise<void>
}

const sdkReasoningLevels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

// ChatGPT plan requests use the stateless Responses preview, with a narrower payload than API keys.
const chatGptPlanUnsupportedFields = [
  'background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation',
  'multi_agent', 'previous_response_id', 'prompt', 'prompt_cache_retention', 'safety_identifier',
  'temperature', 'top_logprobs', 'top_p', 'truncation', 'user',
]

export async function generateGatewayText(lease: Pick<GatewayLanguageModel, 'streamOnly'>,
  options: Parameters<typeof generateText>[0]): Promise<string> {
  if (!lease.streamOnly) return (await generateText(options)).text

  let text = ''
  let completed = false
  const result = streamText({ ...options, onError: () => {} })
  for await (const part of result.fullStream) {
    if (part.type === 'text-delta') text += part.text
    if (part.type === 'error') throw part.error
    if (part.type === 'abort') throw options.abortSignal?.reason ?? new Error('CHATGPT_RESPONSE_INTERRUPTED')
    if (part.type === 'finish') completed = part.finishReason === 'stop'
  }
  if (!completed) throw new Error('CHATGPT_RESPONSE_INTERRUPTED')
  if (!text.trim()) throw new Error('CHATGPT_RESPONSE_EMPTY')
  return text
}

/** Provider-specific transports stay behind the gateway; callers never own a model process. */
export async function createGatewayLanguageModel(services: DirectModelServices, binding: string, signal: AbortSignal): Promise<GatewayLanguageModel> {
  const local = binding.startsWith('resource:')
  const settings = services.getSettings()
  const localSettings = local ? localChatSettingsOf(settings.modelWorkspace, binding.slice(9)) : undefined
  const saved = customModelsOf(settings.translation).find(profile => profile.id === binding.replace(/^custom:/, ''))
  let closed = false
  let failed = false
  const failures = new Set<() => void>()
  const fail = () => { if (!closed && !failed) { failed = true; for (const listener of failures) listener() } }
  let backendConnection: Awaited<ReturnType<NonNullable<DirectModelServices['openLocalLanguageModel']>>>
  try {
    if (localSettings) {
      backendConnection = await services.openLocalLanguageModel?.(binding.slice(9), signal, localSettings.contextWindow)
      if (!backendConnection) throw new Error('Local language model runtime unavailable')
    }
    const connection = backendConnection
    const profile = connection && localSettings ? { id: binding, model: binding.slice(9), endpoint: connection.endpoint,
      apiFormat: 'chat-completions' as const, contextWindow: connection.contextWindow,
      maxOutputTokens: Math.min(localSettings.maxOutputTokens, connection.contextWindow) } : saved
    if (!profile) throw new Error('Select an installed language model or a saved LLM connection')
    const workspace = workspaceChatConnection(services.getSettings().modelWorkspace, profile.id)
    if (!local && workspace?.service === CHATGPT_PLAN_SERVICE) {
      const planProfile = { ...profile, endpoint: CHATGPT_PLAN_ENDPOINT, apiFormat: 'chat-responses' as const }
      const planModel = createOpenAI({ apiKey: 'chatgpt-plan', baseURL: CHATGPT_PLAN_ENDPOINT, fetch: async (input, init) => {
          if (String(input) !== CHATGPT_PLAN_ENDPOINT + '/responses' || init?.method?.toUpperCase() !== 'POST') {
            throw new Error('CHATGPT_PLAN_UNSUPPORTED_REQUEST')
          }
          const body = JSON.parse(String(init.body))
          if (body.stream !== true) throw new Error('CHATGPT_PLAN_REQUIRES_STREAMING')
          if (!Array.isArray(body.input)) throw new Error('CHATGPT_PLAN_UNSUPPORTED_REQUEST')
          for (const field of chatGptPlanUnsupportedFields) delete body[field]
          for (const item of body.input) if (item?.role === 'system') item.role = 'developer'
          body.store = false
          const token = await services.getChatGptPlanToken?.(workspace.id)
          if (!token) throw new Error('CHATGPT_SIGN_IN_REQUIRED')
          init.signal?.throwIfAborted()
          const headers = new Headers(init.headers)
          headers.set('Authorization', 'Bearer ' + token)
          return measureCloudFetch(profile.model, fetch)(CHATGPT_PLAN_ENDPOINT + '/responses',
            { ...init, headers, body: JSON.stringify(body), redirect: 'error' })
        } }).responses(profile.model)
      return { profile: planProfile, local: false, streamOnly: true, name: saved?.name ?? profile.model, redact: message => message.slice(0, 1000),
        model: () => wrapLanguageModel({ model: planModel,
          middleware: [
            { specificationVersion: 'v4', transformParams: async ({ params }) => {
              // Disable stored references before the SDK converts local conversation history.
              const openai = { ...params.providerOptions?.openai }
              delete openai.conversation
              delete openai.previousResponseId
              const tools = params.tools?.map(tool => {
                if (tool.type !== 'function' || tool.providerOptions?.openai?.namespace) return tool
                return { ...tool, providerOptions: { ...tool.providerOptions, openai: {
                  ...tool.providerOptions?.openai,
                  namespace: { name: 'nola', description: 'Nola Translator tools' },
                } } }
              })
              return { ...params, tools, providerOptions: { ...params.providerOptions,
                openai: { ...openai, store: false, systemMessageMode: 'developer' },
              } }
            }, wrapStream: async ({ params, model }) => {
              const result = await model.doStream({ ...params, includeRawChunks: true })
              let terminal = false
              return { ...result, stream: result.stream.pipeThrough(new TransformStream({
                transform(part, controller) {
                  if (part.type === 'raw') {
                    const event = part.rawValue as { type?: string } | undefined
                    terminal ||= event?.type === 'response.completed' || event?.type === 'response.incomplete'
                      || event?.type === 'response.failed' || event?.type === 'error'
                    if (!params.includeRawChunks) return
                  }
                  if (part.type === 'error') terminal = true
                  if (part.type === 'finish' && !terminal) throw new Error('CHATGPT_RESPONSE_INTERRUPTED')
                  controller.enqueue(part)
                },
              })) }
            } },
          ] }),
        close: async () => {} }
    }
    const apiKey = local ? '' : await services.getCredential(customCredentialSlot(profile.id, services.getSettings().modelWorkspace))
    signal.throwIfAborted()
    const preset = astrBotChatPresets.find(item => item.id === workspace?.service)
    const tokenPlan = profile.apiFormat === 'anthropic' && (preset?.id === 'minimax-token-plan'
      || preset?.id === 'minimax-token-plan-global' || preset?.id === 'xiaomi-token-plan')
    const headers = {
      ...(preset && 'headers' in preset ? preset.headers : {}),
      ...(preset?.id === 'kimi-code' || preset?.id === 'kimi-code-global' ? { 'User-Agent': 'astrbot/4.29.4' } : {}),
      ...(tokenPlan ? { Authorization: 'Bearer ' + apiKey } : {}),
    }
    const providerFetch = measureCloudFetch(profile.model, (input, init) => {
      const outgoingHeaders = new Headers(init?.headers)
      for (const [key, value] of Object.entries(headers)) if (value !== undefined) outgoingHeaders.set(key, value)
      return fetch(input, { ...init, headers: outgoingHeaders, redirect: 'error',
        signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), AbortSignal.timeout((preset && 'timeout' in preset ? preset.timeout : 120) * 1000)]) })
    })
    const standardFetch = preset ? providerFetch : measureCloudFetch(profile.model, fetch)
    const baseURL = profile.endpoint.replace(/\/+$/, '')
    const host = URL.canParse(baseURL) ? new URL(baseURL).hostname : undefined
    const openRouter = workspace?.service === 'openrouter' || host === 'openrouter.ai'
    const deepseek = ['deepseek', 'deepseek-responses', 'deepseek-anthropic'].some(service => service === workspace?.service)
      || host === 'api.deepseek.com'
    const minimax = workspace?.service.startsWith('minimax-') || host === 'api.minimax.cn'
      || host === 'api.minimax.io' || host === 'api.minimax.chat'
    const configuredReasoning = localSettings
      ? lowestTranslationReasoningLevel(settings.modelWorkspace?.localChat?.[binding.slice(9)]?.reasoningLevels)
      : workspaceTranslationReasoningLevel(workspace, profile.id)
    return { profile, local, name: saved?.name ?? profile.model, redact: message => (apiKey ? message.replaceAll(apiKey, '[redacted]') : message).slice(0, 1000),
      onFailed: listener => { failures.add(listener); if (failed) queueMicrotask(listener); return () => { failures.delete(listener) } },
      model: (effort, purpose) => {
        if (closed || failed) throw new Error('LLM service is stopped')
        const translationReasoning = purpose === 'translation' ? configuredReasoning : undefined
        const enableThinking = translationReasoning?.toLowerCase() === 'enabled'
        if (localSettings) return createOpenAICompatible({ name: 'llama.cpp', baseURL, includeUsage: true,
          fetch: async (input, init) => {
            const headers = new Headers(init?.headers)
            for (const [key, value] of Object.entries(backendConnection?.headers ?? {})) headers.set(key, value)
            try {
              const response = await fetch(input, { ...init, headers, redirect: 'error' })
              if (response.status === 502 && !init?.signal?.aborted) fail()
              return response
            }
            catch (error) { if (!init?.signal?.aborted) fail(); throw error }
          },
          transformRequestBody: body => ({ ...body, parallel_tool_calls: false,
            chat_template_kwargs: { enable_thinking: localSettings.reasoningLevels.includes('enabled')
              && (!localSettings.reasoningLevels.includes('disabled') || ['enabled', 'medium', 'high'].includes(translationReasoning ?? effort)) } }) }).chatModel(profile.model)

        const sdkReasoning = sdkReasoningLevels.find(level => level === translationReasoning)
        const reasoningMiddleware: LanguageModelMiddleware[] = sdkReasoning ? [{ specificationVersion: 'v4',
          transformParams: async ({ params }) => ({ ...params, reasoning: sdkReasoning }),
        }] : []
        if (workspace?.protocol === 'google-native') {
          const url = /\/v1(?:beta|alpha)?$/.test(baseURL) ? baseURL : `${baseURL}/v1beta`
          const safetySettings = ['HARASSMENT', 'HATE_SPEECH', 'SEXUALLY_EXPLICIT', 'DANGEROUS_CONTENT']
            .map(name => ({ category: 'HARM_CATEGORY_' + name, threshold: 'BLOCK_MEDIUM_AND_ABOVE' }))
          const thinkingConfig = purpose === 'translation' ? undefined : /^gemini-2\.5/.test(profile.model) ? { thinkingBudget: 0 }
            : /^gemini-3[.-]/.test(profile.model) ? { thinkingLevel: 'HIGH' } : undefined
          return wrapLanguageModel({ model: createGoogle({ apiKey, baseURL: url, fetch: providerFetch })(profile.model),
            middleware: [defaultSettingsMiddleware({ settings: { providerOptions: { google: {
              safetySettings, ...(thinkingConfig ? { thinkingConfig } : {}),
            } } } }), ...reasoningMiddleware],
          })
        }
        const azure = workspace?.protocol === 'azure-openai'
        if (!azure && profile.apiFormat === 'anthropic') {
          const model = createAnthropic({ apiKey: apiKey || 'no-key',
            baseURL: baseURL.endsWith('/v1') ? baseURL : `${baseURL}/v1`, headers, fetch: standardFetch })(profile.model)
          const effort = sdkReasoning === 'minimal' ? undefined : sdkReasoning
          if ((deepseek || minimax) && (enableThinking || effort)) {
            return wrapLanguageModel({ model, middleware: defaultSettingsMiddleware({
              settings: { providerOptions: { anthropic: {
                thinking: { type: minimax ? 'adaptive' : 'enabled' }, ...(effort ? { effort } : {}),
              } } },
            }) })
          }
          return sdkReasoning ? wrapLanguageModel({ model, middleware: reasoningMiddleware }) : model
        }
        if (!azure && profile.apiFormat === 'ollama') return createOpenAICompatible({ name: 'ollama', baseURL: `${baseURL}/v1`,
          apiKey: apiKey || 'no-key', fetch: standardFetch,
          ...(translationReasoning && !enableThinking
            ? { transformRequestBody: body => ({ ...body, reasoning_effort: translationReasoning }) } : {}),
        }).chatModel(profile.model)

        const responses = !azure && profile.apiFormat === 'chat-responses'
        const openAIFetch = azure ? providerFetch : standardFetch
        // The SDK can discard declared levels for unrecognized model IDs or deployment aliases.
        const fetchWithReasoning: typeof fetch = translationReasoning ? (input, init) => {
          if (typeof init?.body !== 'string') return openAIFetch(input, init)
          const body = JSON.parse(init.body)
          if (enableThinking) {
            if (openRouter) body.reasoning = { ...body.reasoning, enabled: true }
            else if (deepseek && !responses) body.thinking = { ...body.thinking, type: 'enabled' }
            else return openAIFetch(input, init)
          } else if (responses || openRouter) {
            if (body.reasoning?.effort === translationReasoning) return openAIFetch(input, init)
            body.reasoning = { ...body.reasoning, effort: translationReasoning }
          } else {
            if (azure && body.max_tokens !== undefined) {
              body.max_completion_tokens ??= body.max_tokens
              delete body.max_tokens
            } else if (body.reasoning_effort === translationReasoning) return openAIFetch(input, init)
            body.reasoning_effort = translationReasoning
          }
          return openAIFetch(input, { ...init, body: JSON.stringify(body) })
        } : openAIFetch
        if (azure) {
          const url = new URL(`${baseURL.replace(/\/openai$/, '')}/openai/deployments/${encodeURIComponent(profile.model)}/chat/completions`)
          url.searchParams.set('api-version', workspace.workspace || '2024-05-01-preview')
          const model = createOpenAI({ apiKey, baseURL, fetch: (_input, init) => {
            const azureHeaders = new Headers(init?.headers)
            azureHeaders.delete('authorization')
            azureHeaders.set('api-key', apiKey)
            return fetchWithReasoning(url, { ...init, headers: azureHeaders })
          } }).chat(profile.model)
          return sdkReasoning ? wrapLanguageModel({ model, middleware: reasoningMiddleware }) : model
        }
        const provider = createOpenAI({ apiKey: apiKey || 'no-key', baseURL, headers, fetch: fetchWithReasoning })
        const model = responses ? provider.responses(profile.model) : provider.chat(profile.model)
        return sdkReasoning && !openRouter ? wrapLanguageModel({ model, middleware: reasoningMiddleware }) : model
      }, close: async () => {
        closed = true
        failures.clear()
        if (backendConnection) await backendConnection.release()
      } }
  } catch (error) {
    if (backendConnection) await backendConnection.release()
    throw error
  }
}
