import { track } from './activity'
import { cloudModelListRequestSchema, cloudModelProbeRequestSchema } from '../shared/cloud-model-tools'
import { chatGptPlanRequest } from '../shared/chatgpt-plan'
import { modelCardExcerpt } from '../shared/hub-model-card'
import { directModelRequestSchema, workspaceActionSchema, type DirectModelRequest, type DirectModelResult } from '../shared/agent-workspace'
import { languageModelStreamRequestSchema } from '../shared/language-model'
import { translateDocument } from '../shared/document-translation'
import { resolveGlossaryTerms } from '../shared/glossary-match'
import type { GlossaryDocument } from '../shared/glossary'
import { protectTranslation, type WordRulesDocument } from '../shared/word-rules'
import type { TextProcessingConfig } from '../shared/text-processing'
import { storeInvoke } from './stores/adapter'
import { comicInvoke } from './comic'
import { textProcessing } from './text-prepare'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
const pending = new Map<string, AbortController>()

export async function infer(invoke: Invoke, input: DirectModelRequest, signal: AbortSignal, inspect = false,
  translate?: (prepared: DirectModelRequest) => Promise<DirectModelResult>): Promise<DirectModelResult> {
  const scenario = input.scenario ?? 'tool'
  const scene = input.textScene === 'voice-translate' ? input.textScene : scenario
  const { source = 'auto', target = 'zh' } = input
  const request = { ...input }
  signal.throwIfAborted()
  const prepared = request.kind === 'mt' && !request.image && request.text && !inspect
    ? await textProcessing(invoke, await storeInvoke('text-processing:snapshot', [], invoke) as TextProcessingConfig)
      .prepare(scene, { model: request.model, text: request.text, source, target }, signal)
    : undefined
  if (prepared?.skip) return { text: prepared.text }
  if (prepared) request.text = prepared.text
  const protectedText = request.kind === 'mt' && request.text && !inspect && prepared?.protect !== false
    ? protectTranslation(await storeInvoke('word-rules:snapshot', [], invoke) as WordRulesDocument, request.text, source, { scenario })
    : undefined
  if (request.kind === 'mt' && !request.image && request.glossary === undefined) {
    const library = await storeInvoke('glossary:snapshot', [], invoke) as GlossaryDocument
    request.glossary = resolveGlossaryTerms(library, {
      text: protectedText?.matchText ?? request.text ?? '', targetLanguage: target,
      context: { scenario }, selection: { mode: prepared?.glossary === false ? 'off' : 'auto' },
    }).terms
  }
  if (protectedText) request.text = protectedText.text
  signal.throwIfAborted()
  const cancel = () => { void invoke('app:language-model:cancel', [request.id]).catch(console.error) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = translate ? await translate(request) : await invoke('app:direct-model', [request, inspect]) as DirectModelResult
    signal.throwIfAborted()
    const text = protectedText ? protectedText.restore(result.text ?? '') : result.text
    return { ...result, text: prepared ? await prepared.finish(text) : text }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

async function direct(invoke: Invoke, raw: unknown, inspect: boolean) {
  const request = directModelRequestSchema.parse(raw)
  if (pending.has(request.id)) throw new Error('Duplicate model request')
  const controller = new AbortController()
  pending.set(request.id, controller)
  track(request.id, 'workbench', async () => { controller.abort() })
  try {
    if (!inspect && request.scenario === 'document' && request.kind === 'mt' && !request.image) {
      return await translateDocument(request, (input, signal) => infer(invoke, input, signal), controller.signal)
    }
    return await infer(invoke, request, controller.signal, inspect)
  } finally {
    pending.delete(request.id)
    track(request.id, 'workbench')
  }
}

const cards = new Map<string, { expires: number; request: Promise<string> }>()
let mirror: Promise<boolean> | undefined
async function modelCard(invoke: Invoke, repo: unknown, ref: unknown) {
  if (typeof repo !== 'string' || repo.length > 256 || !/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repo)) {
    throw new Error('模型仓库名无效')
  }
  if (ref !== undefined && ref !== null && (typeof ref !== 'string' || !/^[a-f0-9]{40}$/i.test(ref))) throw new Error('模型版本无效')
  const key = repo + '@' + (ref ?? 'main')
  const existing = cards.get(key)
  if (existing && existing.expires > Date.now()) return existing.request
  const request = (async () => {
    const { network } = await storeInvoke('app:get-settings', [], invoke) as import('../shared/settings').AppSettings
    if (network.useHuggingFaceMirror) mirror ??= invoke('app:is-mainland-china', []).then(Boolean, () => false)
    return modelCardExcerpt(await invoke('hub:model-card', [repo, ref, network.useHuggingFaceMirror && await mirror]) as string)
  })()
  cards.set(key, { expires: Date.now() + 600_000, request })
  if (cards.size > 128) cards.delete(cards.keys().next().value!)
  request.catch(() => { if (cards.get(key)?.request === request) cards.delete(key) })
  return request
}

export async function workbenchInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  switch (channel) {
    case 'hub:model-card':
      return modelCard(invoke, args[0], args[1])
    case 'cloud-model:list':
      return invoke(channel, [cloudModelListRequestSchema.parse(args[0])])
    case 'cloud-model:chatgpt-plan':
      return invoke(channel, [chatGptPlanRequest.parse(args[0])])
    case 'cloud-model:probe': {
      const request = cloudModelProbeRequestSchema.parse(args[0])
      if (request.capability === 'LLM') {
        const { probe } = await import('./workbench/stream')
        return probe(invoke, request.binding)
      }
      if (request.capability === 'TTS') {
        if (!request.text || !request.binding.startsWith('cloud:')) throw new Error('invalidConfiguration')
        const settings = await storeInvoke('app:get-settings', [], invoke) as import('../shared/settings').AppSettings
        const output = await invoke('app:direct-model', [{
          id: crypto.randomUUID(), kind: 'tts', model: request.binding, text: request.text,
          voice: request.voice, voiceRef: request.voiceRef, target: request.targetLanguage ?? settings.translation.targetLanguage,
        }, false]) as DirectModelResult
        if (!output.audio?.startsWith('data:audio/')) throw new Error('CLOUD_MODEL_NO_AUDIO')
        return { audio: output.audio }
      }
      return invoke(channel, [request])
    }
    case 'app:agent-workspace':
      return invoke(channel, [workspaceActionSchema.parse(args[0])])
    case 'language-model:comics':
      return comicInvoke('comic:list', [], invoke)
    case 'app:direct-model':
      return direct(invoke, args[0], args[1] === true)
    case 'app:language-model:stream': {
      const request = languageModelStreamRequestSchema.parse(args[0])
      if (JSON.stringify(request.body).length > 16 * 1024 * 1024) throw new Error('Request too large')
      if (pending.has(request.id)) throw new Error('Duplicate model request')
      const controller = new AbortController()
      pending.set(request.id, controller)
      track(request.id, 'workbench', async () => { controller.abort() })
      try {
        const { stream } = await import('./workbench/stream')
        return await stream(invoke, request, controller.signal, (input, signal, inspect) => infer(invoke, directModelRequestSchema.parse(input), signal, inspect))
      } finally {
        pending.delete(request.id)
        track(request.id, 'workbench')
      }
    }
    case 'app:language-model:audio-result':
      return (await import('./workbench/stream')).resolveAudio(args[0])
    case 'app:language-model:cancel':
      if (typeof args[0] === 'string') pending.get(args[0])?.abort()
      return invoke(channel, args)
    case 'document:print-text':
      return (await import('./workbench/pdf')).printDocumentText(args[0], invoke)
    default:
      return invoke(channel, args)
  }
}
