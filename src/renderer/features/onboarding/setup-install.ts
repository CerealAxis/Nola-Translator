import { actions, updateSettings } from '@/store'
import type { NolaBridge } from '@/bridge/contract'
import type { ResourceRecord } from '../../../shared/contracts'
import { runtimeTarget, type ComputeSnapshot, type RuntimeSnapshot } from '../../../shared/compute'
import { configurationOf } from '../../../shared/model-capabilities'
import { modelEngines } from '../../../shared/model-engines'
import { normalizeModelBinding, type GatewayCapability } from '../../../shared/model-gateway'
import { modelPolicyKey, modelPolicyOf } from '../../../shared/model-policy'
import { workspaceOcrBinding } from '../../../shared/model-workspace'
import { DEFAULT_SETTINGS, MIMO_TTS_BINDING, type AppSettingsPatch, type CredentialProvider } from '../../../shared/settings'
import { applySettingsPatch } from '../../../shared/settings-normalization'
import { settingsPatchSchema } from '../../../shared/settings-schema'
import { DEFAULT_ASSISTANT } from '../../../shared/voice-assistant'
import { DEFAULT_MEETING_MODE, gameSettingsKey } from '../../../shared/meeting-mode'
import { meetingCable } from '../../../shared/virtual-audio'
import { customModelPatch, customModelsOf } from '../../../shared/custom-models'
import { astrBotSpeechBinding, astrBotSpeechPreset } from '../../../shared/astrbot-speech-presets'
import { ttsCatalogCapabilities } from '../../../shared/tts/catalog'
import { ttsLanguageCompatibility } from '../../../shared/tts/compatibility'
import type { TtsVoiceRef } from '../../../shared/tts/voice-ref'
import { createWorkspaceConnection, emptyWorkspace, enqueueModelWorkspaceSave, workspaceConnectionPatch } from '../models/preview/model-workspace-settings'
import { featureNeeds, type OnboardingFeature, type OnboardingPreferences } from './onboarding.store'
import { EDGE_TTS, isOnline, MODEL_OPTIONS, QWEN_TTS, QWEN_TTS_VOICES, setupModelItems, setupProvider,
  setupRuntimes, speechLanguage, type ServiceDrafts, type SetupConfiguration } from './setup-plan'

interface SetupItem {
  id: string
  name: string
  bytes?: number
}
type Component = 'llama' | 'crisp' | 'onnx'
type RuntimeItem = SetupItem & { kind: Component }
export const GAME_COMPONENT = 'game-component'

// VB-CABLE Driver Pack 46 and BlackHole 2ch 0.7.1. Linux uses existing PulseAudio modules.
const virtualCable: SetupItem = runtimeTarget.startsWith('darwin')
  ? { id: 'cable', name: 'BlackHole 2ch', bytes: 103_021 }
  : runtimeTarget.startsWith('linux')
    ? { id: 'cable', name: 'Nola Virtual Microphone', bytes: 0 }
    : { id: 'cable', name: 'VB-CABLE', bytes: 1_324_680 }

export interface SetupInventory {
  runtimeSnapshot: RuntimeSnapshot
  choices: ReturnType<typeof setupRuntimes>
  resources: readonly ResourceRecord[]
  mainlandChina: boolean
  computeSnapshot?: ComputeSnapshot
  cableReady: boolean
  canInstallCable: boolean
  gameComponent?: { ready: boolean; bytes?: number }
}

export interface SetupEstimate {
  runtimes: RuntimeItem[]
  models: SetupItem[]
  ready: SetupItem[]
  online: SetupItem[]
  unavailable: string[]
}

export async function scanSetup(bridge: NolaBridge): Promise<SetupInventory> {
  const [runtimeSnapshot, { resources }, mainlandChina, computeSnapshot, devices, gameComponent] = await Promise.all([
    bridge.runtimes.list(), bridge.engine.listResources(),
    bridge.app.isMainlandChina?.().catch(() => false) ?? false,
    bridge.engine.listComputeDevices().catch(() => undefined),
    bridge.engine.listDevices().catch(() => []),
    bridge.gameTranslation?.componentStatus?.().catch(() => ({ ready: false })),
  ])
  return { runtimeSnapshot, resources, mainlandChina, computeSnapshot, gameComponent,
    cableReady: !!meetingCable(devices), canInstallCable: !!bridge.app.installVirtualCable, choices: setupRuntimes(runtimeSnapshot, computeSnapshot) }
}

export function estimateSetup(
  inventory: SetupInventory, configuration: SetupConfiguration, features: readonly OnboardingFeature[], gameComponentName: string,
): SetupEstimate {
  const required = new Set<Component>()
  const unavailable: string[] = []
  const models: SetupItem[] = []
  const ready: SetupItem[] = []
  const bundled = inventory.runtimeSnapshot.bundled
  const addComponent = (id: string) => {
    const record = inventory.resources.find(resource => resource.resourceId === id && resource.kind === 'pythonComponent')
    if (record?.installed && record.state === 'idle') ready.push({ id, name: record.name })
    else if (record) {
      models.push({ id, name: record.name, bytes: record.downloadBytes })
    }
  }
  const selected = configuration.models
  const online = [...new Set(Object.values(selected).flat().filter(isOnline))].map(id => ({ id, name: configuration.onlineNames[id] }))
  if (features.includes('manga')
    || selected.ocr.some(id => !isOnline(id)) || selected.textDetection.length || selected.comicDetection.length || selected.fontRecognition.length) {
    addComponent('python-opencv')
  }
  for (const item of setupModelItems(configuration)) {
    const record = inventory.resources.find(resource => resource.resourceId === item.id)
    const kind = record && (modelEngines(record)[0] ?? configurationOf(record)?.engine)
    if (!record || (kind !== 'llama' && kind !== 'crisp' && kind !== 'onnx')) {
      unavailable.push(item.name)
      continue
    }
    required.add(kind)
    if (!record.installed || record.state !== 'idle') models.push({ ...item, bytes: record.downloadBytes })
    else ready.push(item)
  }
  if (inventory.gameComponent && (features.includes('game') || features.includes('game-offline'))) {
    const { ready: installed, bytes } = inventory.gameComponent
    const list = installed ? ready : models
    list.push({ id: GAME_COMPONENT, name: gameComponentName, bytes })
  }
  if (features.includes('bidirectional') || features.includes('game')) {
    if (inventory.cableReady) ready.push(virtualCable)
    else if (inventory.canInstallCable) models.push(bundled?.audio ? { ...virtualCable, bytes: 0 } : virtualCable)
  }
  // The local audio pipeline uses Silero VAD even when ASR uses a different runtime.
  if (configuration.models.asr.some(id => !isOnline(id))) required.add('onnx')
  const snapshot = inventory.runtimeSnapshot
  const runtimes: RuntimeItem[] = []
  for (const kind of required) {
    const choice = inventory.choices[kind]
    const current = snapshot.local[kind]
    const backend = choice?.backend.replace(/^cuda\d+$/, 'cuda')
    if (current?.status === 'ready' && (bundled || !choice || backend === 'cpu'
      || current.backend === backend && (backend !== 'cuda' || current.gpuAvailable))) {
      const name = current.backend === backend && choice && current.id === choice.id
        ? choice.name : `${RUNTIME_NAMES[kind]} · ${current.backend.toUpperCase()}`
      ready.push({ id: kind, name })
      continue
    }
    if (!choice) {
      unavailable.push(RUNTIME_NAMES[kind])
      continue
    }
    const bytes = 'files' in choice ? choice.files.reduce((sum, file) => sum + file.bytes, 0)
      : choice.bytes + ('companions' in choice ? choice.companions?.reduce((sum, part) => sum + part.bytes, 0) ?? 0 : 0)
    runtimes.push({ id: choice.id, kind, name: choice.name, bytes })
  }
  return { runtimes, models, ready, online, unavailable }
}

const RUNTIME_NAMES = { llama: 'llama.cpp', crisp: 'CrispASR', onnx: 'ONNX Runtime' }

export function downloadBytes(estimate: SetupEstimate) {
  return [...estimate.runtimes, ...estimate.models].reduce((total, item) => total + (item.bytes ?? 0), 0)
}

export interface SetupProgress {
  id: string
  state: 'running' | 'done' | 'failed'
  fraction?: number
  canPause?: boolean
}

export async function simulateSetup(
  estimate: SetupEstimate, report: (progress: SetupProgress) => void, signal: AbortSignal,
  previous: Readonly<Record<string, SetupProgress>>,
) {
  const ids = [...estimate.runtimes, ...estimate.models].map(item => item.id).concat('configure')
  for (const id of ids) {
    if (previous[id]?.state === 'done') continue
    const initialPercent = Math.round((previous[id]?.fraction ?? 0) * 100)
    for (let percent = initialPercent; percent < 100; percent += 10) {
      signal.throwIfAborted()
      report({ id, state: 'running', fraction: percent / 100, canPause: true })
      await new Promise(resolve => window.setTimeout(resolve, 100))
    }
    signal.throwIfAborted()
    report({ id, state: 'done' })
  }
}

export async function installSetup(
  bridge: NolaBridge, estimate: SetupEstimate,
  report: (progress: SetupProgress) => void, signal: AbortSignal,
) {
  const failures = new Map<string, unknown>()
  const run = async (id: string, task: () => Promise<void>) => {
    signal.throwIfAborted()
    report({ id, state: 'running' })
    for (let attempt = 0; ; attempt++) {
      try {
        await task()
        signal.throwIfAborted()
        report({ id, state: 'done' })
        return
      } catch (cause) {
        signal.throwIfAborted()
        if (attempt > 0 || cause instanceof DOMException && cause.name === 'AbortError') {
          failures.set(id, cause)
          report({ id, state: 'failed' })
          return
        }
        await new Promise(resolve => window.setTimeout(resolve, 1200))
        signal.throwIfAborted()
      }
    }
  }

  for (const { id, kind, name } of estimate.runtimes) await run(id, async () => {
    const current = (await bridge.runtimes.list()).local[kind]
    if (current?.status === 'ready' && current.id === id) return
    signal.throwIfAborted()
    let installing = true
    const poll = window.setInterval(() => {
      void bridge.runtimes.list().then(({ operation }) => {
        if (!installing || signal.aborted || operation?.id !== id) return
        report({ id, state: 'running', canPause: operation.phase === 'download',
          fraction: operation.totalBytes > 0 ? Math.min(1, operation.bytes / operation.totalBytes) : undefined })
      }).catch(() => undefined)
    }, 750)
    const cancel = () => {
      void bridge.runtimes.list().then(({ operation }) => {
        if (installing && operation?.id === id && operation.phase === 'download') return bridge.runtimes.cancel()
      }).catch(() => undefined)
    }
    signal.addEventListener('abort', cancel)
    try {
      await bridge.runtimes.install(id)
    } finally {
      installing = false
      window.clearInterval(poll)
      signal.removeEventListener('abort', cancel)
    }
    signal.throwIfAborted()
    const installed = (await bridge.runtimes.list()).local[kind]
    if (installed?.status !== 'ready' || installed.id !== id) throw new Error(name)
  })

  let listing: ReturnType<NolaBridge['engine']['listResources']> | undefined
  const readResources = () => listing ??= bridge.engine.listResources().finally(() => { listing = undefined })
  const install = ({ id, name }: SetupItem) => run(id, async () => {
    if (id === GAME_COMPONENT) {
      const game = bridge.gameTranslation
      if (!game) throw new Error('gameComponentDownloadFailed')
      const current = await game.componentStatus()
      signal.throwIfAborted()
      if (current.ready) return
      const unsubscribe = game.onComponentProgress(percent => {
        if (!signal.aborted && percent !== null && Number.isFinite(percent)) {
          report({ id, state: 'running', fraction: Math.max(0, Math.min(1, percent / 100)) })
        }
      })
      try {
        await game.installComponent()
      } finally {
        unsubscribe()
      }
      signal.throwIfAborted()
      const installed = await game.componentStatus()
      signal.throwIfAborted()
      if (!installed.ready) throw new Error('gameComponentInvalid')
      return
    }
    if (id === virtualCable.id) {
      if (meetingCable(await actions.models.probeAudioDevices())) return
      signal.throwIfAborted()
      if (!bridge.app.installVirtualCable) throw new Error(name)
      if (await bridge.app.installVirtualCable() === 'cancelled') throw new DOMException(name, 'AbortError')
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted()
        if (meetingCable(await actions.models.probeAudioDevices())) break
        if (attempt >= 4) throw new Error(name)
        await new Promise(resolve => window.setTimeout(resolve, 1000))
      }
      return
    }
    const read = async () => (await readResources()).resources.find(resource => resource.resourceId === id)
    let record = await read()
    signal.throwIfAborted()
    if (record?.installed && record.state === 'idle') return
    if (!record) throw new Error(name)
    if (record.state === 'cancelling') throw new DOMException(name, 'AbortError')
    const owned = record.state !== 'running'
    const vision = ['ocrModel', 'detectModel', 'inpaintModel'].includes(record.kind)
    if (owned) {
      record = await bridge.engine.manageResource(id, record.state === 'paused' ? 'resume' : 'install')
    }
    try {
      while (record?.state === 'running') {
        signal.throwIfAborted()
        const value = record.progress
        report({ id, state: 'running', canPause: owned && record.phase === 'download',
          fraction: value && value > 1 ? value / 100 : value })
        await new Promise(resolve => window.setTimeout(resolve, 750))
        record = await read()
      }
    } finally {
      if (signal.aborted && owned && record?.state === 'running') {
        await bridge.engine.manageResource(id, vision ? 'cancel' : 'pause').catch(() => undefined)
      }
    }
    signal.throwIfAborted()
    if (record?.installed && record.state === 'idle') return
    if (record?.state === 'paused' || record?.state === 'cancelling' || record?.state === 'idle'
      || !owned && record?.state !== 'failed') {
      throw new DOMException(name, 'AbortError')
    }
    throw new Error(record?.errorCode || name)
  })

  const component = estimate.models.find(item => item.id === 'python-opencv')
  if (component) await install(component)
  const systemItems = estimate.models.filter(({ id }) => id === GAME_COMPONENT || id === virtualCable.id)
  const queue = estimate.models.filter(item => item !== component && !systemItems.includes(item)).values()
  const worker = async () => {
    for (const item of queue) await install(item)
  }
  // Wait for both workers to finish cancelling before the user can resume.
  const workers = await Promise.allSettled([worker(), worker()])
  signal.throwIfAborted()
  for (const result of workers) {
    if (result.status === 'rejected') throw result.reason
  }
  if (component && failures.has(component.id)) {
    const installed = (await readResources()).resources.find(resource => resource.resourceId === component.id)
    if (installed?.installed && installed.state === 'idle') {
      failures.delete(component.id)
      report({ id: component.id, state: 'done' })
    }
  }
  for (const item of systemItems) await install(item)
  return failures
}

export async function applySetupModels(bridge: NolaBridge, configuration: SetupConfiguration,
  preferences: OnboardingPreferences, drafts: ServiceDrafts, signal: AbortSignal,
) {
  const [targetLanguage, ...extraTargets] = configuration.targetLanguages
  const source = preferences.selectedLanguages.find(code => code !== targetLanguage)
  const voiceLanguage = configuration.speechOutputLanguages[0] ?? targetLanguage
  const qwenBinding = `resource:${QWEN_TTS}`
  const caps = configuration.models.tts.includes(QWEN_TTS)
    ? await bridge.voices?.capabilities(qwenBinding, true, undefined, true)
    : undefined
  if (configuration.models.tts.includes(QWEN_TTS) && !caps?.presetVoices.length) throw new Error(MODEL_OPTIONS.tts[QWEN_TTS])
  const preferredVoices = QWEN_TTS_VOICES[speechLanguage(voiceLanguage)] ?? []
  const qwenVoice = preferredVoices.map(id => caps?.presetVoices.find(voice => voice.id.toLowerCase() === id)).find(Boolean)
    ?? caps?.presetVoices.find(voice => ttsLanguageCompatibility(caps, voiceLanguage, voice) === 'compatible')
  const qwenVoiceRef: TtsVoiceRef | undefined = qwenVoice ? { kind: 'preset', modelBinding: qwenBinding, voiceId: qwenVoice.id } : undefined
  await enqueueModelWorkspaceSave(async () => {
    signal.throwIfAborted()
    let settings = await bridge.settings.get()
    const bindings = new Map<string, string>()
    const keys = new Map<CredentialProvider, string>()
    const patch: AppSettingsPatch = { onboardingStatus: 'completed' }
    for (const id of new Set(Object.values(configuration.models).flat())) {
      const provider = setupProvider(id)
      if (!provider) continue
      const draft = drafts[id] ?? {}
      const connection = createWorkspaceConnection(provider.service, provider.capability)
      const model = (draft.model ?? provider.model).trim()
      const name = provider.capability === 'LLM' ? model : provider.name
      const previous = settings.modelWorkspace?.connections.find(entry => entry.id === connection.id)
      const otherModels = previous?.models.filter(entry => entry.profileId) ?? []
      connection.workspace = draft.workspace?.trim() ?? ''
      if (provider.capability === 'LLM') {
        connection.protocol = draft.protocol ?? connection.protocol
        connection.endpoint = draft.endpoint?.trim() ?? connection.endpoint
      }
      connection.models = [{ id: model, name, enabled: true,
        ...(provider.capability === 'LLM' ? { llm: { id: model, name, images: false,
          contextWindow: DEFAULT_SETTINGS.translation.cloudContextWindow,
          maxOutputTokens: DEFAULT_SETTINGS.translation.cloudMaxOutputTokens } } : {}) }, ...otherModels]
      const prepared = workspaceConnectionPatch(settings, connection)
      if (!prepared.slot || !draft.key?.trim() || !model) throw new Error(provider.name)
      keys.set(prepared.slot, draft.key.trim())
      settings = applySettingsPatch(settings, prepared.patch)
      if (prepared.patch.translation) patch.translation = { ...patch.translation, ...prepared.patch.translation }
      if (prepared.patch.recognition) patch.recognition = { ...patch.recognition, ...prepared.patch.recognition }
      bindings.set(id, provider.capability === 'LLM' ? `custom:${prepared.models[0].profileId}`
        : provider.capability === 'OCR' ? workspaceOcrBinding(connection)
          : provider.service === 'mimo' ? MIMO_TTS_BINDING : `cloud:${provider.service}`)
    }
    const policy = modelPolicyOf(settings)
    const modelGateway: NonNullable<AppSettingsPatch['modelGateway']> = {}
    const workspace = { ...(settings.modelWorkspace ?? emptyWorkspace) }
    patch.modelPolicy = policy
    patch.modelGateway = modelGateway
    patch.modelWorkspace = workspace
    const needs = featureNeeds(preferences)
    if (preferences.selectedFeatures.includes('recording')) {
      patch.recording = { transcribeOnly: needs.optionalTranslation && !!preferences.transcribeOnly }
    }
    if (configuration.defaults.mt) {
      patch.translation = { ...patch.translation, targetLanguage }
      modelGateway.targetLanguage = targetLanguage
      patch.realtime = { extraTargets, speechTargetLanguage: targetLanguage }
    }
    if (configuration.defaults.asr) {
      const language = preferences.selectedLanguages.length === 1 ? speechLanguage(preferences.selectedLanguages[0]) : 'auto'
      patch.recognition = { ...patch.recognition, sourceLanguage: language }
      if (!needs.mt && preferences.selectedFeatures.includes('voice-input')) {
        const voice = settings.voiceAssistant ?? DEFAULT_ASSISTANT
        patch.voiceAssistant = { ...voice, input: { ...voice.input, source: language } }
      }
      patch.realtime = { ...patch.realtime, defaultPipeline: 'cascade' }
    }
    if (preferences.selectedFeatures.includes('bidirectional') && source) {
      patch.meetingMode = { ...DEFAULT_MEETING_MODE, ...settings.meetingMode, localLanguage: targetLanguage,
        remoteLanguage: source, extraTargets: extraTargets.filter(code => code !== source),
        pipeline: 'cascade', offline: !Object.values(configuration.models).flat().some(isOnline) }
    }
    if (caps) {
      const saved = workspace.localTts?.[QWEN_TTS]
      const presets = new Map(caps.presetVoices.map(voice => [voice.id, voice]))
      for (const voice of saved?.capabilityOverride?.presetVoices ?? []) {
        const current = presets.get(voice.id)
        if (current) presets.set(voice.id, { ...current, ...voice })
      }
      workspace.localTts = { ...workspace.localTts, [QWEN_TTS]: {
        ...saved,
        defaultVoiceRef: qwenVoiceRef ?? saved?.defaultVoiceRef,
        presetVoiceIds: [...presets.keys()],
        capabilityOverride: { ...saved?.capabilityOverride, presetVoices: [...presets.values()] },
      } }
    }
    const edge = astrBotSpeechPreset(EDGE_TTS)
    const edgeConnection = workspace.connections.find(item => item.service === EDGE_TTS && item.capability === 'TTS')
    const edgeModel = edgeConnection?.models[0]
    const edgeBinding = astrBotSpeechBinding(EDGE_TTS, edgeModel?.profileId)
    const bindingOf = (slot: GatewayCapability, id: string) => {
      const value = bindings.get(id) ?? (id === EDGE_TTS ? edgeBinding
        : id.includes(':') ? id : `${isOnline(id) ? 'cloud' : 'resource'}:${id}`)
      const binding = normalizeModelBinding(slot, value)
      if (!binding) throw new Error(id)
      return binding
    }
    let edgeVoiceRef: TtsVoiceRef | undefined
    if (edge && configuration.models.tts.includes(EDGE_TTS)) {
      const capability = ttsCatalogCapabilities(edge.id, edge.model, edgeBinding)
      const voice = capability.presetVoices.find(item => ttsLanguageCompatibility(capability, voiceLanguage, item) === 'compatible')
      if (voice) edgeVoiceRef = { kind: 'preset', modelBinding: edgeBinding, voiceId: voice.id }
      if (!edgeModel?.enabled) {
        const model = { ...edgeModel, id: edgeModel?.id ?? edge.model, name: edgeModel?.name ?? edge.name, enabled: true,
          tts: { ...edgeModel?.tts, defaultVoiceRef: edgeVoiceRef ?? edgeModel?.tts?.defaultVoiceRef } }
        const activated = edgeConnection ? { ...edgeConnection, models: [model, ...edgeConnection.models.slice(1)] } : {
          id: 'TTS-edge-tts', service: 'edge-tts' as const, capability: 'TTS' as const, name: edge.name,
          endpoint: edge.endpoint, protocol: 'chat-completions', workspace: '', region: '', models: [model],
        }
        workspace.connections = [...workspace.connections.filter(item => item.id !== activated.id), activated]
      }
    }
    for (const slot of ['asr', 'mt', 'tts', 'llm', 'ocr'] as const) {
      const id = configuration.defaults[slot]
      if (id) {
        const binding = bindingOf(slot, id)
        policy.defaults[slot] = binding
        policy.selections[slot] = binding
        modelGateway[slot] = true
        modelGateway[`${slot}Model`] = binding
        if (slot === 'asr') {
          if (binding.startsWith('resource:')) patch.recognition = { ...patch.recognition, provider: 'local', modelId: id }
          const provider = binding.slice(6)
          if (binding.startsWith('cloud:') && (provider === 'aliyun' || provider === 'minimax' || provider === 'deepseek')) {
            patch.recognition = { ...patch.recognition, provider }
          }
        }
        if (slot === 'mt') {
          const provider = binding.slice(6)
          if (binding.startsWith('resource:')) patch.translation = { ...patch.translation, provider: 'local', localModelId: id }
          else if (binding.startsWith('mt-custom:')) {
            const profile = customModelsOf(settings.translation).find(item => item.id === binding.slice(10))
            if (!profile) throw new Error(id)
            patch.translation = { ...patch.translation, ...customModelPatch(settings.translation, profile), targetLanguage }
          } else if (provider === 'google' || provider === 'microsoft' || provider === 'index-translate' || provider === 'mymemory') {
            patch.translation = { ...patch.translation, provider }
          }
        }
        if (slot === 'tts') {
          const voiceRef = id === QWEN_TTS ? qwenVoiceRef : id === EDGE_TTS ? edgeVoiceRef : undefined
          patch.synthesis = { modelId: binding, voice: '', voiceRef: voiceRef ?? { kind: 'engine-default' } }
        }
      }
      for (const model of configuration.models[slot]) policy.enabled[modelPolicyKey(slot, bindingOf(slot, model))] = true
    }
    signal.throwIfAborted()
    settingsPatchSchema.parse(patch)
    for (const [slot, key] of keys) {
      signal.throwIfAborted()
      await actions.models.setTranslationCredential(slot, key)
    }
    signal.throwIfAborted()
    await updateSettings(patch)
    if (preferences.selectedFeatures.includes('game') && source && !localStorage.getItem(gameSettingsKey)) {
      localStorage.setItem(gameSettingsKey, JSON.stringify({
        ...DEFAULT_MEETING_MODE, captionScope: 'both', pipeline: 'cascade',
        localLanguage: targetLanguage, remoteLanguage: source,
      }))
    }
  })
}
