import { invoke as native } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { z } from 'zod'
import { customCredentialSlot, customModelsOf } from '../shared/custom-models'
import type { ResourceRecord } from '../shared/contracts'
import { buildConfiguredCloudModels, onDemandLocalModels } from '../shared/model-availability'
import { gatewayConcurrency, normalizeModelBinding, type GatewayCapability } from '../shared/model-gateway'
import { gatewayModelBinding } from '../shared/model-policy'
import type { AppSettings, CredentialProvider } from '../shared/settings'
import { storeInvoke } from './stores/adapter'
import { track } from './activity'
import { cloudModelProbeRequestSchema } from '../shared/cloud-model-tools'
import { directModelRequestSchema, type DirectModelRequest, type DirectModelResult } from '../shared/agent-workspace'
import { languageModelStreamRequestSchema } from '../shared/language-model'
import { translateDocument } from '../shared/document-translation'
import { resolveGlossaryTerms } from '../shared/glossary-match'
import type { GlossaryDocument } from '../shared/glossary'
import { protectTranslation, type WordRulesDocument } from '../shared/word-rules'
import type { TextProcessingConfig } from '../shared/text-processing'
import { textProcessing } from './text-prepare'
import { workspaceSpeechConnection, workspaceSpeechModel } from '../shared/model-workspace'
import { synthesize } from './voices/transport'
import { voiceInvoke } from './voices'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
const kinds: GatewayCapability[] = ['asr', 'mt', 'tts', 'llm', 'ocr']
const speechPermitSchema = z.string().uuid()
let speechListener: Promise<unknown> | undefined

function attachSpeech(invoke: Invoke) {
  if (getCurrentWindow().label !== 'main') return
  return speechListener ??= listen<{ id: string; input: unknown; inspect: boolean }>('model-gateway:speech', async ({ payload }) => {
    const { id, input, inspect } = payload
    const result = await voiceInvoke('model-gateway:speech', [input, inspect, id], invoke).catch(() => null)
    await native('desktop', { channel: 'model-gateway:speech-result', args: [id, result] })
  })
}

async function catalog(invoke: Invoke) {
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const slots = new Set<CredentialProvider>(['aliyun-asr', 'minimax-asr', 'deepseek-asr', 'cloud', 'fallback-cloud', 'mimo-tts'])
  for (const model of customModelsOf(settings.translation)) slots.add(customCredentialSlot(model.id, settings.modelWorkspace))
  for (const connection of settings.modelWorkspace?.connections ?? []) slots.add(customCredentialSlot(connection.id))
  const [credentials, inventory] = await Promise.all([
    Promise.all([...slots].map(async key => [key, Boolean(await invoke('translation:has-credential', [key]).catch(() => false))] as const)),
    invoke('engine:list-resources', []).catch(() => undefined) as Promise<{ resources: ResourceRecord[] } | undefined>,
  ])
  const available = buildConfiguredCloudModels(settings, Object.fromEntries(credentials) as Record<CredentialProvider, boolean>)
  const resources = inventory?.resources ?? []
  const config = settings.modelGateway
  // Direct mode needs metadata for its selected model while the backend is still loading it.
  const index: AppSettings = { ...settings, modelGateway: { ...config, loadMode: 'on-demand' } }
  return Object.fromEntries(kinds.map(kind => {
    const binding = gatewayModelBinding(settings, kind)
    const legacy = kind === 'llm' || kind === 'ocr' ? '' : normalizeModelBinding(kind, config.externalModels?.[kind])
    const resource = resources.find(item => 'resource:' + item.resourceId === (legacy || binding))
    const models = [...onDemandLocalModels(index, resources, kind), ...available[kind]]
    return [kind, { binding, legacy, models, concurrency: gatewayConcurrency(legacy || binding, config.concurrency?.[kind], resource) }]
  }))
}

const pending = new Map<string, AbortController>()

export async function infer(invoke: Invoke, input: DirectModelRequest, signal: AbortSignal, inspect = false,
  translate?: (prepared: DirectModelRequest) => Promise<DirectModelResult>): Promise<DirectModelResult> {
  const scenario = input.scenario ?? 'tool'
  const scene = input.textScene ?? (scenario === 'game' ? 'game:translation' : scenario)
  const { source = 'auto', target = 'zh' } = input
  const request = { ...input }
  signal.throwIfAborted()
  const prepared = request.kind === 'mt' && !request.image && request.text && !inspect
    ? await textProcessing(invoke, await storeInvoke('text-processing:snapshot', [], invoke) as TextProcessingConfig)
      .prepare(scene, { model: request.model, text: request.text, source, target }, signal)
    : undefined
  if (prepared?.skip) return { text: prepared.text }
  if (prepared) request.text = prepared.text
  const protectedText = request.kind === 'mt' && request.text && !inspect && prepared?.wordRules.protect.length
    ? protectTranslation(await storeInvoke('word-rules:snapshot', [], invoke) as WordRulesDocument, request.text, source, { scenario }, prepared.wordRules)
    : undefined
  if (prepared?.glossary.libraryIds.length && request.glossary === undefined) {
    const library = await storeInvoke('glossary:snapshot', [], invoke) as GlossaryDocument
    request.glossary = resolveGlossaryTerms(library, {
      text: protectedText?.matchText ?? request.text ?? '', targetLanguage: target,
      context: { scenario }, selection: prepared.glossary,
    }).terms
  }
  if (protectedText) request.text = protectedText.text
  signal.throwIfAborted()
  const cancel = () => { void invoke('app:language-model:cancel', [request.id]).catch(console.error) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = translate ? await translate(request) : await invoke('model-gateway:infer', [request, inspect]) as DirectModelResult
    signal.throwIfAborted()
    const text = protectedText ? protectedText.restore(result.text ?? '') : result.text
    return { ...result, text: prepared ? await prepared.finish(text) : text }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

async function runInference(invoke: Invoke, raw: unknown, inspect: boolean) {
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

export async function gatewayRequest(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  switch (channel) {
    case 'model-gateway:probe': {
      const request = cloudModelProbeRequestSchema.parse(args[0])
      if (request.capability === 'LLM') {
        const { probe } = await import('./workbench/stream')
        return probe(invoke, request.binding)
      }
      if (request.capability === 'TTS') {
        if (!request.text || !request.binding.startsWith('cloud:')) throw new Error('invalidConfiguration')
        const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
        const output = await invoke('model-gateway:infer', [{
          id: crypto.randomUUID(), kind: 'tts', model: request.binding, text: request.text,
          voice: request.voice, voiceRef: request.voiceRef, target: request.targetLanguage ?? settings.translation.targetLanguage,
        }, false]) as DirectModelResult
        if (!output.audio?.startsWith('data:audio/')) throw new Error('CLOUD_MODEL_NO_AUDIO')
        return { audio: output.audio }
      }
      return invoke('model-gateway:probe', [request])
    }
    case 'model-gateway:request':
      return runInference(invoke, args[0], args[1] === true)
    case 'model-gateway:stream': {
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
    default:
      throw new Error('invalidConfiguration')
  }
}

type Stream = typeof import('./workbench/stream')

export async function gatewayGenerate(...args: Parameters<Stream['generate']>) {
  return (await import('./workbench/stream')).generate(...args)
}

export async function gatewayCompletion(...args: Parameters<Stream['assistantCompletion']>) {
  return (await import('./workbench/stream')).assistantCompletion(...args)
}

// Realtime and external requests already hold a gateway slot when they reach the speech adapter.
export async function gatewaySpeech(invoke: Invoke, settings: AppSettings, request: DirectModelRequest,
  source: { kind: 'desktop' } | { kind: 'external' | 'realtime'; permit: string }): Promise<DirectModelResult> {
  const binding = request.model
  const connection = workspaceSpeechConnection(settings.modelWorkspace, 'tts', binding)
  const model = connection && workspaceSpeechModel(connection, binding)
  if (!connection || !model) {
    if (source.kind === 'realtime') throw new Error('voiceModelMissing')
    if (source.kind === 'external') {
      return invoke('model-gateway:speech-local', [request, source.permit]) as Promise<DirectModelResult>
    }
    return invoke('model-gateway:infer', [request, false]) as Promise<DirectModelResult>
  }
  if (source.kind !== 'desktop') return synthesize(invoke, connection, model, request, source.permit)
  const id = speechPermitSchema.parse(await invoke('model-gateway:speech-begin', [{ model: binding, id: request.id }]))
  let completed = false
  try {
    const result = await synthesize(invoke, connection, model, request, id)
    completed = true
    return result
  } finally {
    await invoke('model-gateway:speech-end', [id, completed]).catch(console.error)
  }
}

export async function gatewayInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  if (channel === 'model-gateway:infer' && (args[0] as { kind?: string })?.kind === 'tts') {
    return voiceInvoke(channel, args, invoke)
  }
  if (channel === 'voices:preview' || channel === 'voices:read') return voiceInvoke(channel, args, invoke)
  if (channel === 'model-gateway:status' || channel === 'model-gateway:start' || channel === 'model-gateway:sync') {
    await attachSpeech(invoke)
    args = [await catalog(invoke)]
  }
  return invoke(channel, args)
}
