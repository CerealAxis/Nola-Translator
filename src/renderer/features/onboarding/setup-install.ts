import { actions, updateSettings } from '@/store'
import type { NolaBridge } from '@/bridge/contract'
import type { ResourceRecord } from '../../../shared/contracts'
import { runtimeTarget, type ComputeSnapshot, type RuntimeSnapshot } from '../../../shared/compute'
import { configurationOf } from '../../../shared/model-capabilities'
import { modelEngines } from '../../../shared/model-engines'
import { downloadSourceFor } from '../../../shared/model-download-sources'
import { normalizeModelBinding, type GatewayCapability } from '../../../shared/model-gateway'
import { modelPolicyKey, modelPolicyOf } from '../../../shared/model-policy'
import { DEFAULT_SETTINGS, type AppSettingsPatch, type CredentialProvider } from '../../../shared/settings'
import { applySettingsPatch } from '../../../shared/settings-normalization'
import { settingsPatchSchema } from '../../../shared/settings-schema'
import { DEFAULT_MEETING_MODE, gameSettingsKey } from '../../../shared/meeting-mode'
import { meetingCable } from '../../../shared/virtual-audio'
import { customModelPatch, customModelsOf } from '../../../shared/custom-models'
import { astrBotSpeechBinding, astrBotSpeechPreset } from '../../../shared/astrbot-speech-presets'
import { ttsCatalogCapabilities } from '../../../shared/tts/catalog'
import { ttsLanguageCompatibility } from '../../../shared/tts/compatibility'
import type { TtsVoiceRef } from '../../../shared/tts/voice-ref'
import { createWorkspaceConnection, emptyWorkspace, enqueueModelWorkspaceSave, workspaceConnectionPatch } from '../models/preview/model-workspace-settings'
import type { OnboardingFeature, OnboardingPreferences } from './onboarding.store'
import { EDGE_TTS, isOnline, MODEL_OPTIONS, QWEN_TTS, QWEN_TTS_VOICES, setupModelItems, setupProvider,
  setupRuntimes, speechLanguage, type ServiceDrafts, type SetupConfiguration } from './setup-plan'

interface SetupItem {
  id: string
  name: string
  bytes?: number
}
type Component = 'llama' | 'crisp' | 'onnx'
type RuntimeItem = SetupItem & { kind: Component }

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
}

export interface SetupEstimate {
  runtimes: RuntimeItem[]
  models: SetupItem[]
  ready: SetupItem[]
  online: SetupItem[]
  unavailable: string[]
}

export async function scanSetup(bridge: NolaBridge): Promise<SetupInventory> {
  const [runtimeSnapshot, { resources }, mainlandChina, computeSnapshot, devices] = await Promise.all([
    bridge.runtimes.list(), bridge.engine.listResources(),
    bridge.app.isMainlandChina?.().catch(() => false) ?? false,
    bridge.engine.listComputeDevices().catch(() => undefined),
    bridge.engine.listDevices().catch(() => []),
  ])
  return { runtimeSnapshot, resources, mainlandChina, computeSnapshot,
    cableReady: !!meetingCable(devices), canInstallCable: !!bridge.app.installVirtualCable, choices: setupRuntimes(runtimeSnapshot, computeSnapshot) }
}

export function estimateSetup(
  inventory: SetupInventory, configuration: SetupConfiguration, features: readonly OnboardingFeature[] = [],
): SetupEstimate {
  const required = new Set<Component>()
  const unavailable: string[] = []
  const models: SetupItem[] = []
  const ready: SetupItem[] = []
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
    || selected.ocr.length || selected.textDetection.length || selected.comicDetection.length || selected.fontRecognition.length) {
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
  if (features.includes('bidirectional') || features.includes('game')) {
    if (inventory.cableReady) ready.push(virtualCable)
    else if (inventory.canInstallCable) models.push(virtualCable)
  }
  // The local audio pipeline uses Silero VAD even when ASR uses a different runtime.
  if (configuration.models.asr.some(id => !isOnline(id))) required.add('onnx')
  const snapshot = inventory.runtimeSnapshot
  const runtimes: RuntimeItem[] = []
  for (const kind of required) {
    const choice = inventory.choices[kind]
    const current = snapshot.local[kind]
    const backend = choice?.backend.replace(/^cuda\d+$/, 'cuda')
    if (current?.status === 'ready' && (!choice || backend === 'cpu'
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
  fraction?: number
  canPause?: boolean
}

export async function installSetup(
  bridge: NolaBridge, estimate: SetupEstimate, mainlandChina: boolean,
  report: (progress: SetupProgress) => void, signal: AbortSignal,
) {
  for (const { id, kind, name } of estimate.runtimes) {
    signal.throwIfAborted()
    const current = (await bridge.runtimes.list()).local[kind]
    if (current?.status === 'ready' && current.id === id) continue
    signal.throwIfAborted()
    report({ id })
    let installing = true
    const poll = window.setInterval(() => {
      void bridge.runtimes.list().then(({ operation }) => {
        if (!installing || signal.aborted || operation?.id !== id) return
        report({ id, canPause: operation.phase === 'download',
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
  }
  for (const { id, name } of estimate.models) {
    signal.throwIfAborted()
    report({ id })
    if (id === virtualCable.id) {
      if (meetingCable(await actions.models.probeAudioDevices())) continue
      signal.throwIfAborted()
      if (!bridge.app.installVirtualCable || await bridge.app.installVirtualCable() === 'cancelled') throw new Error(name)
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted()
        if (meetingCable(await actions.models.probeAudioDevices())) break
        if (attempt >= 4) throw new Error(name)
        await new Promise(resolve => window.setTimeout(resolve, 1000))
      }
      continue
    }
    const read = async () => (await bridge.engine.listResources()).resources.find(resource => resource.resourceId === id)
    let record = await read()
    signal.throwIfAborted()
    if (record?.installed && record.state === 'idle') continue
    if (!record || record.state === 'cancelling') throw new Error(name)
    const owned = record.state !== 'running'
    const vision = ['ocrModel', 'detectModel', 'inpaintModel'].includes(record.kind)
    if (owned) {
      const source = record.kind === 'pythonComponent' ? undefined
        : downloadSourceFor(id, mainlandChina ? 'hf-mirror' : 'huggingface')
      record = await bridge.engine.manageResource(id, record.state === 'paused' ? 'resume' : 'install', source)
    }
    while (record?.state === 'running') {
      if (signal.aborted) {
        if (owned) await bridge.engine.manageResource(id, vision ? 'cancel' : 'pause')
        signal.throwIfAborted()
      }
      const value = record.progress
      report({ id, canPause: owned, fraction: value && value > 1 ? value / 100 : value })
      await new Promise(resolve => window.setTimeout(resolve, 750))
      record = await read()
    }
    signal.throwIfAborted()
    if (!record?.installed || record.state !== 'idle') throw new Error(record?.errorCode || name)
  }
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
      const draft = drafts[id]
      const connection = createWorkspaceConnection(provider.service, provider.capability)
      const model = (draft.model ?? provider.model).trim()
      const name = provider.capability === 'LLM' ? model : provider.name
      const previous = settings.modelWorkspace?.connections.find(entry => entry.id === connection.id)
      const otherModels = previous?.models.filter(entry => entry.profileId) ?? []
      connection.workspace = draft.workspace?.trim() ?? ''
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
      bindings.set(id, provider.capability === 'LLM' ? `custom:${prepared.models[0].profileId}` : `cloud:${provider.service}`)
    }
    const policy = modelPolicyOf(settings)
    const modelGateway: NonNullable<AppSettingsPatch['modelGateway']> = {}
    const workspace = { ...(settings.modelWorkspace ?? emptyWorkspace) }
    patch.modelPolicy = policy
    patch.modelGateway = modelGateway
    patch.modelWorkspace = workspace
    if (configuration.defaults.mt) {
      patch.translation = { ...patch.translation, targetLanguage }
      modelGateway.targetLanguage = targetLanguage
      patch.realtime = { extraTargets, speechTargetLanguage: targetLanguage }
    }
    if (configuration.defaults.asr) {
      patch.recognition = { ...patch.recognition, sourceLanguage: preferences.selectedLanguages.length === 1 && source ? speechLanguage(source) : 'auto' }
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
          if (binding === 'cloud:aliyun' || binding === 'cloud:minimax') {
            patch.recognition = { ...patch.recognition, provider: binding === 'cloud:aliyun' ? 'aliyun' : 'minimax' }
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
        if (slot === 'tts') patch.synthesis = { modelId: binding, voice: '', voiceRef: (id === QWEN_TTS ? qwenVoiceRef : edgeVoiceRef) ?? { kind: 'engine-default' } }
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
