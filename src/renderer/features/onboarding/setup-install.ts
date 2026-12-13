import { updateSettings } from '@/store/settingsStore'
import type { NolaBridge } from '@/bridge/contract'
import type { ResourceRecord } from '../../../shared/contracts'
import { CRISP_RUNTIME_VERSIONS, DEFAULT_ONNX_RUNTIME_ID, ONNX_RUNTIME_VERSIONS, type ComputeSnapshot, type RuntimeSnapshot } from '../../../shared/compute'
import { configurationOf } from '../../../shared/model-capabilities'
import { downloadSourceFor } from '../../../shared/model-download-sources'
import { modelEngines } from '../../../shared/model-engines'
import { modelPolicyKey, modelPolicyOf } from '../../../shared/model-policy'
import type { AppSettingsPatch } from '../../../shared/settings'
import { astrBotSpeechBinding, astrBotSpeechPreset } from '../../../shared/astrbot-speech-presets'
import { ttsCatalogCapabilities } from '../../../shared/tts/catalog'
import { ttsLanguageCompatibility } from '../../../shared/tts/compatibility'
import type { TtsVoiceRef } from '../../../shared/tts/voice-ref'
import { emptyWorkspace, enqueueModelWorkspaceSave } from '../models/preview/model-workspace-settings'
import type { OnboardingFeature } from './onboarding.store'
import { CLOUD_MODELS, EDGE_TTS, MODEL_OPTIONS, QWEN_TTS, QWEN_TTS_VOICES, setupModelItems, speechLanguage, type SetupConfiguration } from './setup-plan'

interface InstallItem {
  id: string
  name: string
  bytes?: number
}

type Component = 'llama' | 'crisp' | 'onnx'
type RuntimeItem = InstallItem & { kind: Component }

export interface SetupInventory {
  runtimeSnapshot: RuntimeSnapshot
  resources: readonly ResourceRecord[]
  mainlandChina: boolean
  computeSnapshot?: ComputeSnapshot
}

export interface SetupInstallPlan {
  runtimes: RuntimeItem[]
  models: InstallItem[]
  online: InstallItem[]
  unavailable: string[]
}

export interface SetupProgress {
  name: string
  fraction?: number
}

function runtimeReady(snapshot: RuntimeSnapshot, kind: Component): boolean {
  return snapshot.local[kind]?.status === 'ready'
}

export async function scanSetup(bridge: NolaBridge): Promise<SetupInventory> {
  const [runtimeSnapshot, { resources }, mainlandChina, computeSnapshot] = await Promise.all([
    bridge.runtimes.list(), bridge.engine.listResources(),
    bridge.app.isMainlandChina?.().catch(() => false) ?? false,
    bridge.engine.listComputeDevices().catch(() => undefined),
  ])
  return { runtimeSnapshot, resources, mainlandChina, computeSnapshot }
}

export function createInstallPlan(
  inventory: SetupInventory, configuration: SetupConfiguration, features: readonly OnboardingFeature[] = [],
): SetupInstallPlan {
  const required = new Set<Component>()
  const unavailable: string[] = []
  const models: InstallItem[] = []
  const online: InstallItem[] = []
  const addComponent = (id: string) => {
    const record = inventory.resources.find(resource => resource.resourceId === id && resource.kind === 'pythonComponent')
    if (record && (!record.installed || record.state !== 'idle')) {
      models.push({ id, name: record.name, bytes: record.downloadBytes })
    }
  }
  const selected = configuration.models
  for (const slot of ['mt', 'tts'] as const) for (const id of selected[slot]) {
    if (CLOUD_MODELS.has(id)) online.push({ id, name: MODEL_OPTIONS[slot][id] })
  }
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
  }
  // The local audio pipeline uses Silero VAD even when ASR uses a different runtime.
  if (configuration.models.asr.length) required.add('onnx')

  const snapshot = inventory.runtimeSnapshot
  const runtimes: RuntimeItem[] = []
  for (const kind of required) {
    if (runtimeReady(snapshot, kind)) continue
    const runtime = runtimeDownload(snapshot, kind)
    if (runtime) runtimes.push(runtime)
    else unavailable.push(RUNTIME_NAMES[kind])
  }
  return { runtimes, models, online, unavailable }
}

const RUNTIME_NAMES = { llama: 'llama.cpp', crisp: 'CrispASR', onnx: 'ONNX Runtime' }

function runtimeDownload(snapshot: RuntimeSnapshot, kind: Component): RuntimeItem | undefined {
  const name = RUNTIME_NAMES[kind]
  if (kind === 'llama') {
    const packages = snapshot.packages.filter(item => item.kind === 'llama')
    const cpu = packages.find(item => item.backend === 'cpu')
    const vulkan = packages.find(item => item.backend === 'vulkan')
    const hasGpu = snapshot.hardware.adapters.some(adapter => adapter.vendor !== 'other')
    const choice = packages.find(item => item.backend === 'metal') ?? (hasGpu ? vulkan ?? cpu : cpu ?? vulkan)
    if (!choice) return
    return { id: choice.id, kind, name: `${name} (${choice.backend === 'metal' ? 'Metal' : choice.backend === 'vulkan' ? 'Vulkan' : 'CPU'})`,
      bytes: choice.bytes + (choice.companions?.reduce((sum, part) => sum + part.bytes, 0) ?? 0) }
  }
  if (kind === 'crisp') {
    const choice = CRISP_RUNTIME_VERSIONS.find(item => item.backend === 'cpu') ?? CRISP_RUNTIME_VERSIONS[0]
    if (choice) return { id: choice.id, kind, name, bytes: choice.files.reduce((sum, file) => sum + file.bytes, 0) }
    return
  }
  const choice = ONNX_RUNTIME_VERSIONS.find(item => item.backend === 'cpu' && !item.legacy)
    ?? ONNX_RUNTIME_VERSIONS.find(item => item.id === DEFAULT_ONNX_RUNTIME_ID)
  if (choice) return { id: choice.id, kind, name, bytes: choice.bytes }
}

export async function installSetupRuntimes(
  bridge: NolaBridge, plan: SetupInstallPlan, report: (progress: SetupProgress) => void, signal: AbortSignal,
) {
  for (const item of plan.runtimes) {
    signal.throwIfAborted()
    const snapshot = await bridge.runtimes.list()
    if (runtimeReady(snapshot, item.kind)) continue
    signal.throwIfAborted()
    report({ name: item.name })
    let installing = true
    const poll = window.setInterval(() => {
      void bridge.runtimes.list().then(({ operation }) => {
        if (installing && !signal.aborted && operation?.id === item.id && operation.totalBytes > 0) {
          report({ name: item.name, fraction: Math.min(1, operation.bytes / operation.totalBytes) })
        }
      }).catch(() => undefined)
    }, 1000)
    try {
      await bridge.runtimes.install(item.id)
    } finally {
      installing = false
      window.clearInterval(poll)
    }
    if (!runtimeReady(await bridge.runtimes.list(), item.kind)) throw new Error(item.name)
  }
}

export async function installSetupModels(
  bridge: NolaBridge, plan: SetupInstallPlan, mainlandChina: boolean, report: (progress: SetupProgress) => void, signal: AbortSignal,
) {
  for (const item of plan.models) {
    const read = async () => (await bridge.engine.listResources()).resources.find(record => record.resourceId === item.id)
    signal.throwIfAborted()
    let record = await read()
    if (record?.installed && record.state === 'idle') continue
    signal.throwIfAborted()
    report({ name: item.name })
    if (record?.state !== 'running') {
      const source = record?.kind === 'pythonComponent' ? undefined
        : downloadSourceFor(item.id, mainlandChina ? 'hf-mirror' : 'huggingface')
      record = await bridge.engine.manageResource(item.id, record?.state === 'paused' ? 'resume' : 'install',
        source)
    }
    while (record?.state === 'running') {
      signal.throwIfAborted()
      report({ name: item.name, fraction: record.progress })
      await new Promise(resolve => window.setTimeout(resolve, 1000))
      signal.throwIfAborted()
      record = await read()
    }
    if (!record?.installed || record.state !== 'idle') throw new Error(record?.errorCode || item.name)
  }
}

function setupBinding(id: string) {
  return `${CLOUD_MODELS.has(id) ? 'cloud:' : 'resource:'}${id}`
}

export async function applySetupModels(bridge: NolaBridge, configuration: SetupConfiguration, signal: AbortSignal) {
  const qwenBinding = setupBinding(QWEN_TTS)
  const caps = configuration.models.tts.includes(QWEN_TTS)
    ? await bridge.voices?.capabilities(qwenBinding, true, undefined, true)
    : undefined
  if (configuration.models.tts.includes(QWEN_TTS) && !caps?.presetVoices.length) throw new Error(MODEL_OPTIONS.tts[QWEN_TTS])
  const preferredVoices = QWEN_TTS_VOICES[speechLanguage(configuration.targetLanguage)] ?? []
  const qwenVoice = preferredVoices.map(id => caps?.presetVoices.find(voice => voice.id.toLowerCase() === id)).find(Boolean)
    ?? caps?.presetVoices.find(voice => ttsLanguageCompatibility(caps, configuration.targetLanguage, voice) === 'compatible')
  const qwenVoiceRef: TtsVoiceRef | undefined = qwenVoice ? { kind: 'preset', modelBinding: qwenBinding, voiceId: qwenVoice.id } : undefined
  await enqueueModelWorkspaceSave(async () => {
    signal.throwIfAborted()
    const settings = await bridge.settings.get()
    signal.throwIfAborted()
    const policy = modelPolicyOf(settings)
    const modelGateway: NonNullable<AppSettingsPatch['modelGateway']> = {}
    const workspace = { ...(settings.modelWorkspace ?? emptyWorkspace) }
    const patch: AppSettingsPatch = { modelPolicy: policy, modelGateway, modelWorkspace: workspace }
    if (configuration.defaults.mt) {
      patch.translation = { targetLanguage: configuration.targetLanguage }
      modelGateway.targetLanguage = configuration.targetLanguage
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
    const bindingOf = (id: string) => id === EDGE_TTS ? edgeBinding : setupBinding(id)
    let edgeVoiceRef: TtsVoiceRef | undefined
    if (edge && configuration.models.tts.includes(EDGE_TTS)) {
      const capability = ttsCatalogCapabilities(edge.id, edge.model, edgeBinding)
      const voice = capability.presetVoices.find(item => ttsLanguageCompatibility(capability, configuration.targetLanguage, item) === 'compatible')
      if (voice) edgeVoiceRef = { kind: 'preset', modelBinding: edgeBinding, voiceId: voice.id }
      if (!edgeModel?.enabled) {
        const model = { ...edgeModel, id: edgeModel?.id ?? edge.model, name: edgeModel?.name ?? edge.name, enabled: true,
          tts: { ...edgeModel?.tts, defaultVoiceRef: edgeVoiceRef ?? edgeModel?.tts?.defaultVoiceRef } }
        const activated = edgeConnection ? { ...edgeConnection, models: [model] } : {
          id: 'TTS-edge-tts', service: 'edge-tts' as const, capability: 'TTS' as const, name: edge.name,
          endpoint: edge.endpoint, protocol: 'chat-completions', workspace: '', region: '', models: [model],
        }
        workspace.connections = [...workspace.connections.filter(item => item.id !== activated.id), activated]
      }
    }
    for (const slot of ['asr', 'mt', 'tts', 'llm', 'ocr'] as const) {
      const id = configuration.defaults[slot]
      if (id) {
        const binding = bindingOf(id)
        policy.defaults[slot] = binding
        policy.selections[slot] = binding
        modelGateway[slot] = true
        modelGateway[`${slot}Model`] = binding
        if (slot === 'tts') patch.synthesis = { modelId: binding, voice: '', voiceRef: (id === QWEN_TTS ? qwenVoiceRef : edgeVoiceRef) ?? { kind: 'engine-default' } }
      }
      for (const model of configuration.models[slot]) policy.enabled[modelPolicyKey(slot, bindingOf(model))] = true
    }
    signal.throwIfAborted()
    await updateSettings(patch)
  })
}
