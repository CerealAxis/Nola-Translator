import { inferAstrBotSpeech } from './astrbot-speech'
import { normalizeThrownError } from '../shared/ipc-error'
import { measureCloudCall } from './gateway-performance'
import { workspaceChatConnection, workspaceSpeechConnection, workspaceSpeechModel } from '../shared/model-workspace'
import { CHATGPT_PLAN_SERVICE } from '../shared/chatgpt-plan'
import { astrBotSpeechPreset, astrBotSpeechPresetForBinding } from '../shared/astrbot-speech-presets'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import type { ResourceRecord } from '../shared/contracts'
import { followGatewayBinding, gatewayModelBinding, isCloudModelDisabled, isModelEnabled, mergeModelPolicy } from '../shared/model-policy'
import { buildConfiguredCloudModels, configuredBatchSpeechModels, onDemandLocalModels } from '../shared/model-availability'
import { legacyFallbackReady } from '../shared/cloud-models'
import { configurationOf, recognitionLanguages } from '../shared/model-capabilities'
import { localChatSettingsOf } from '../shared/language-model'
import { fallbackTranslationFieldsOf, recognitionFieldsOf, supportsRecognitionNativeTranslation, translationOptionsFor, translationOptionsOf } from '../shared/cloud-config'
import { INDEX_TRANSLATE_MODEL_IDS, INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS } from '../shared/index-translate'
import { customCredentialSlot, customModelsOf } from '../shared/custom-models'
import type { AppSettings, AppSettingsPatch, CredentialProvider, TranslationProvider } from '../shared/settings'
import { MIMO_TTS_BINDING, MIMO_TTS_NAME } from '../shared/settings'
import { DEFAULT_MODEL_GATEWAY, gatewayConcurrency, bindingIsLocal, modelGatewaySettingsSchema, needsPreloadedModel, normalizeModelBinding, type AvailableGatewayModel, type GatewayCapability, type GatewayRequestSnapshot, type ModelGatewaySettings, type ModelGatewaySnapshot } from '../shared/model-gateway'
import type { EngineLaunchSpec } from './engine-process'
import { createGatewayWorker, GatewayWorkerError, type GatewayWorker, type GatewayWorkerFactory, type GatewayWorkerResult } from './model-gateway-worker'
import { createGatewayLanguageModel, type GatewayLanguageModel } from './gateway-language-model'
import { directModelRequestSchema, type DirectModelRequest, type DirectModelResult } from '../shared/agent-workspace'
import { BackendModelError, backendCloudAsr, backendCloudMt, type BackendInferenceOptions, type openBackendAsrStream } from './backend-direct-model'
import type { DirectModelServices } from './direct-model'
import type { ScreenOcrRequest, ScreenOcrResult } from '../shared/screen-translation'
import type { GatewayServiceSnapshot } from '../shared/model-gateway'
import type { TtsOrchestrator } from './tts/tts-orchestrator'
import { synthesisVoiceRef } from '../shared/tts/settings-migration'
import { migrateLegacyVoice, selectTtsVoiceRef } from '../shared/tts/migration'

const WORKER_KINDS = ['asr', 'mt', 'tts'] as const
type WorkerKind = typeof WORKER_KINDS[number]
const KINDS: GatewayCapability[] = [...WORKER_KINDS, 'llm', 'ocr']
const RESOURCE_KIND = { asr: 'recognitionModel', mt: 'translationModel', tts: 'ttsModel' } as const
const MAX_BODY = 24 * 1024 * 1024
const MAX_TEXT = 64_000
const PUBLIC_HTTP_PATHS = new Set(['/v2/models', '/v2/realtime/sessions', '/v2/chat/completions', '/v2/audio/speech', '/v2/audio/transcriptions'])
/** A cloud instance costs no weights, so it is kept warm for a while after its last request. */
const LAZY_IDLE_MS = 10 * 60_000
const LOCAL_IDLE_MS = 5 * 60_000
interface WorkerSlot {
  worker: GatewayWorker
  kind: WorkerKind
  binding: string
  signature: string
  refs: number
  retired: boolean
  resources: string[]
  lazy: boolean
  idle?: ReturnType<typeof setTimeout>
}
interface GatewayCapabilityLease { worker: GatewayWorker; model: string; release(error?: unknown): void }
interface WorkerPlan {
  name: string
  resourceId?: string
  workerConfig: GatewayWorkerResult
  fallbackConfig?: GatewayWorkerResult
  fallbackResourceId?: string
  fallbackUsesPrimary: boolean
  signature: string
}
export interface ModelGatewayOptions {
  tts?: TtsOrchestrator
  configureBackendLoading?(mode: 'on-demand' | 'direct', models: string[], signal: AbortSignal): Promise<void>
  loadBackend?(kind: WorkerKind, binding: string, signal: AbortSignal): Promise<void>
  backendInstances?(): Promise<{ model_id: string; state: string }[]>
  ocr?: { load(resourceId: string): Promise<void>; release(): Promise<void>; infer(request: ScreenOcrRequest, signal: AbortSignal): Promise<ScreenOcrResult> }
  getSettings(): AppSettings
  chatGptPlanPresence?(provider: CredentialProvider): Promise<boolean | undefined>
  directLaunch(model: string): Promise<EngineLaunchSpec>
  listResources(): Promise<ResourceRecord[]>
  getCredential?(provider: CredentialProvider): Promise<string>
  hasCredential?(provider: CredentialProvider): Promise<boolean>
  getKey(): Promise<string>
  setKey(value: string): Promise<void>
  onChanged?(snapshot: ModelGatewaySnapshot): void
  createWorker?: GatewayWorkerFactory
  createLanguageModel?: typeof createGatewayLanguageModel
  inferBackend?(request: DirectModelRequest, signal: AbortSignal, options?: BackendInferenceOptions): Promise<DirectModelResult | undefined>
  openBackendAsr?(binding: string, signal: AbortSignal, emit: (event: GatewayWorkerResult) => void): Promise<Awaited<ReturnType<typeof openBackendAsrStream>> | undefined>
}
class GatewayError extends Error { constructor(readonly status: number, message: string, readonly code = 'invalid_request_error') { super(message) } }
const clientError = (error: unknown): unknown => {
  if (error instanceof BackendModelError) {
    const code = error.engineCode.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)
    return new GatewayError(error.status, 'The model request failed. Check the capability status in Nola.', code)
  }
  if (!(error instanceof GatewayWorkerError)) return error
  const status = { invalid_request: 400, authentication_failed: 502, rate_limited: 429, network_unavailable: 503, request_timeout: 504, out_of_memory: 503, inference_failed: 500 }[error.code]
  return new GatewayError(status, error.message, error.code)
}
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
function text(value: unknown, name: string, max = MAX_TEXT): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new GatewayError(400, `Invalid ${name}`)
  return value
}
const isCloudRecognition = (binding: string): boolean => binding === 'cloud:aliyun' || binding === 'cloud:minimax'
const cloudTranslationProvider = (binding: string): TranslationProvider | undefined => {
  if (!binding.startsWith('cloud:')) return undefined
  const provider = binding.slice(6)
  return ['microsoft', 'google', 'mymemory', 'index-translate', 'recognition'].includes(provider) ? provider as TranslationProvider : undefined
}

/** The selected loading mode applies to the shared models behind the public `nola-*` aliases. */
export class ModelGateway {
  private state: ModelGatewaySnapshot['state'] = 'stopped'
  private error?: string
  private errorCode?: string
  private server?: Server
  private webSockets?: WebSocketServer
  private readonly sockets = new Set<Socket>()
  private readonly clients = new Set<WebSocket>()
  private readonly controllers = new Set<AbortController>()
  private readonly externalMt = new Map<string, { binding: string; cancel(): Promise<void>; done: Promise<void> }>()
  private readonly slots = new Map<string, WorkerSlot>()
  private readonly retiring = new Set<WorkerSlot>()
  private loadedMtBackup = ''
  get readyMtBackup() { return this.isRunning ? this.loadedMtBackup : '' }

  private readonly eager = new Map<WorkerKind, string>()
  private readonly creating = new Map<string, Promise<WorkerSlot>>()
  private services: Record<GatewayCapability, GatewayServiceSnapshot> = { asr: { state: 'stopped', model: '', name: '' }, mt: { state: 'stopped', model: '', name: '' }, tts: { state: 'stopped', model: '', name: '' }, llm: { state: 'stopped', model: '', name: '' }, ocr: { state: 'stopped', model: '', name: '' } }
  private ocrLoaded = false
  private ocrRefs = 0
  private cloudCatalog: Record<GatewayCapability, AvailableGatewayModel[]> = { asr: [], mt: [], tts: [], llm: [], ocr: [] }
  private inventory: ResourceRecord[] = []
  private readonly cloudLanguageLeases = new Set<() => void>()
  private readonly cloudLanguageControllers = new Set<AbortController>()
  private readonly cloudLanguageClosing = new Set<Promise<void>>()
  private externalEnabled = true
  private llm?: { runtime: GatewayLanguageModel; signature: string; refs: number; retired: boolean; controller: AbortController }
  private readonly retiredLanguageModels = new Set<NonNullable<ModelGateway['llm']>>()
  private loadingLanguageModel?: AbortController
  private readonly requests: GatewayRequestSnapshot[] = []
  private key = ''
  private keyLoading?: Promise<string>
  private readonly tickets = new Map<string, number>()
  private lifecycle: Promise<unknown> = Promise.resolve()
  private host = DEFAULT_MODEL_GATEWAY.host
  private port = DEFAULT_MODEL_GATEWAY.port
  private stopping = false
  private externalStopping = 0
  private stopVersion = 0
  private loadingController = new AbortController()
  private backendPolling?: ReturnType<typeof setInterval>
  private polling = false
  private readonly modelIdle = new Map<'llm' | 'ocr', ReturnType<typeof setTimeout>>()
  private languageOpening?: Promise<void>
  private ocrOpening?: Promise<void>
  private readonly ocrControllers = new Set<AbortController>()

  constructor(private readonly options: ModelGatewayOptions) {}

  resourceInUse(resourceId: string): boolean {
    return (this.ocrLoaded || this.services.ocr.state === 'loading') && this.services.ocr.model === `resource:${resourceId}`
      || WORKER_KINDS.some(kind => this.services[kind].model === `resource:${resourceId}`
        && this.usesBackend(kind, this.services[kind].model) && ['ready', 'loading'].includes(this.services[kind].state))
      || this.requests.some(request => request.status === 'running' && request.model === `resource:${resourceId}`)
      || [...this.slots.values(), ...this.retiring].some(slot => slot.resources.includes(resourceId) || slot.binding === `resource:${resourceId}`)
      || [...this.retiredLanguageModels, ...(this.llm ? [this.llm] : [])].some(slot => slot.runtime.profile.id === `resource:${resourceId}`)
  }

  /** Reject disruptive edits before settings are persisted; leases keep running calls pinned. */
  assertSettingsChange(patch: AppSettingsPatch): void {
    const settings = this.options.getSettings()
    for (const kind of KINDS) {
      const binding = this.services[kind].model
      if (kind === 'ocr') {
        const next = patch.modelGateway?.ocrModel ?? (!settings.modelGateway.ocrModel ? patch.modelPolicy?.defaults.ocr : undefined)
        if (this.ocrRefs && (patch.modelGateway?.ocr === false
          || next !== undefined && normalizeModelBinding('ocr', next) !== binding
          || patch.modelPolicy && !isModelEnabled({ ...settings, modelPolicy: mergeModelPolicy(settings, patch.modelPolicy) }, 'ocr', binding))) {
          throw new GatewayError(409, 'RESOURCE_IN_USE', 'resource_in_use')
        }
        continue
      }
      const slot = kind === 'llm' ? this.llm : this.slots.get(`${kind}:${binding}`)
      const active = this.requests.some(request => request.kind === kind && request.model === binding && request.status === 'running')
      if ((!slot?.refs && !active) || !bindingIsLocal(binding)) continue
      const changed = patch.modelGateway?.[`${kind}Model`] ?? (!settings.modelGateway[`${kind}Model`] ? patch.modelPolicy?.defaults[kind] : undefined)
      const disabled = patch.modelPolicy && !isModelEnabled({ ...settings, modelPolicy: mergeModelPolicy(settings, patch.modelPolicy) }, kind, binding)
      const concurrencyChanged = kind === 'llm' && patch.modelGateway?.concurrency?.llm !== undefined && patch.modelGateway.concurrency.llm !== settings.modelGateway.concurrency?.llm
      const chatChanged = kind === 'llm' && patch.modelWorkspace
        && JSON.stringify(localChatSettingsOf(patch.modelWorkspace, binding.slice(9))) !== JSON.stringify(localChatSettingsOf(settings.modelWorkspace, binding.slice(9)))
      if (disabled || concurrencyChanged || chatChanged || patch.compute || patch.modelGateway?.[kind] === false || changed !== undefined && normalizeModelBinding(kind, changed) !== binding) throw new GatewayError(409, 'RESOURCE_IN_USE', 'resource_in_use')
    }
  }

  async acquireOcr(language = 'auto'): Promise<() => void> {
    const settings = this.options.getSettings()
    const onDemand = settings.modelGateway.loadMode !== 'direct'
    if (!onDemand && !this.isRunning) throw new Error('gatewayNotReady')
    if (this.stopping || this.externalStopping) throw new Error('ocrNotReady')
    const binding = followGatewayBinding(settings, 'ocr')
    if (!isModelEnabled(settings, 'ocr', binding)) throw new Error('ocrNotReady')
    if (!this.ocrLoaded || this.services.ocr.model !== binding || this.services.ocr.state !== 'ready') {
      if (this.ocrRefs || !onDemand) throw new Error('ocrNotReady')
      this.ocrOpening ??= (async () => {
        const resources = await this.options.listResources()
        if (this.stopping || this.externalStopping) throw new Error('ocrNotReady')
        this.inventory = resources
        await this.configureOcr(resources, true)
      })().finally(() => { this.ocrOpening = undefined })
      await this.ocrOpening
    }
    if (!this.ocrLoaded || this.services.ocr.state !== 'ready' || this.services.ocr.model !== binding) {
      throw new Error(this.services.ocr.error ?? 'ocrNotReady')
    }
    const resource = this.inventory.find(item => `resource:${item.resourceId}` === this.services.ocr.model)
    if (language !== 'auto' && !resource?.languages.includes(language)) throw new Error('invalidConfig')
    this.ocrRefs++
    this.clearModelIdle('ocr')
    let released = false
    return () => { if (!released) { released = true; this.ocrRefs--; this.scheduleModelIdle('ocr') } }
  }

  async inferOcr(request: ScreenOcrRequest, signal: AbortSignal): Promise<ScreenOcrResult> {
    const controller = new AbortController()
    this.ocrControllers.add(controller)
    let entry: GatewayRequestSnapshot | undefined
    try {
      signal.throwIfAborted()
      entry = this.begin('ocr', this.services.ocr.model)
      const result = await this.options.ocr!.infer(request, AbortSignal.any([signal, controller.signal]))
      if (signal.aborted || controller.signal.aborted) throw new Error('OCR request cancelled')
      this.finish(entry)
      return result
    } catch (error) {
      if (entry) this.finish(entry, error, signal.aborted || controller.signal.aborted)
      if (error instanceof Error && ['ocrNotReady', 'ocrMissing', 'ocrCorrupt', 'ocrRuntimeUnavailable', 'backendUnavailable'].includes(error.message)) {
        this.services.ocr = { ...this.services.ocr, state: 'failed', error: error.message }; this.changed()
      }
      throw error
    } finally { this.ocrControllers.delete(controller) }
  }

  async leaseCapability(kind: WorkerKind, binding?: string): Promise<GatewayCapabilityLease> {
    const slot = await this.ensureSlot(kind, normalizeModelBinding(kind, binding))
    slot.refs++; this.clearIdle(slot)
    let entry: GatewayRequestSnapshot
    try { entry = this.begin(kind, slot.binding) }
    catch (error) { this.unhold(slot); throw error }
    let released = false
    return { worker: slot.worker, model: slot.binding, release: error => {
      if (released) return
      released = true; this.finish(entry, error); this.unhold(slot)
    } }
  }

  /** Python owns inference; this lease pins admission and teardown until its job drains. */
  async acquireExternalMt(binding: string, onStop: () => Promise<void>): Promise<{ release(error?: unknown): void }> {
    const version = this.stopVersion
    const stored = this.options.getSettings()
    const configuration = JSON.stringify(stored)
    const wanted = normalizeModelBinding('mt', binding)
    const local = bindingIsLocal(wanted)
    if (this.externalStopping || this.stopping && this.state !== 'stopped') throw new GatewayError(503, 'Model Gateway is stopping.', 'gateway_not_running')
    if (local) this.requireLocalBinding('mt', wanted, stored)
    else if (!backendCloudMt(wanted)) throw new GatewayError(503, 'Select a text translation model.', 'model_unavailable')
    await this.plan('mt', wanted, local ? await this.options.listResources() : [], stored, stored.modelGateway)
    if (version !== this.stopVersion) throw new GatewayError(503, 'Model Gateway stopped while preparing the request.', 'gateway_not_running')
    if (configuration !== JSON.stringify(this.options.getSettings())) throw new GatewayError(409, 'Model configuration changed. Retry the request.', 'configuration_changed')
    const request = this.begin('mt', wanted)
    let resolve!: () => void
    let cancelling: Promise<void> | undefined
    const done = new Promise<void>(complete => { resolve = complete })
    this.externalMt.set(request.id, { binding: wanted, done, cancel: () => cancelling ??= Promise.resolve().then(onStop) })
    return { release: error => {
      if (!this.externalMt.delete(request.id)) return
      this.finish(request, error ?? (cancelling ? new Error('Cancelled') : undefined), !!cancelling)
      resolve()
    } }
  }

  /** Comic jobs load an installed OCR variant in Python, independently of the realtime selection. */
  async acquireComicOcr(onStop: () => Promise<void>): Promise<{ resourceId: string; release(error?: unknown): void }> {
    const version = this.stopVersion
    if (this.externalStopping || this.stopping && this.state !== 'stopped') throw new Error('ocrNotReady')
    const resources = await this.options.listResources()
    const resource = resources.find(item => item.installed && item.kind === 'ocrModel' && item.resourceId === 'pp-ocrv5-mobile-ch-onnx')
      ?? resources.find(item => item.installed && item.kind === 'ocrModel' && item.provider === 'pp-ocrv5')
    if (!resource) throw new Error('ocrMissing')
    if (version !== this.stopVersion) throw new Error('ocrNotReady')
    const binding = `resource:${resource.resourceId}`
    const request = this.begin('ocr', binding)
    let complete!: () => void
    let cancelling: Promise<void> | undefined
    const done = new Promise<void>(resolve => { complete = resolve })
    this.externalMt.set(request.id, { binding, done, cancel: () => cancelling ??= Promise.resolve().then(onStop) })
    return { resourceId: resource.resourceId, release: error => {
      if (!this.externalMt.delete(request.id)) return
      this.finish(request, error ?? (cancelling ? new Error('Cancelled') : undefined), !!cancelling)
      complete()
    } }
  }

  async infer(request: DirectModelRequest, signal: AbortSignal, inspect = false, probe = false): Promise<DirectModelResult> {
    if (request.kind === 'tts' && inspect && this.options.tts) {
      const binding = normalizeModelBinding('tts', request.model) || this.bindingFor('tts', this.options.getSettings().modelGateway, this.options.getSettings())
      if (!probe && bindingIsLocal(binding)) this.requireLocalBinding('tts', binding)
      const voiceInventory = await this.options.tts.inventory(binding)
      return { text: '', voiceInventory, voices: voiceInventory.map(voice => voice.id) }
    }
    if (request.kind === 'tts' && !inspect && this.options.tts) {
      const settings = structuredClone(this.options.getSettings())
      const binding = normalizeModelBinding('tts', request.model) || this.bindingFor('tts', settings.modelGateway, settings)
      const connection = workspaceSpeechConnection(settings.modelWorkspace, 'tts', binding)
      const model = connection && workspaceSpeechModel(connection, binding)
      const voiceRef = selectTtsVoiceRef(request.voiceRef,
        request.voice ? migrateLegacyVoice(request.voice, binding).voiceRef : undefined,
        settings.synthesis.voiceRef ?? (settings.synthesis.voice ? synthesisVoiceRef(settings) : undefined),
        model?.tts?.defaultVoiceRef ?? (binding.startsWith('resource:') ? settings.modelWorkspace?.localTts?.[binding.slice('resource:'.length)]?.defaultVoiceRef : undefined))
      return this.options.tts.synthesize({ schemaVersion: 1, requestId: request.id, modelBinding: binding,
        voiceRef, text: request.text ?? '', targetLanguage: request.target ?? settings.translation.targetLanguage,
        controls: request.controls, output: request.output }, signal,
      this.options.tts.adapter((resolved, cancellation) => this.inferResolved(resolved, cancellation, false, probe, settings)))
    }
    return this.inferResolved(request, signal, inspect, probe)
  }

  private async inferResolved(request: DirectModelRequest, signal: AbortSignal, inspect = false, probe = false, settingsSnapshot?: AppSettings): Promise<DirectModelResult> {
    const kind = request.kind as WorkerKind
    const settings = settingsSnapshot ?? this.options.getSettings()
    const binding = normalizeModelBinding(kind, request.model) || this.bindingFor(kind, settings.modelGateway, settings)
    let entry: GatewayRequestSnapshot | undefined
    let held: WorkerSlot | undefined
    try {
      signal.throwIfAborted()
      const preset = astrBotSpeechPresetForBinding(binding)
      const speech = workspaceSpeechConnection(settings.modelWorkspace, kind, binding)
      if (preset?.capability.toLowerCase() === kind && (preset.id !== 'mimo' || speech)) {
        const model = speech && workspaceSpeechModel(speech, binding)
        if (!speech || !model || (!probe && (!model.enabled || (binding === MIMO_TTS_BINDING && !isModelEnabled(settings, kind, binding))))) throw new GatewayError(503, 'The requested model is not enabled.', 'model_disabled')
        if (inspect) return { text: '', voices: model.tts?.defaultVoiceRef?.kind === 'preset' ? [model.tts.defaultVoiceRef.voiceId] : [] }
        entry = this.begin(kind, binding)
        const key = preset.keyless ? '' : await this.options.getCredential?.(preset.id === 'mimo' ? 'mimo-tts' : customCredentialSlot(speech.id)) ?? ''
        return await measureCloudCall(model.id, () =>
          inferAstrBotSpeech(speech, request, key, signal, probe ? { ...model, enabled: true } : model))
      }
      if (this.options.inferBackend) {
        if (!probe && bindingIsLocal(binding)) this.requireLocalBinding(kind, binding, settings)
        const enabled = isModelEnabled(settings, kind, binding)
        if (!binding || (bindingIsLocal(binding) || binding === MIMO_TTS_BINDING && !probe) && !enabled) throw new GatewayError(503, 'The requested model is not enabled.', 'model_disabled')
        if (!enabled && !probe) await this.plan(kind, binding, [], settings, settings.modelGateway)
        if (!inspect) entry = this.begin(kind, binding, false)
        const result = await this.options.inferBackend({ ...request, model: binding }, signal, { ...(inspect ? { inspect: true } : {}), ...(probe ? { strictProvider: true } : {}), concurrency: this.concurrencyFor(kind, binding) })
        if (result) return result
        throw new GatewayError(503, 'The requested model is unavailable in the backend.', 'model_unavailable')
      }
      if (kind === 'tts' && binding === MIMO_TTS_BINDING) throw new GatewayError(503, 'MiMo TTS is unavailable.', 'model_unavailable')
      const slot = await this.ensureSlot(kind, binding)
      if (inspect) {
        const ready = await slot.worker.ready
        return { text: '', voices: Array.isArray(ready.voices) ? ready.voices.filter((voice): voice is string => typeof voice === 'string') : [] }
      }
      entry ??= this.begin(kind, slot.binding)
      slot.refs++; held = slot
      this.clearIdle(slot)
      const result = await slot.worker.request({ ...request, op: 'infer',
        audio: request.audio?.replace(/^data:audio\/wav;base64,/, ''), response_format: 'wav' }, signal)
      return result as unknown as DirectModelResult
    } catch (error) {
      if (entry) this.finish(entry, error, signal.aborted)
      throw error
    } finally {
      if (entry?.status === 'running') this.finish(entry)
      if (held) this.unhold(held)
    }
  }

  languageModel(binding?: string) {
    const slot = this.llm
    if (!slot || this.services.llm.state !== 'ready') throw new Error('LLM service is not ready. Start it in Model Gateway.')
    const wanted = normalizeModelBinding('llm', binding ?? '')
    if (wanted && wanted !== this.services.llm.model) throw new Error('Select the LLM service enabled in Model Gateway')
    const entry = this.begin('llm', this.services.llm.model)
    slot.refs++
    this.clearModelIdle('llm')
    let released = false
    return { ...slot.runtime, signal: slot.controller.signal, release: (error?: unknown) => {
      if (released) return
      released = true; slot.refs--; this.finish(entry, error)
      if (!slot.retired) this.scheduleModelIdle('llm')
      if (slot.retired && !slot.refs) { this.retiredLanguageModels.delete(slot); void slot.runtime.close() }
    } }
  }

  get isRunning(): boolean { return this.state === 'running' && !this.stopping }

  snapshot(): ModelGatewaySnapshot {
    return { state: this.state, address: `http://${this.host}:${this.port}/v2`, port: this.port, connections: this.clients.size,
      activeRequests: this.requests.filter(request => request.status === 'running').length,
      services: structuredClone(this.services), availableModels: this.availableModels(), requests: this.requests.map(request => ({ ...request })), ...(this.error ? { error: this.error, errorCode: this.errorCode } : {}) }
  }
  private availableModels(): Record<GatewayCapability, AvailableGatewayModel[]> {
    const settings = this.options.getSettings()
    const effectiveAsr = followGatewayBinding(settings, 'asr')
    const nativeTranslation = effectiveAsr === 'cloud:aliyun'
      ? supportsRecognitionNativeTranslation({ ...settings.recognition, provider: 'aliyun' })
      : bindingIsLocal(effectiveAsr) && this.services.asr.nativeTranslation === true
    return Object.fromEntries(KINDS.map(kind => {
      const service = this.services[kind]
      const local: AvailableGatewayModel[] = []
      const callable = service.state === 'ready' || settings.modelGateway.loadMode !== 'direct' && ['pending', 'loading'].includes(service.state)
      if (this.isRunning && callable && bindingIsLocal(service.model) && isModelEnabled(settings, kind, service.model)) {
        const resource = this.inventory.find(item => `resource:${item.resourceId}` === service.model)
        const configuration = resource && configurationOf(resource)
        local.push({ binding: service.model, name: service.name, kind, origin: 'gateway', free: true,
          images: [...INDEX_TRANSLATE_MODEL_IDS, ...INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS].some(id => `resource:${id}` === service.model),
          ...(kind === 'ocr' ? { sourceLanguages: ['auto', ...(resource?.languages ?? [])] }
            : configuration ? { sourceLanguages: kind === 'asr' ? recognitionLanguages(resource!) : configuration.sourceLanguages, targetLanguages: configuration.targetLanguages } : {}) })
      }
      const onDemand = onDemandLocalModels(settings, this.inventory, kind).filter(model => !local.some(entry => entry.binding === model.binding))
      return [kind, [...local, ...onDemand, ...this.cloudCatalog[kind].filter(model => model.binding !== 'cloud:recognition' || nativeTranslation)]]
    })) as Record<GatewayCapability, AvailableGatewayModel[]>
  }
  async snapshotWithCatalog(): Promise<ModelGatewaySnapshot> {
    const settings = this.options.getSettings()
    const [credentials, inventory] = await Promise.all([this.credentialPresence(settings),
      settings.modelGateway.loadMode !== 'direct' ? this.options.listResources().catch(() => undefined) : undefined])
    // A settings update wins over a slow credential read. Its next refresh supplies the new catalog.
    if (JSON.stringify(settings) === JSON.stringify(this.options.getSettings())) {
      this.cloudCatalog = buildConfiguredCloudModels(settings, credentials)
      if (inventory) this.inventory = inventory
    }
    await this.refreshBackendStates()
    return this.snapshot()
  }
  private async refreshBackendStates(): Promise<void> {
    if (!this.options.backendInstances || this.polling || this.stopping || !['starting', 'running'].includes(this.state)) return
    this.polling = true
    const version = this.stopVersion
    try {
      const instances = await this.options.backendInstances()
      if (this.stopping || version !== this.stopVersion) return
      let changed = false
      for (const kind of WORKER_KINDS) {
        const service = this.services[kind]
        if (!bindingIsLocal(service.model) || service.state === 'stopped' || !this.usesBackend(kind, service.model)) continue
        const instance = instances.find(item => item.model_id === service.model.slice(9) && ['loading', 'ready', 'busy', 'failed'].includes(item.state))
        const state = instance ? instance.state === 'busy' ? 'ready' : instance.state as 'loading' | 'ready' | 'failed'
          : service.state === 'ready' ? 'pending' : service.state
        if (state !== service.state) { service.state = state; changed = true }
      }
      if (changed) this.changed()
    } catch (error) { console.error('[gateway.instances]', error) }
    finally { this.polling = false }
  }
  async batchSpeechModels(): Promise<AvailableGatewayModel[]> {
    const settings = this.options.getSettings()
    return configuredBatchSpeechModels(settings, await this.credentialPresence(settings))
  }

  private async credentialPresence(settings: AppSettings): Promise<Record<CredentialProvider, boolean>> {
    const slots: CredentialProvider[] = ['aliyun-asr', 'minimax-asr', 'cloud',
      'fallback-cloud', 'mimo-tts',
      ...customModelsOf(settings.translation).map(profile => customCredentialSlot(profile.id, settings.modelWorkspace)),
      ...(settings.modelWorkspace?.connections.flatMap(connection => {
        const speech = astrBotSpeechPreset(connection.service)
        return speech && !speech.keyless && speech.id !== 'mimo' ? [customCredentialSlot(connection.id)] : []
      }) ?? [])]
    return Object.fromEntries(await Promise.all([...new Set(slots)].map(async slot =>
      [slot, await this.options.chatGptPlanPresence?.(slot) ?? await this.options.hasCredential?.(slot) ?? !!await this.options.getCredential?.(slot)]))) as Record<CredentialProvider, boolean>
  }
  private changed(): void { this.options.onChanged?.(this.snapshot()) }
  revealKey(): Promise<string> {
    if (this.key) return Promise.resolve(this.key)
    this.keyLoading ??= (async () => {
      this.key = await this.options.getKey()
      if (!this.key) { this.key = this.generateKey(); await this.options.setKey(this.key) }
      return this.key
    })().finally(() => { this.keyLoading = undefined })
    return this.keyLoading
  }
  private generateKey(): string { return 'nola-' + randomBytes(32).toString('base64url') }
  async rotateKey(): Promise<string> {
    await this.revealKey()
    const key = this.generateKey(); await this.options.setKey(key); this.key = key
    this.tickets.clear()
    for (const client of this.clients) client.close(1008, 'API key rotated')
    return key
  }
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.lifecycle.catch(() => undefined).then(operation); this.lifecycle = task; return task
  }
  start(): Promise<ModelGatewaySnapshot> { const version = this.stopVersion; return this.serialize(() => this.startInternal(version)) }
  reconfigure(): Promise<ModelGatewaySnapshot> { return this.serialize(async () => {
    if (this.state !== 'running') return this.snapshot()
    const settings = modelGatewaySettingsSchema.parse(this.options.getSettings().modelGateway)
    if (settings.host !== this.host || settings.port !== this.port || (settings.externalEnabled !== false) !== this.externalEnabled) {
      await this.stopListener()
      this.host = settings.host; this.port = settings.port; this.externalEnabled = settings.externalEnabled !== false
      if (this.externalEnabled) await this.startListener()
    }
    await this.configureWorkers(); return this.snapshot()
  }) }
  stop(keepOnDemand = false): Promise<ModelGatewaySnapshot> {
    // Abort immediately even if startup is waiting on a cold model load.
    this.stopping = true
    this.externalStopping++
    this.stopVersion++
    this.loadingController.abort()
    this.loadingLanguageModel?.abort()
    if (!keepOnDemand) {
      for (const controller of this.onDemandLocalLanguageControllers) controller.abort()
      for (const release of this.onDemandLocalLanguageLeases) release()
    }
    for (const slot of this.slots.values()) if (bindingIsLocal(slot.binding) && ![...this.externalMt.values()].some(lease => lease.binding === slot.binding)) void slot.worker.close()
    return this.serialize(() => this.stopInternal(undefined, keepOnDemand)).finally(() => { this.externalStopping-- })
  }
  async dispose(): Promise<void> {
    for (const controller of this.cloudLanguageControllers) controller.abort()
    for (const release of this.cloudLanguageLeases) release()
    await Promise.all(this.cloudLanguageClosing)
    await this.stop()
    await Promise.all([...this.slots.values()].map(slot => this.closeSlot(slot)))
    this.slots.clear()
  }

  private readonly onDemandLocalLanguageControllers = new Set<AbortController>()
  private readonly onDemandLocalLanguageLeases = new Set<(error?: unknown) => void>()

  async acquireLanguageModel(binding?: string, probe = false, purpose?: 'translation') {
    const settings = this.options.getSettings()
    const wanted = normalizeModelBinding('llm', binding) || followGatewayBinding(settings, 'llm')
    const local = bindingIsLocal(wanted)
    const capability = purpose === 'translation' ? 'mt' : 'llm'
    const policyBinding = normalizeModelBinding(capability, wanted)
    if (!wanted || (local ? !isModelEnabled(settings, capability, policyBinding) : !probe && isCloudModelDisabled(settings, capability, policyBinding))) {
      throw new GatewayError(503, 'The language model is not enabled in Model Management', 'model_disabled')
    }
    const direct = needsPreloadedModel(settings.modelGateway, wanted)
    const selected = local && this.isRunning && settings.modelGateway.llm && this.services.llm.model === wanted
    if (selected && !direct && ['pending', 'loading'].includes(this.services.llm.state)) {
      this.languageOpening ??= this.configureLanguageModel(true).finally(() => { this.languageOpening = undefined })
      await this.languageOpening
      if (this.services.llm.state !== 'ready') throw new Error(this.services.llm.error ?? 'Language model load failed')
    }
    if (selected && this.services.llm.state === 'ready') return this.languageModel(wanted)
    if (direct && !probe) throw new GatewayError(503, 'Load this language model in Model Gateway first.', 'model_not_loaded')
    const controller = new AbortController()
    this.cloudLanguageControllers.add(controller)
    if (local) this.onDemandLocalLanguageControllers.add(controller)
    let runtime: GatewayLanguageModel
    try {
      runtime = await (this.options.createLanguageModel ?? createGatewayLanguageModel)({ getSettings: this.options.getSettings,
        getCredential: provider => this.options.getCredential?.(provider) ?? Promise.resolve('') }, wanted, controller.signal)
      if (controller.signal.aborted) { await runtime.close(); throw new Error('Cloud model initialization cancelled') }
    } catch (error) { this.cloudLanguageControllers.delete(controller); this.onDemandLocalLanguageControllers.delete(controller); throw error }
    let entry: GatewayRequestSnapshot
    try { entry = this.begin('llm', wanted) }
    catch (error) { this.cloudLanguageControllers.delete(controller); this.onDemandLocalLanguageControllers.delete(controller); controller.abort(); await runtime.close(); throw error }
    let released = false
    const release = (error?: unknown) => {
      if (released) return
      released = true; this.cloudLanguageLeases.delete(release); this.onDemandLocalLanguageLeases.delete(release); this.finish(entry, error); controller.abort()
      this.cloudLanguageControllers.delete(controller); this.onDemandLocalLanguageControllers.delete(controller)
      const closing = runtime.close().catch(error => console.error('[gateway] cloud language model close failed', error)).finally(() => this.cloudLanguageClosing.delete(closing))
      this.cloudLanguageClosing.add(closing)
    }
    this.cloudLanguageLeases.add(release)
    if (local) this.onDemandLocalLanguageLeases.add(release)
    return { ...runtime, signal: controller.signal, release }
  }

  private async startInternal(version = this.stopVersion): Promise<ModelGatewaySnapshot> {
    if (version !== this.stopVersion) return this.snapshot()
    if (this.state === 'running') return this.snapshot()
    this.stopping = false; this.state = 'starting'; this.error = undefined; this.errorCode = undefined; this.changed()
    this.loadingController = new AbortController()
    try {
      await this.revealKey()
      const config = modelGatewaySettingsSchema.parse(this.options.getSettings().modelGateway)
      this.host = config.host; this.port = config.port
      this.externalEnabled = config.externalEnabled !== false
      if (this.externalEnabled) await this.startListener()
      await this.configureWorkers()
      if (this.stopping) return this.snapshot()
      this.state = 'running'; this.changed()
      if (this.options.backendInstances) {
        this.backendPolling = setInterval(() => { void this.refreshBackendStates() }, 500)
        this.backendPolling.unref?.()
      }
    } catch (error) {
      console.error('[gateway.start]', error)
      if (this.stopping || version !== this.stopVersion) return this.snapshot()
      await this.stopInternal({ message: error instanceof Error ? error.message : String(error), code: normalizeThrownError(error).code },
        this.options.getSettings().modelGateway.loadMode !== 'direct')
    }
    return this.snapshot()
  }

  private async startListener(): Promise<void> {
      this.server = createServer((request, response) => { void this.http(request, response) })
      this.server.requestTimeout = 30_000; this.server.headersTimeout = 10_000; this.server.keepAliveTimeout = 5000
      this.server.on('connection', socket => { this.sockets.add(socket); socket.once('close', () => this.sockets.delete(socket)) })
      this.webSockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, perMessageDeflate: false })
      this.server.on('upgrade', (request, socket, head) => {
        try {
          const url = new URL(request.url ?? '/', 'http://localhost')
          if (url.pathname !== '/v2/realtime') throw new GatewayError(404, 'Unknown endpoint')
          const ticket = url.searchParams.get('ticket')
          if (ticket) {
            const expires = this.tickets.get(ticket)
            if (!expires || expires < Date.now()) throw new GatewayError(401, 'Invalid realtime ticket')
            this.tickets.delete(ticket)
          }
          else this.authorize(request)
          if (this.state !== 'running') throw new GatewayError(503, 'Gateway is loading')
          if (this.clients.size >= 8) throw new GatewayError(429, 'Too many realtime sessions')
          this.webSockets!.handleUpgrade(request, socket, head, client => this.realtime(client, request))
        } catch (error) {
          const status = error instanceof GatewayError ? error.status : 400
          socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
        }
      })
      await new Promise<void>((resolve, reject) => { this.server!.once('error', reject); this.server!.listen(this.port, this.host, () => { this.server!.removeListener('error', reject); resolve() }) })
      this.server.on('error', () => { this.error = 'Gateway listener failed'; this.state = 'failed'; this.changed(); void this.stop() })
  }

  private async stopListener(): Promise<void> {
    for (const client of this.clients) client.terminate()
    this.clients.clear(); this.tickets.clear()
    this.webSockets?.close(); this.webSockets = undefined
    for (const socket of this.sockets) socket.destroy()
    const server = this.server; this.server = undefined
    if (server) await new Promise<void>(resolve => server.close(() => resolve()))
  }

  /** The binding a capability had before the gateway owned model selection. */
  private legacyBinding(kind: WorkerKind, settings: AppSettings, nativeFallback: boolean): string {
    if (kind === 'asr') {
      const provider = settings.recognition.provider ?? 'local'
      return provider === 'local' ? `resource:${settings.recognition.modelId}` : `cloud:${provider}`
    }
    if (kind === 'tts') return normalizeModelBinding(kind, settings.synthesis.modelId)
    const translation = nativeFallback ? { ...settings.translation, ...settings.translation.fallback } : settings.translation
    const provider = translation.provider
    if (provider === 'local') return `resource:${settings.translation.localModelId}`
    // A native-speech session binds the text backup instead, whose connection and credential live in
    // the fallback configuration rather than the primary one.
    if (nativeFallback) return `native:${provider}`
    if (provider === 'cloud') return `mt-custom:${translation.customModelId || settings.translation.customModelId || 'legacy'}`
    return `cloud:${provider}`
  }

  private bindingFor(kind: WorkerKind, config: ModelGatewaySettings, settings: AppSettings): string {
    if (kind === 'mt' && !normalizeModelBinding(kind, config.mtModel) &&
      settings.translation.provider === 'recognition' && settings.translation.fallback.provider !== 'disabled') {
      return this.legacyBinding(kind, settings, true)
    }
    return gatewayModelBinding(settings, kind, config) || (settings.modelPolicy ? '' : this.legacyBinding(kind, settings, false))
  }

  /** The backup binding the gateway page chose, or the empty string when there is none. */
  private fallbackBindingFor(config: ModelGatewaySettings): string {
    return normalizeModelBinding('mt', config.mtFallbackModel)
  }

  private publicBinding(kind: WorkerKind): string {
    const settings = this.options.getSettings()
    const config = settings.modelGateway
    const legacy = normalizeModelBinding(kind, config.externalModels?.[kind])
    // Keep explicit legacy API mappings readable; new configurations share the gateway binding.
    if (config.externalCapabilities?.[kind] === false || (!legacy && !config[kind])) throw new GatewayError(503, 'This capability is not exposed through the public API', 'capability_disabled')
    return legacy || gatewayModelBinding(settings, kind)
  }

  /**
   * Everything one worker instance needs, derived from a binding alone. Credentials are read here
   * and never leave the main process: they reach the worker through its init payload only.
   */
  private async plan(kind: WorkerKind, binding: string, resources: ResourceRecord[], settings: AppSettings, config: ModelGatewaySettings): Promise<WorkerPlan> {
    const policyBinding = binding === 'native:cloud' ? 'mt-custom:legacy-fallback' : binding.startsWith('native:') ? `cloud:${binding.slice(7)}` : binding
    const local = bindingIsLocal(binding)
    if (local && !isModelEnabled(settings, kind, policyBinding)) throw new GatewayError(503, 'Enable this model in Model Management before using it.', 'model_disabled')
    const nativeFallback = settings.translation.provider === 'recognition' && settings.translation.fallback.provider !== 'disabled'
    // A `native:` binding is the text backup of a native-speech session: its connection fields and
    // credential slot come from the fallback configuration, not the primary one.
    const backup = binding.startsWith('native:')
    if (!local && !backup && !buildConfiguredCloudModels(settings, await this.credentialPresence(settings))[kind].some(model => model.binding === binding)) throw new GatewayError(503, 'The cloud model configuration or credentials are incomplete.', 'invalid_configuration')
    if (backup && binding === 'native:cloud' && !legacyFallbackReady(settings, await this.credentialPresence(settings))) throw new GatewayError(503, 'The backup cloud model configuration or credentials are incomplete.', 'invalid_configuration')
    const backupSettings = backup ? { ...settings.translation, ...settings.translation.fallback } as AppSettings['translation'] : settings.translation
    const translationProvider = (binding.startsWith('mt-custom:') ? 'cloud'
      : binding.startsWith('cloud:') || binding.startsWith('native:') ? binding.slice(binding.indexOf(':') + 1) : 'local') as TranslationProvider
    const workerConfig: GatewayWorkerResult = { compute: settings.compute,
      recognitionProvider: kind === 'asr' ? (isCloudRecognition(binding) ? binding.slice(6) : 'local') : 'aliyun',
      recognitionModelId: kind === 'asr' && local ? binding.slice(9) : undefined,
      translationProvider: kind === 'mt' ? translationProvider : 'local',
      translationModelId: kind === 'mt' && local ? binding.slice(9) : undefined,
      sourceLanguage: 'auto', targetLanguages: kind === 'mt' ? [config.targetLanguage] : [],
      max_segment_ms: settings.recognition.max_segment_ms, silence_end_ms: settings.recognition.silence_end_ms }
    const nameOf = (): string => local
      ? resources.find(item => item.resourceId === binding.slice(9))?.name ?? binding.slice(9)
      : kind === 'asr' ? (binding === 'cloud:aliyun' ? settings.recognition.aliyunModel ?? 'Aliyun' : settings.recognition.minimaxModel ?? 'MiniMax')
        : binding.startsWith('mt-custom:') ? customModelsOf(settings.translation).find(item => item.id === binding.slice(10))?.name ?? 'Custom API'
          : kind === 'mt' ? backupSettings.cloudName || backupSettings.cloudModel || translationProvider
            : binding === MIMO_TTS_BINDING ? MIMO_TTS_NAME : binding.slice(6)
    if (kind === 'mt' && binding === 'cloud:recognition') throw new GatewayError(400, 'The native translation provider returns translation with audio. Select a text translation model for nola-mt.')
    if (!local) {
      if (kind === 'asr') {
        Object.assign(workerConfig, recognitionFieldsOf({ ...settings.recognition, provider: binding.slice(6) as 'aliyun' | 'minimax' }))
        const key = await this.options.getCredential?.(binding === 'cloud:aliyun' ? 'aliyun-asr' : 'minimax-asr')
        if (!key) throw new GatewayError(503, 'The configured cloud recognition service has no API key.', 'model_unavailable')
        workerConfig.recognitionOptions = { ...workerConfig.recognitionOptions as object, apiKey: key }
      } else if (kind === 'mt') {
        const profileId = binding.startsWith('mt-custom:') ? binding.slice(10) : undefined
        const plan = profileId && workspaceChatConnection(settings.modelWorkspace, profileId)?.service === CHATGPT_PLAN_SERVICE
        if (plan && !this.options.inferBackend) throw new GatewayError(503, 'ChatGPT translation needs the desktop backend.', 'model_unavailable')
        if (!plan) {
          const options = backup ? translationOptionsOf(backupSettings)
            : translationOptionsFor(settings.translation, translationProvider, profileId, settings.modelWorkspace)
          const credential: CredentialProvider | undefined = translationProvider === 'cloud'
            ? backup ? 'fallback-cloud' : customCredentialSlot(binding.slice(10), settings.modelWorkspace)
            : undefined
          // A missing key stays a request-time failure rather than a load failure.
          const key = credential ? await this.options.getCredential?.(credential) : undefined
          workerConfig.translationOptions = { ...options as object, ...(key ? { apiKey: key } : {}) }
        }
      }
    }
    let fallbackConfig: GatewayWorkerResult | undefined
    let fallbackResourceId: string | undefined
    let fallbackUsesPrimary = false
    if (kind === 'mt' && !this.options.inferBackend) {
      const chosen = this.fallbackBindingFor(config)
      if (chosen) {
        if (chosen !== binding && backendCloudMt(chosen)) {
          const base = await this.plan('mt', chosen, resources, settings, config).catch(error => {
            if (!(error instanceof GatewayError)) throw error
            return undefined
          })
          fallbackConfig = base?.workerConfig
          fallbackResourceId = base?.resourceId
        }
      } else if (nativeFallback) {
        fallbackUsesPrimary = true
      } else {
        const legacy = fallbackTranslationFieldsOf(settings.translation)
        if (legacy.fallbackTranslationProvider) {
          const provider = legacy.fallbackTranslationProvider
          const fallbackBinding = provider === 'local' ? `resource:${settings.translation.localModelId}` : provider === 'cloud' ? 'mt-custom:legacy-fallback' : `cloud:${provider}`
          if (!isModelEnabled(settings, 'mt', fallbackBinding)) throw new GatewayError(503, 'Enable the backup model in Model Management before using it.', 'model_disabled')
          if (provider === 'local' && fallbackBinding !== binding) throw new GatewayError(503, 'The local backup model is not loaded.', 'model_not_loaded')
          if (provider === 'cloud' && !legacyFallbackReady(settings, await this.credentialPresence(settings))) throw new GatewayError(503, 'The backup cloud model configuration or credentials are incomplete.', 'invalid_configuration')
          if (provider === 'local') fallbackUsesPrimary = true
          else {
            fallbackConfig = { ...workerConfig, translationProvider: provider,
              translationOptions: legacy.fallbackTranslationOptions as object }
            const credential: CredentialProvider | undefined = provider === 'cloud' ? 'fallback-cloud' : undefined
            if (credential && this.options.getCredential) {
              const apiKey = await this.options.getCredential(credential)
              fallbackConfig.translationOptions = { ...legacy.fallbackTranslationOptions as object, ...(apiKey ? { apiKey } : {}) }
            }
          }
        }
      }
    }
    const resourceId = local ? binding.slice(9) : undefined
    if (local) {
      const record = resources.find(item => item.resourceId === resourceId)
      if (!record?.installed || record.kind !== RESOURCE_KIND[kind]) throw new GatewayError(503, 'Select an installed model with the correct capability.', 'model_unavailable')
    }
    return { name: nameOf(), ...(resourceId ? { resourceId } : {}), workerConfig, ...(fallbackConfig ? { fallbackConfig, fallbackResourceId } : {}),
      fallbackUsesPrimary, signature: createHash('sha256').update(JSON.stringify([binding, workerConfig, fallbackConfig, fallbackUsesPrimary])).digest('hex') }
  }

  private async configureWorkers(): Promise<void> {
    const stored = this.options.getSettings()
    const config = modelGatewaySettingsSchema.parse(stored.modelGateway)
    const needsInventory = config.ocr || this.ocrLoaded || !!this.ocrOpening || config.llm || WORKER_KINDS.some(kind => config[kind] && (bindingIsLocal(this.bindingFor(kind, config, stored))
      || (kind === 'mt' && (bindingIsLocal(this.fallbackBindingFor(config)) || stored.translation.fallback.provider === 'local'))))
    const resources = needsInventory ? await this.options.listResources().catch(() => []) : []
    this.inventory = resources
    const localModels = WORKER_KINDS.filter(kind => config[kind])
      .map(kind => this.bindingFor(kind, config, stored)).filter(bindingIsLocal)
    const backup = this.fallbackBindingFor(config)
    const localBackup = config.mt && bindingIsLocal(backup) && !localModels.includes(backup)
      && isModelEnabled(stored, 'mt', backup)
    if (localBackup) localModels.push(backup)
    this.loadedMtBackup = ''
    await this.options.configureBackendLoading?.(config.loadMode ?? 'on-demand',
      localModels.map(binding => binding.slice(9)), this.loadingController.signal)
    if (localBackup && config.loadMode === 'direct' && this.options.loadBackend) {
      await this.options.loadBackend('mt', backup, this.loadingController.signal)
      this.loadedMtBackup = backup
    }
    await Promise.all([...WORKER_KINDS.map(kind => this.configureCapability(kind, config, stored, resources)), this.configureLanguageModel(), this.ocrOpening ?? this.configureOcr(resources)])
  }

  private async configureOcr(resources: ResourceRecord[], force = false): Promise<void> {
    const settings = this.options.getSettings()
    const binding = followGatewayBinding(settings, 'ocr')
    if (!settings.modelGateway.ocr) {
      if (this.ocrRefs) return
      if (this.ocrLoaded) await this.options.ocr?.release()
      this.ocrLoaded = false
      this.services.ocr = { state: 'stopped', model: '', name: '' }; this.changed(); return
    }
    if (this.ocrLoaded && this.services.ocr.model === binding && this.services.ocr.state === 'ready'
      && isModelEnabled(settings, 'ocr', binding) && resources.some(item => item.installed && `resource:${item.resourceId}` === binding)) { this.scheduleModelIdle('ocr'); return }
    if (this.ocrLoaded) { await this.options.ocr?.release(); this.ocrLoaded = false }
    const resource = resources.find(item => `resource:${item.resourceId}` === binding && item.kind === 'ocrModel')
    let attemptedLoad = false
    try {
      if (!resource?.installed || !this.options.ocr) throw new Error('ocrMissing')
      if (!isModelEnabled(settings, 'ocr', binding)) throw new Error('model_disabled')
      if (!force && settings.modelGateway.loadMode !== 'direct') {
        this.services.ocr = { state: 'pending', model: binding, name: resource.name }; this.changed(); return
      }
      this.services.ocr = { state: 'loading', model: binding, name: resource.name }; this.changed()
      attemptedLoad = true
      await this.options.ocr.load(resource.resourceId)
      this.ocrLoaded = true
      if (!this.stopping) this.services.ocr = { state: 'ready', model: binding, name: resource.name }
      this.scheduleModelIdle('ocr')
    } catch (error) {
      if (attemptedLoad) {
        // A timed-out HTTP load can still finish natively; release it before allowing another owner.
        try { await this.options.ocr!.release(); this.ocrLoaded = false }
        catch { this.ocrLoaded = true }
      }
      if (!this.stopping) this.services.ocr = { state: 'failed', model: binding, name: resource?.name ?? '',
        error: error instanceof Error ? error.message : 'ocrFailed' }
    }
    this.changed()
  }

  private async configureCapability(kind: WorkerKind, config: ModelGatewaySettings, stored: AppSettings, resources: ResourceRecord[]): Promise<void> {
    const enabled = config[kind] === true
    const previous = this.eager.get(kind) ?? ''
    const binding = enabled ? this.bindingFor(kind, config, stored) : ''
    this.eager.set(kind, binding)
    if (!enabled) {
      const owned = [...this.slots.values()].filter(slot => slot.kind === kind && bindingIsLocal(slot.binding))
      for (const slot of owned) this.slots.delete(`${slot.kind}:${slot.binding}`)
      const retiringNow = [...this.retiring].filter(slot => slot.kind === kind && bindingIsLocal(slot.binding))
      for (const slot of retiringNow) this.retiring.delete(slot)
      await Promise.all([...owned, ...retiringNow].map(slot => this.closeSlot(slot)))
      this.services[kind] = { state: 'stopped', model: '', name: '' }
      this.changed(); return
    }
    // A cloud binding that stopped being configured (key removed, profile deleted) must not stay warm.
    await this.pruneLazy(kind, config, stored, resources)
    let plan: WorkerPlan
    try { plan = await this.plan(kind, binding, resources, stored, config) }
    catch (error) {
      if (this.stopping) return
      const message = error instanceof GatewayError ? error.message : 'Model could not load. Check the model configuration, runtime and connection.'
      this.services[kind] = { state: 'failed', model: binding, name: '', error: message, errorCode: error instanceof GatewayError ? error.code : 'inference_failed' }
      this.changed(); return
    }
    if (!bindingIsLocal(binding) || this.usesBackend(kind, binding)) {
      const existing = this.slots.get(`${kind}:${binding}`)
      if (existing && !existing.retired && (existing.signature !== plan.signature || (bindingIsLocal(binding) && !existing.lazy))) {
        this.slots.delete(`${kind}:${binding}`); this.retire(existing)
      }
      if (previous && previous !== binding) {
        const stale = this.slots.get(`${kind}:${previous}`)
        if (stale) { this.slots.delete(`${kind}:${previous}`); this.retire(stale) }
      }
      if (this.stopping) return
      this.services[kind] = { state: bindingIsLocal(binding) ? 'pending' : 'ready', model: binding, name: plan.name,
        ...(bindingIsLocal(binding) ? { providerName: 'local' } : {}),
        ...(kind === 'asr' ? { nativeTranslation: binding === 'cloud:aliyun' && supportsRecognitionNativeTranslation({ ...stored.recognition, provider: 'aliyun' }) } : {}) }
      this.changed()
      if (bindingIsLocal(binding) && config.loadMode === 'direct' && this.options.loadBackend) {
        this.services[kind].state = 'loading'; this.changed()
        try {
          await this.options.loadBackend(kind, binding, this.loadingController.signal)
          if (!this.stopping) this.services[kind].state = 'ready'
        } catch (error) {
          console.error('[gateway.load]', error)
          if (!this.stopping) this.services[kind] = { ...this.services[kind], state: 'failed',
            error: error instanceof Error ? error.message : 'Model load failed',
            errorCode: error instanceof BackendModelError ? error.engineCode : 'inference_failed' }
        }
        this.changed()
      } else await this.refreshBackendStates()
      return
    }
    const existing = this.slots.get(`${kind}:${binding}`)
    if (existing && !existing.retired && existing.signature === plan.signature && this.services[kind].state === 'ready') {
      existing.lazy = config.loadMode !== 'direct'
      this.clearIdle(existing)
      if (!existing.refs && existing.lazy) { existing.refs++; this.unhold(existing) }
      return
    }
    if (existing && !existing.retired) { this.slots.delete(`${kind}:${binding}`); this.retire(existing) }
    if (previous && previous !== binding) {
      const stale = this.slots.get(`${kind}:${previous}`)
      if (stale) { this.slots.delete(`${kind}:${previous}`); this.retire(stale) }
    }
    if (this.stopping) return
    if (config.loadMode !== 'direct') {
      this.services[kind] = { state: 'pending', model: binding, name: plan.name }; this.changed(); return
    }
    this.services[kind] = { state: 'loading', model: binding, name: plan.name }
    this.changed()
    try {
      await this.createSlot(kind, binding, plan, false)
      const slot = this.slots.get(`${kind}:${binding}`)
      if (!slot || this.stopping || this.eager.get(kind) !== binding) { await slot?.worker.close(); return }
      const ready = await slot.worker.ready
      if (this.stopping || this.slots.get(`${kind}:${binding}`) !== slot) return
      this.services[kind] = { ...this.services[kind], state: 'ready',
        ...(typeof ready.providerName === 'string' ? { providerName: ready.providerName } : {}),
        ...(kind === 'asr' ? { nativeTranslation: ready.nativeTranslation === true } : {}),
        ...(kind === 'mt' ? { fallback: ready.fallbackReady === true, fallbackReady: ready.fallbackReady === true,
          ...(typeof ready.fallbackProviderName === 'string' ? { fallbackProviderName: ready.fallbackProviderName } : {}) } : {}),
        ...(Array.isArray(ready.voices) ? { voices: ready.voices.filter((voice): voice is string => typeof voice === 'string') } : {}) }
    } catch (error) {
      const slot = this.slots.get(`${kind}:${binding}`)
      if (slot) { this.slots.delete(`${kind}:${binding}`); await slot.worker.close() }
      if (!this.stopping) {
        const known = error instanceof GatewayError && /^(Select an installed|The configured|The saved|The native|Model gateway)/.test(error.message)
        this.services[kind] = { state: 'failed', model: binding, name: plan.name, error: known ? error.message : 'Model could not load. Check the model configuration, runtime and connection.', errorCode: error instanceof GatewayError ? error.code : 'inference_failed' }
      }
    }
    this.changed()
  }

  /** Drop warm cloud instances whose binding is no longer configured. */
  private async pruneLazy(kind: WorkerKind, config: ModelGatewaySettings, stored: AppSettings, resources: ResourceRecord[]): Promise<void> {
    for (const slot of [...this.slots.values()]) {
      if (slot.kind !== kind || !slot.lazy || slot.refs || slot.retired) continue
      const valid = await this.plan(kind, slot.binding, resources, stored, config).then(() => true, () => false)
      if (!valid) { this.slots.delete(`${kind}:${slot.binding}`); await this.closeSlot(slot) }
    }
  }

  private async createSlot(kind: WorkerKind, binding: string, plan: WorkerPlan, lazy: boolean): Promise<WorkerSlot> {
    const launch = await this.options.directLaunch(binding)
    if (this.stopping && bindingIsLocal(binding)) throw new GatewayError(503, 'Model Gateway stopped while opening the model.', 'gateway_not_running')
    const key = `${kind}:${binding}`
    const slot: WorkerSlot = { worker: undefined as unknown as GatewayWorker, kind, binding, signature: plan.signature, refs: 0, retired: false,
      lazy, resources: [...new Set([...(plan.resourceId ? [plan.resourceId] : []), ...(plan.fallbackResourceId ? [plan.fallbackResourceId] : [])])] }
    slot.worker = (this.options.createWorker ?? createGatewayWorker)(launch, { kind, ...(plan.resourceId ? { resourceId: plan.resourceId } : {}),
      config: plan.workerConfig, ...(plan.fallbackConfig ? { fallbackConfig: plan.fallbackConfig, fallbackResourceId: plan.fallbackResourceId } : {}),
      ...(plan.fallbackUsesPrimary ? { fallbackUsesPrimary: true } : {}) }, message => {
      // Only the bound instance reports through the service state; a warm cloud failure is per-request.
      if (this.slots.get(key) !== slot || this.eager.get(kind) !== binding || this.stopping) return
      this.services[kind].state = 'failed'; this.services[kind].error = message; this.changed()
    })
    this.slots.set(key, slot)
    return slot
  }

  /**
   * Resolve the instance a consumer asked for. An empty binding means the capability's own binding;
   * an unconfigured or unloaded local model is refused with the action the user has to take.
   */
  private async ensureSlot(kind: WorkerKind, binding: string): Promise<WorkerSlot> {
    const stored = this.options.getSettings()
    const config = modelGatewaySettingsSchema.parse(stored.modelGateway)
    const wanted = binding || this.eager.get(kind) || this.bindingFor(kind, config, stored)
    if (!wanted) throw new GatewayError(503, `${kind.toUpperCase()} has no model bound in Model Gateway.`, 'model_unavailable')
    if (bindingIsLocal(wanted)) this.requireLocalBinding(kind, wanted, stored)
    const key = `${kind}:${wanted}`
    const ready = (slot?: WorkerSlot) => slot && !slot.retired && this.services[slot.kind].model === slot.binding
      ? this.services[slot.kind].state === 'ready' : slot && !slot.retired
    const pending = this.creating.get(key)
    if (pending) return pending.then(slot => { if (!ready(slot)) throw new GatewayError(503, `${kind.toUpperCase()} instance stopped.`, 'model_unavailable'); return slot })
    const found = this.slots.get(key)
    if (bindingIsLocal(wanted) && found && ready(found)) return found
    const task = (async () => {
      const resources = bindingIsLocal(wanted) ? await this.options.listResources() : []
      const plan = await this.plan(kind, wanted, resources, stored, config)
      if (JSON.stringify(stored) !== JSON.stringify(this.options.getSettings())) throw new GatewayError(409, 'Model configuration changed during initialization. Retry the request.', 'configuration_changed')
      if (found && !found.retired && found.signature === plan.signature) return found
      if (found) { this.slots.delete(key); this.retire(found) }
      const selected = bindingIsLocal(wanted) && this.services[kind].model === wanted
      if (selected) { this.services[kind].state = 'loading'; this.changed() }
      const slot = await this.createSlot(kind, wanted, plan, !bindingIsLocal(wanted) || this.usesBackend(kind, wanted) || config.loadMode !== 'direct')
      try { await slot.worker.ready }
      catch (error) {
        if (selected && !this.stopping) { this.services[kind] = { ...this.services[kind], state: 'failed', error: error instanceof Error ? error.message : 'Model load failed' }; this.changed() }
        if (this.slots.get(key) === slot) { this.slots.delete(key); await this.closeSlot(slot) }
        throw error
      }
      if ((bindingIsLocal(wanted) && this.stopping) || this.slots.get(key) !== slot) throw new GatewayError(503, `${kind.toUpperCase()} instance stopped.`, 'model_unavailable')
      if (selected) { this.services[kind].state = 'ready'; this.changed() }
      slot.refs++
      this.unhold(slot)
      return slot
    })()
    this.creating.set(key, task)
    try { return await task } finally { if (this.creating.get(key) === task) this.creating.delete(key) }
  }

  private usesBackend(kind: WorkerKind, binding: string): boolean {
    if (kind === 'tts' && binding === MIMO_TTS_BINDING) return !!this.options.inferBackend
    if (!this.options.inferBackend) return false
    if (kind === 'asr' && backendCloudAsr(binding)) return true
    if (kind === 'mt' && backendCloudMt(binding)) return true
    return binding.startsWith('resource:')
  }

  requireLocalBinding(kind: WorkerKind, binding: string, settings = this.options.getSettings()): void {
    const policyBinding = binding === 'native:cloud' ? 'mt-custom:legacy-fallback' : binding.startsWith('native:') ? `cloud:${binding.slice(7)}` : binding
    if (!isModelEnabled(settings, kind, policyBinding)) throw new GatewayError(503, 'Enable this model in Model Management before using it.', 'model_disabled')
    if (!needsPreloadedModel(settings.modelGateway, binding)) return
    if (!this.isRunning) throw new GatewayError(503, 'Start Model Gateway before using a preloaded model.', 'gateway_not_running')
    if (!settings.modelGateway[kind]) throw new GatewayError(503, `${kind.toUpperCase()} is not loaded in Model Gateway.`, 'model_not_loaded')
    if (binding !== this.eager.get(kind)) throw new GatewayError(404, 'This local model is not loaded in Model Gateway. Load it there or pick a cloud interface.', 'model_not_found')
    const service = this.services[kind]
    if (service.model !== binding || service.state !== 'ready') {
      throw new GatewayError(503, service.error ?? 'Model configuration is unavailable.', service.errorCode ?? 'model_unavailable')
    }
  }

  private unhold(slot: WorkerSlot): void {
    slot.refs--
    // Only the retirement owner closes it, so a lease released after the capability was already
    // stopped does not report a second teardown of the same process.
    if (slot.retired && !slot.refs) { if (this.retiring.delete(slot)) void this.closeSlot(slot); return }
    if (slot.lazy && !slot.refs) {
      this.clearIdle(slot)
      slot.idle = setTimeout(() => {
        if (slot.refs || slot.retired) return
        if (this.slots.get(`${slot.kind}:${slot.binding}`) === slot) this.slots.delete(`${slot.kind}:${slot.binding}`)
        void this.closeSlot(slot)
        if (bindingIsLocal(slot.binding) && this.services[slot.kind].model === slot.binding && !this.stopping) {
          this.services[slot.kind].state = 'pending'; this.changed()
        }
      }, bindingIsLocal(slot.binding) ? LOCAL_IDLE_MS : LAZY_IDLE_MS)
      slot.idle.unref?.()
    }
  }
  private clearIdle(slot: WorkerSlot): void { if (slot.idle) { clearTimeout(slot.idle); slot.idle = undefined } }
  private async closeSlot(slot: WorkerSlot): Promise<void> { this.clearIdle(slot); await slot.worker.close() }

  private retire(slot: WorkerSlot): void {
    slot.retired = true; this.clearIdle(slot); this.retiring.add(slot)
    if (!slot.refs) { this.retiring.delete(slot); void this.closeSlot(slot) }
  }
  private async stopInternal(failure?: { message: string; code: string }, keepOnDemand = false): Promise<ModelGatewaySnapshot> {
    this.stopping = true; this.state = 'stopping'; this.changed()
    if (this.backendPolling) clearInterval(this.backendPolling)
    this.backendPolling = undefined
    for (const timer of this.modelIdle.values()) clearTimeout(timer)
    this.modelIdle.clear()
    const external = [...this.externalMt.values()]
    await Promise.all(external.map(lease => lease.cancel()))
    await Promise.all(external.map(lease => lease.done))
    for (const controller of this.controllers) controller.abort()
    this.loadingLanguageModel?.abort()
    if (!keepOnDemand) {
      for (const controller of this.ocrControllers) controller.abort()
      for (const controller of this.onDemandLocalLanguageControllers) controller.abort()
      for (const release of this.onDemandLocalLanguageLeases) release()
    }
    await Promise.all([this.ocrOpening, this.languageOpening].map(task => task?.catch(() => undefined)))
    await Promise.all(this.cloudLanguageClosing)
    const languageModels = [...this.retiredLanguageModels, ...(this.llm ? [this.llm] : [])]
    for (const slot of languageModels) slot.controller.abort()
    const workers = [...this.slots.values(), ...this.retiring].filter(slot => bindingIsLocal(slot.binding))
    const keepOcr = keepOnDemand && this.ocrRefs > 0 && this.ocrLoaded
    await Promise.all([this.stopListener(), ...workers.map(slot => this.closeSlot(slot)), ...languageModels.map(slot => slot.runtime.close()),
      ...(this.ocrLoaded && !keepOcr ? [this.options.ocr!.release().finally(() => { this.ocrLoaded = false })] : [])])
    this.llm = undefined; this.retiredLanguageModels.clear()
    for (const slot of workers) { this.slots.delete(`${slot.kind}:${slot.binding}`); this.retiring.delete(slot) }
    this.eager.clear()
    this.loadedMtBackup = ''
    await this.options.configureBackendLoading?.('on-demand', [], AbortSignal.timeout(10000))
    this.tickets.clear()
    for (const kind of KINDS) if (kind !== 'ocr' || !keepOcr) this.services[kind] = { ...this.services[kind], state: 'stopped', error: undefined }
    this.stopping = false
    if (keepOcr) this.scheduleModelIdle('ocr')
    this.state = failure ? 'failed' : 'stopped'; this.error = failure?.message; this.errorCode = failure?.code; this.changed(); return this.snapshot()
  }

  private async configureLanguageModel(force = false): Promise<void> {
    if (this.stopping) return
    const settings = this.options.getSettings()
    const binding = gatewayModelBinding(settings, 'llm')
    const previous = this.llm
    if (!settings.modelGateway.llm) {
      for (const retired of this.retiredLanguageModels) retired.controller.abort()
      this.llm = undefined
      if (previous) {
        previous.retired = true
        previous.controller.abort()
        if (previous.refs) this.retiredLanguageModels.add(previous)
        else await previous.runtime.close()
      }
      this.services.llm = { state: 'stopped', model: binding, name: '' }
      this.changed()
      return
    }
    const services: DirectModelServices = { getSettings: this.options.getSettings,
      getCredential: provider => this.options.getCredential?.(provider) ?? Promise.resolve('') }
    let cloudName = ''
    let signature: string
    const local = bindingIsLocal(binding)
    const disabled = local ? !isModelEnabled(settings, 'llm', binding) : isCloudModelDisabled(settings, 'llm', binding)
    try {
      const profile = customModelsOf(settings.translation).find(item => item.id === binding.replace(/^custom:/, ''))
      if (!local && !disabled) {
        const configured = (await buildConfiguredCloudModels(settings, await this.credentialPresence(settings))).llm.find(model => model.binding === binding)
        if (!configured) throw new Error('The selected cloud LLM is not configured or ready')
        cloudName = configured.name
      }
      signature = createHash('sha256').update(JSON.stringify([binding, settings.compute, profile,
        local && localChatSettingsOf(settings.modelWorkspace, binding.slice(9)),
        profile && workspaceChatConnection(settings.modelWorkspace, profile.id), this.concurrencyFor('llm', binding)])).digest('hex')
    } catch {
      if (this.stopping) return
      this.services.llm = { state: 'failed', model: binding, name: '', error: 'LLM credentials are unavailable' }
      this.changed(); return
    }
    if (!disabled && previous?.signature === signature && this.services.llm.state === 'ready') { this.scheduleModelIdle('llm'); return }
    this.llm = undefined
    if (previous) {
      previous.retired = true
      if (previous.refs) this.retiredLanguageModels.add(previous)
      else await previous.runtime.close()
    }
    if (this.stopping) return
    if (disabled) {
      this.services.llm = { state: 'failed', model: binding, name: '', error: 'Enable this model in Model Management before loading it.', errorCode: 'model_disabled' }
      this.changed(); return
    }
    if (!local) {
      this.services.llm = { state: 'ready', model: binding, name: cloudName }
      this.changed(); return
    }
    if (!force && settings.modelGateway.loadMode !== 'direct') {
      this.services.llm = { state: 'pending', model: binding, name: this.inventory.find(item => `resource:${item.resourceId}` === binding)?.name ?? binding.slice(9) }
      this.changed(); return
    }
    this.services.llm = { state: 'loading', model: binding, name: '' }; this.changed()
    const controller = new AbortController()
    this.loadingLanguageModel = controller
    try {
      const runtime = await (this.options.createLanguageModel ?? createGatewayLanguageModel)(services, binding, controller.signal)
      if (this.stopping) { await runtime.close(); return }
      const slot = { runtime, signature, refs: 0, retired: false, controller }
      this.llm = slot
      this.services.llm = { state: 'ready', model: binding, name: runtime.name }
      this.scheduleModelIdle('llm')
      runtime.onFailed?.(() => {
        controller.abort()
        if (this.llm === slot && !this.stopping) {
          this.services.llm = { state: 'failed', model: binding, name: runtime.name, error: 'Local LLM stopped. Restart the capability in Model Gateway.' }
          this.changed()
        }
      })
    } catch (error) {
      console.error('[gateway.llm.load]', error)
      if (!this.stopping) this.services.llm = { state: 'failed', model: binding, name: '', error: 'LLM could not initialize. Check the selected model, protocol and runtime.' }
    } finally { if (this.loadingLanguageModel === controller) this.loadingLanguageModel = undefined; this.changed() }
  }

  private clearModelIdle(kind: 'llm' | 'ocr'): void {
    const timer = this.modelIdle.get(kind)
    if (timer) clearTimeout(timer)
    this.modelIdle.delete(kind)
  }
  private scheduleModelIdle(kind: 'llm' | 'ocr'): void {
    this.clearModelIdle(kind)
    if (this.stopping || this.options.getSettings().modelGateway.loadMode === 'direct'
      || (kind === 'llm' ? this.llm?.refs : this.ocrRefs)) return
    const timer = setTimeout(() => {
      this.modelIdle.delete(kind)
      void this.serialize(async () => {
        if (this.stopping || this.options.getSettings().modelGateway.loadMode === 'direct'
          || (kind === 'llm' ? this.llm?.refs : this.ocrRefs)) return
        if (kind === 'llm') { const slot = this.llm; this.llm = undefined; await slot?.runtime.close() }
        else { await this.options.ocr?.release(); this.ocrLoaded = false }
        this.services[kind].state = 'pending'; this.changed()
      }).catch(error => console.error('[gateway.idle]', error))
    }, LOCAL_IDLE_MS)
    timer.unref?.()
    this.modelIdle.set(kind, timer)
  }

  private authorize(request: IncomingMessage): void {
    const header = request.headers.authorization ?? ''
    const offered = header.startsWith('Bearer ') ? header.slice(7) : ''
    const left = Buffer.from(offered); const right = Buffer.from(this.key)
    if (!right.length || left.length !== right.length || !timingSafeEqual(left, right)) throw new GatewayError(401, 'Invalid API key', 'authentication_error')
  }
  private concurrencyFor(kind: GatewayCapability, binding: string): number {
    return gatewayConcurrency(binding, this.options.getSettings().modelGateway.concurrency?.[kind],
      this.inventory.find(resource => `resource:${resource.resourceId}` === binding))
  }
  private begin(kind: GatewayCapability, model: string, admit = true): GatewayRequestSnapshot {
    const active = this.requests.filter(request => request.status === 'running' && request.kind === kind && request.model === model)
    if (admit && active.length >= this.concurrencyFor(kind, model)) {
      throw new GatewayError(429, 'Too many active requests', 'rate_limited')
    }
    const request: GatewayRequestSnapshot = { id: randomUUID(), kind, model, status: 'running', startedAt: Date.now() }
    this.requests.unshift(request)
    while (this.requests.length > 64) { const index = this.requests.map(item => item.status !== 'running').lastIndexOf(true); if (index < 0) break; this.requests.splice(index, 1) }
    this.changed(); return request
  }
  private finish(request: GatewayRequestSnapshot, error?: unknown, cancelled = false): void {
    if (request.status !== 'running') return
    request.status = error ? cancelled ? 'cancelled' : 'failed' : 'completed'; request.durationMs = Date.now() - request.startedAt
    if (error && !cancelled) request.error = error instanceof GatewayError ? error.message : 'Inference failed'
    this.changed()
  }
  private json(response: ServerResponse, status: number, data: unknown): void { response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(data)) }
  private async body(request: IncomingMessage): Promise<Buffer> {
    if (Number(request.headers['content-length']) > MAX_BODY) throw new GatewayError(413, 'Request body is too large')
    const chunks: Buffer[] = []; let length = 0
    for await (const chunk of request) { length += chunk.length; if (length > MAX_BODY) throw new GatewayError(413, 'Request body is too large'); chunks.push(chunk) }
    return Buffer.concat(chunks)
  }
  private async http(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let entry: GatewayRequestSnapshot | undefined
    let release: (() => void) | undefined
    const controller = new AbortController(); this.controllers.add(controller)
    const abort = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', abort)
    try {
      const origin = request.headers.origin
      this.authorize(request)
      const path = new URL(request.url ?? '/', 'http://localhost').pathname
      if (!PUBLIC_HTTP_PATHS.has(path)) throw new GatewayError(404, 'Unknown endpoint')
      if (origin === 'http://localhost' || origin === 'http://127.0.0.1') {
        response.setHeader('Access-Control-Allow-Origin', origin)
        response.setHeader('Vary', 'Origin')
      }
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' }); response.end(); return
      }
      if (request.method === 'POST' && path === '/v2/realtime/sessions') {
        this.publicBinding('asr')
        for (const [ticket, expires] of this.tickets) if (expires < Date.now()) this.tickets.delete(ticket)
        if (this.tickets.size >= 64) throw new GatewayError(429, 'Too many unused realtime tickets')
        const ticket = randomBytes(24).toString('base64url'); const expires = Date.now() + 30_000
        this.tickets.set(ticket, expires)
        this.json(response, 200, { client_secret: { value: ticket, expires_at: Math.floor(expires / 1000) }, url: `/v2/realtime?ticket=${ticket}` }); return
      }
      if (request.method === 'GET' && path === '/v2/models') {
        const catalog = (await this.snapshotWithCatalog()).availableModels!
        const settings = this.options.getSettings()
        const models = await Promise.all(WORKER_KINDS.filter(kind => {
          if (settings.modelGateway.externalCapabilities?.[kind] === false
            || (!settings.modelGateway[kind] && !normalizeModelBinding(kind, settings.modelGateway.externalModels?.[kind]))) return false
          const binding = this.publicBinding(kind)
          return binding !== 'cloud:recognition' && (catalog[kind] ?? []).some(model => model.binding === binding)
        }).map(async kind => {
          const model = { id: `nola-${kind}`, object: 'model', created: 0, owned_by: 'nola', capabilities: [kind] }
          if (kind !== 'tts') return model
          const binding = this.publicBinding(kind)
          const service = this.services.tts
          let voices = service.model === binding ? service.voices : undefined
          if (!voices && service.state === 'ready' && service.model === binding && this.usesBackend(kind, binding)) {
            const inspected = await this.infer({ kind, model: binding, id: randomUUID() }, controller.signal, true).catch(() => undefined)
            if (inspected?.voices && this.services.tts === service) service.voices = inspected.voices
            voices = inspected?.voices
          }
          const voiceInventory = this.options.tts ? await this.options.tts.inventory(binding) : (voices ?? []).map(id => ({ id, name: id }))
          return { ...model, voice_inventory: voiceInventory, voices: voiceInventory.map(voice => voice.id) }
        }))
        this.json(response, 200, { object: 'list', data: models }); return
      }
      if (request.method !== 'POST' || !['/v2/chat/completions', '/v2/audio/speech', '/v2/audio/transcriptions'].includes(path)) throw new GatewayError(404, 'Unknown endpoint')
      if (this.state !== 'running') throw new GatewayError(503, 'Gateway is loading')
      const bytes = await this.body(request)
      let data: Record<string, unknown>
      if (path === '/v2/audio/transcriptions') data = await parseMultipart(request.headers['content-type'] ?? '', bytes)
      else {
        if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) throw new GatewayError(415, 'Expected application/json')
        try { data = object(JSON.parse(bytes.toString('utf8'))) } catch { throw new GatewayError(400, 'Invalid JSON') }
      }
      const kind: WorkerKind = path === '/v2/chat/completions' ? 'mt' : path === '/v2/audio/speech' ? 'tts' : 'asr'
      const requested = normalizeModelBinding(kind, data.model)
      const publicBinding = this.publicBinding(kind)
      if (requested && requested !== publicBinding) throw new GatewayError(404, 'The public API only serves its configured model alias', 'model_not_found')
      let payload: GatewayWorkerResult
      if (kind === 'mt') payload = translationRequest(data, this.options.getSettings().modelGateway.targetLanguage)
      else if (kind === 'tts') {
        if (data.response_format && !['mp3', 'wav', 'pcm'].includes(String(data.response_format))) throw new GatewayError(400, 'Supported speech formats are mp3, wav and pcm')
        if (!this.options.tts && data.speed !== undefined && data.speed !== 1) throw new GatewayError(400, 'Only speech speed 1 is supported')
        payload = { op: 'infer', text: text(data.input, 'input'), voice: data.voice === undefined ? this.options.tts ? undefined : this.options.getSettings().synthesis.voice : text(data.voice, 'voice', 256), response_format: data.response_format ?? 'mp3' }
      } else {
        if (!['json', 'text', undefined].includes(data.response_format as string | undefined)) throw new GatewayError(400, 'Supported transcription formats are json and text')
        payload = { op: 'infer', audio: data.audio, source: data.language === undefined ? 'auto' : text(data.language, 'language', 32) }
      }
      const settings = this.options.getSettings()
      let result: GatewayWorkerResult | DirectModelResult | undefined
      entry = this.begin(kind, publicBinding, !this.usesBackend(kind, publicBinding))
      if (kind === 'tts' && this.options.tts) {
        const direct = directModelRequestSchema.parse({ kind, id: randomUUID(), model: publicBinding,
          text: payload.text, target: data.language ?? settings.modelGateway.targetLanguage,
          voice: payload.voice, voiceRef: data.voice_ref,
          controls: { ...data.controls as object, ...(data.speed === undefined ? {} : { speed: data.speed }) },
          output: { format: payload.response_format },
        })
        result = await this.infer(direct, controller.signal)
      } else if (this.options.inferBackend && this.usesBackend(kind, publicBinding)) {
        if (bindingIsLocal(publicBinding)) this.requireLocalBinding(kind, publicBinding, settings)
        else await this.plan(kind, publicBinding, [], settings, settings.modelGateway)
        const direct = directModelRequestSchema.safeParse({ ...payload, kind, model: publicBinding, id: randomUUID() })
        if (direct.success) {
          result = await this.options.inferBackend(direct.data, controller.signal, {
            batchAsr: kind === 'asr', mp3: kind === 'tts' && payload.response_format === 'mp3', concurrency: this.concurrencyFor(kind, publicBinding),
          })
        }
      }
      if (!result) {
        if (this.options.inferBackend) throw new GatewayError(503, 'The requested model is unavailable in the backend.', 'model_unavailable')
        if (kind === 'tts' && publicBinding === MIMO_TTS_BINDING) throw new GatewayError(503, 'MiMo TTS is unavailable.', 'model_unavailable')
        const slot = await this.ensureSlot(kind, publicBinding)
        slot.refs++; this.clearIdle(slot)
        release = () => this.unhold(slot)
        result = await slot.worker.request(payload, controller.signal)
      }
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
      if (kind === 'tts') {
        if (Array.isArray(result.voices) && this.services.tts.model === publicBinding) {
          this.services.tts.voices = result.voices.filter((voice): voice is string => typeof voice === 'string')
        }
        const format = data.response_format ?? 'mp3'; const prefix = format === 'mp3' ? 'data:audio/mpeg;base64,' : 'data:audio/wav;base64,'
        if (typeof result.audio !== 'string' || !result.audio.startsWith(prefix)) throw new Error('Invalid speech response')
        const bytes = Buffer.from(result.audio.slice(prefix.length), 'base64')
        const audio = format === 'pcm' ? wavPcm(bytes) : bytes
        response.writeHead(200, { 'Content-Type': format === 'pcm' ? 'application/octet-stream' : format === 'mp3' ? 'audio/mpeg' : 'audio/wav', 'Content-Length': audio.length, 'Cache-Control': 'no-store' }); response.end(audio)
      } else if (kind === 'asr') {
        if (data.response_format === 'text') { response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end(String(result.text ?? '')) }
        else this.json(response, 200, { text: result.text ?? '' })
      } else {
        const id = `chatcmpl-${entry.id}`; const created = Math.floor(Date.now() / 1000)
        const content = String(result.text ?? '')
        if (data.stream === true) {
          response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
          const send = (delta: unknown, finish: string | null) => response.write('data: ' + JSON.stringify({ id, object: 'chat.completion.chunk', created, model: `nola-${kind}`, choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n')
          send({ role: 'assistant', content }, null); send({}, 'stop'); response.end('data: [DONE]\n\n')
        } else this.json(response, 200, { id, object: 'chat.completion', created, model: `nola-${kind}`, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] })
      }
      this.finish(entry)
    } catch (cause) {
      const error = clientError(cause)
      if (entry) this.finish(entry, error, controller.signal.aborted)
      if (!response.headersSent && !response.destroyed) this.json(response, error instanceof GatewayError ? error.status : 500, { error: { message: error instanceof GatewayError ? error.message : 'Inference failed. Check the capability status in Nola.', type: error instanceof GatewayError ? error.code : 'server_error', code: error instanceof GatewayError ? error.code : 'inference_failed' } })
      else if (!response.writableEnded) response.end()
    } finally { release?.(); this.controllers.delete(controller); response.removeListener('close', abort) }
  }

  private realtime(client: WebSocket, request: IncomingMessage): void {
    const id = randomUUID(); let slot: WorkerSlot | undefined
    const controller = new AbortController()
    let backend: Awaited<ReturnType<typeof openBackendAsrStream>> | undefined
    let entry: GatewayRequestSnapshot | undefined; let unsubscribe: (() => void) | undefined
    let opened = false; let finished = false; let queuedBytes = 0; let queue = Promise.resolve()
    const send = (event: Record<string, unknown>) => { if (client.readyState === WebSocket.OPEN) { if (client.bufferedAmount > MAX_BODY) { client.terminate(); return }; client.send(JSON.stringify({ event_id: `event_${randomUUID()}`, ...event })) } }
    const error = (message: string, code = 'invalid_request') => send({ type: 'error', error: { type: code === 'invalid_request' ? 'invalid_request_error' : code, code, message } })
    const session: { id: string; object: string; model?: string; input_audio_format: string; sample_rate: number; input_audio_transcription: { language: string }; turn_detection: { type: string; silence_duration_ms: number } | null } = { id, object: 'realtime.session', model: new URL(request.url ?? '/', 'http://localhost').searchParams.get('model') ?? undefined, input_audio_format: 'pcm16', sample_rate: 16000, input_audio_transcription: { language: 'auto' }, turn_detection: { type: 'server_vad', silence_duration_ms: 800 } }
    this.clients.add(client); this.changed(); send({ type: 'session.created', session })
    const open = async () => {
      if (opened) return
      const binding = this.publicBinding('asr')
      const wanted = normalizeModelBinding('asr', session.model)
      if (wanted && wanted !== binding) throw new GatewayError(404, 'The public API only serves its configured model alias', 'model_not_found')
      entry = this.begin('asr', binding)
      const settings = this.options.getSettings()
      if (this.options.openBackendAsr && this.usesBackend('asr', binding)) {
        if (bindingIsLocal(binding)) this.requireLocalBinding('asr', binding, settings)
        else await this.plan('asr', binding, [], settings, settings.modelGateway)
        backend = await this.options.openBackendAsr(binding, controller.signal, send)
        void backend?.closed.then(failure => {
          if (controller.signal.aborted || finished) return
          finished = true
          const reason = clientError(failure) ?? new GatewayError(503, 'Realtime recognition disconnected', 'network_unavailable')
          if (entry) this.finish(entry, reason)
          if (reason instanceof GatewayError) error(reason.message, reason.code)
          else error('Realtime recognition disconnected', 'network_unavailable')
          client.close(1011, 'Recognition disconnected')
        })
      }
      if (!backend) {
        if (this.options.openBackendAsr) throw new GatewayError(503, 'The requested model is unavailable in the backend.', 'model_unavailable')
        slot = await this.ensureSlot('asr', binding)
        slot.refs++; this.clearIdle(slot)
        unsubscribe = slot.worker.subscribe(event => {
          if (event.fatal) { error('ASR worker is unavailable', 'engine_transport_unavailable'); client.close(1011, 'ASR worker failed'); return }
          if (event.session === id && event.event) send(object(event.event))
        })
      }
      controller.signal.throwIfAborted()
      await call('session.open', { language: session.input_audio_transcription.language, silenceMs: session.turn_detection?.silence_duration_ms ?? 800,
        manual: session.turn_detection === null, ...(backend ? { maxSegmentMs: settings.recognition.max_segment_ms ?? 10000 } : {}) })
      opened = true
    }
    const call = (op: string, fields: GatewayWorkerResult = {}) =>
      (backend ?? slot!.worker).request({ op, session: id, ...fields })
    client.on('message', (raw, binary) => {
      if (finished) { error('Session is finished'); return }
      const bytes = Array.isArray(raw) ? Buffer.concat(raw) : raw instanceof ArrayBuffer ? Buffer.from(raw) : raw
      queuedBytes += bytes.length
      if (queuedBytes > 4 * 1024 * 1024) { client.close(1009, 'Too much pending audio'); return }
      const length = bytes.length
      queue = queue.then(async () => {
        if (client.readyState !== WebSocket.OPEN) return
        if (binary) throw new GatewayError(400, 'Use base64 PCM16 in input_audio_buffer.append')
        let message: Record<string, unknown>
        try { message = object(JSON.parse(bytes.toString())) } catch { throw new GatewayError(400, 'Invalid JSON') }
        if (message.type === 'session.update') {
          if (opened) throw new GatewayError(400, 'Update the session before sending audio')
          const update = object(message.session)
          if (update.input_audio_format !== undefined && !['pcm16', 'pcm'].includes(String(update.input_audio_format))) throw new GatewayError(400, 'Only PCM16 audio is supported')
          if (update.sample_rate !== undefined && update.sample_rate !== 16000) throw new GatewayError(400, 'Audio sample rate must be 16000')
          if (update.model !== undefined) session.model = text(update.model, 'model', 512)
          const transcription = object(update.input_audio_transcription)
          if (transcription.language !== undefined) session.input_audio_transcription.language = text(transcription.language, 'language', 32)
          const vad = object(update.turn_detection)
          if (update.turn_detection !== undefined && update.turn_detection !== null && vad.type !== 'server_vad') throw new GatewayError(400, 'Use server_vad or null turn detection')
          if (update.turn_detection === null) session.turn_detection = null
          if (vad.silence_duration_ms !== undefined) {
            if (typeof vad.silence_duration_ms !== 'number' || vad.silence_duration_ms < 300 || vad.silence_duration_ms > 2000) throw new GatewayError(400, 'Invalid silence_duration_ms')
            session.turn_detection = { type: 'server_vad', silence_duration_ms: vad.silence_duration_ms }
          }
          await open(); send({ type: 'session.updated', session }); return
        }
        await open()
        if (message.type === 'input_audio_buffer.append') {
          const audio = text(message.audio, 'audio', 1024 * 1024)
          if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(audio) || Buffer.from(audio, 'base64').length % 2) throw new GatewayError(400, 'Invalid PCM16 audio')
          await call('session.append', { audio })
        } else if (message.type === 'input_audio_buffer.commit') {
          await call('session.commit'); send({ type: 'input_audio_buffer.committed' })
        } else if (message.type === 'session.finish') {
          await call('session.finish'); finished = true; this.finish(entry!); send({ type: 'session.finished', session }); client.close(1000, 'Finished')
        } else throw new GatewayError(400, 'Unknown realtime event')
      }).catch(reason => {
        if (finished || controller.signal.aborted) return
        const cause = clientError(reason)
        if (cause instanceof GatewayError) error(cause.message, cause.status === 400 && cause.code === 'invalid_request_error' ? 'invalid_request' : cause.code)
        else error('Realtime transcription failed', 'inference_failed')
        if (entry && !opened || !(cause instanceof GatewayError) || backend && (reason instanceof GatewayWorkerError || reason instanceof BackendModelError)) {
          finished = true; if (entry) this.finish(entry, cause); client.close(1011, 'Transcription failed')
        }
      }).finally(() => { queuedBytes -= length })
    })
    client.once('close', () => {
      controller.abort()
      backend?.close()
      this.clients.delete(client); unsubscribe?.()
      void queue.finally(async () => { if (slot) { await slot.worker.request({ op: 'session.close', session: id }).catch(() => undefined); this.unhold(slot) } })
      if (entry && !finished) this.finish(entry, new Error('Session closed'), true)
      this.changed()
    })
    client.on('error', () => client.terminate())
  }
}

export function translationRequest(data: Record<string, unknown>, defaultTarget: string): GatewayWorkerResult {
  if (!Array.isArray(data.messages) || !data.messages.length || data.messages.length > 64) throw new GatewayError(400, 'messages must be a nonempty array')
  if (data.tools !== undefined || data.tool_choice !== undefined) throw new GatewayError(400, 'Translation models do not provide tools')
  if (data.n !== undefined && data.n !== 1) throw new GatewayError(400, 'Only n=1 is supported')
  if (data.stream !== undefined && typeof data.stream !== 'boolean') throw new GatewayError(400, 'Invalid stream flag')
  const messages = data.messages.map(value => {
    const message = object(value)
    if (!['system', 'developer', 'user', 'assistant'].includes(String(message.role))) throw new GatewayError(400, 'Unsupported message role')
    return { role: String(message.role), content: text(message.content, 'message content') }
  })
  const last = [...messages].reverse().find(message => message.role === 'user')
  if (!last) throw new GatewayError(400, 'A user message is required')
  const options = object(data.translation_options)
  const instructions = messages.filter(message => ['system', 'developer'].includes(message.role)).map(message => message.content).join('\n')
  const promptTarget = /(?:translate[\s\S]{0,100}?\b(?:to|into)\s+)([\p{L}-]+)/iu.exec(instructions)?.[1]
    ?? /翻译(?:成|为)([\p{L}-]+)/u.exec(instructions)?.[1]
  let source = last.content
  const inline = /^\s*translate\s+(?:the\s+following\s+(?:text\s+)?)?(?:from\s+[\p{L}-]+\s+)?(?:to|into)\s+([\p{L}-]+)\s*:\s*([\s\S]+)$/iu.exec(source)
  if (inline) source = inline[2]
  return { op: 'infer', text: source, source: text(options.source_lang ?? options.source_language ?? options.source ?? 'auto', 'source language', 32),
    target: normalizeLanguage(text(options.target_lang ?? options.target_language ?? options.target ?? promptTarget ?? inline?.[1] ?? defaultTarget, 'target language', 32)) }
}
function normalizeLanguage(value: string): string {
  const names: Record<string, string> = { chinese: 'zh', english: 'en', japanese: 'ja', korean: 'ko', french: 'fr', german: 'de', spanish: 'es', russian: 'ru', portuguese: 'pt', italian: 'it', arabic: 'ar', 中文: 'zh', 简体中文: 'zh', 繁体中文: 'zh-TW', 英文: 'en', 英语: 'en', 日语: 'ja', 日文: 'ja', 韩语: 'ko' }
  return names[value.toLowerCase()] ?? value
}
async function parseMultipart(contentType: string, bytes: Buffer): Promise<Record<string, unknown>> {
  if (!contentType.toLowerCase().startsWith('multipart/form-data;') || !/boundary=/i.test(contentType)) throw new GatewayError(415, 'Expected multipart/form-data')
  let form: FormData
  try { form = await new Response(bytes as unknown as BodyInit, { headers: { 'Content-Type': contentType } }).formData() } catch { throw new GatewayError(400, 'Invalid multipart body') }
  const file = form.get('file')
  if (!file || typeof file === 'string' || file.size === 0) throw new GatewayError(400, 'Audio file is required')
  const data: Record<string, unknown> = { audio: Buffer.from(await file.arrayBuffer()).toString('base64') }
  for (const field of ['model', 'language', 'response_format']) { const value = form.get(field); if (value !== null) { if (typeof value !== 'string') throw new GatewayError(400, `Invalid ${field}`); data[field] = value } }
  return data
}
function wavPcm(wav: Buffer): Buffer {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Invalid WAV response')
  for (let offset = 12; offset + 8 <= wav.length;) {
    const size = wav.readUInt32LE(offset + 4)
    if (wav.toString('ascii', offset, offset + 4) === 'data' && offset + 8 + size <= wav.length) return wav.subarray(offset + 8, offset + 8 + size)
    offset += 8 + size + size % 2
  }
  throw new Error('WAV data chunk is missing')
}
