import { updateSettings } from '@/store/settingsStore'
import type { NolaBridge } from '@/bridge/contract'
import type { ResourceRecord } from '../../../shared/contracts'
import { CRISP_RUNTIME_VERSIONS, DEFAULT_ONNX_RUNTIME_ID, ONNX_RUNTIME_VERSIONS, type RuntimeSnapshot } from '../../../shared/compute'
import { configurationOf } from '../../../shared/model-capabilities'
import { downloadSourceFor } from '../../../shared/model-download-sources'
import { modelEngines } from '../../../shared/model-engines'
import type { GatewayCapability } from '../../../shared/model-gateway'
import { modelPolicyKey, type ModelPolicy } from '../../../shared/model-policy'
import type { OnboardingFeature } from './onboarding.store'
import { CLOUD_MODELS, setupModelItems, type SetupConfiguration } from './setup-plan'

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
}

export interface SetupInstallPlan {
  runtimes: RuntimeItem[]
  models: InstallItem[]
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
  const [runtimeSnapshot, { resources }, mainlandChina] = await Promise.all([
    bridge.runtimes.list(), bridge.engine.listResources(),
    bridge.app.isMainlandChina?.().catch(() => false) ?? false,
  ])
  return { runtimeSnapshot, resources, mainlandChina }
}

export function createInstallPlan(
  inventory: SetupInventory, configuration: SetupConfiguration, features: readonly OnboardingFeature[] = [],
): SetupInstallPlan {
  const required = new Set<Component>()
  const unavailable: string[] = []
  const models: InstallItem[] = []
  const addComponent = (id: string) => {
    const record = inventory.resources.find(resource => resource.resourceId === id && resource.kind === 'pythonComponent')
    if (record && (!record.installed || record.state !== 'idle')) {
      models.push({ id, name: record.name, bytes: record.downloadBytes })
    }
  }
  const selected = configuration.models
  if (features.some(feature => feature === 'screen' || feature === 'game' || feature === 'manga')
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
  return { runtimes, models, unavailable }
}

const RUNTIME_NAMES = { llama: 'llama.cpp', crisp: 'CrispASR', onnx: 'ONNX Runtime' }

function runtimeDownload(snapshot: RuntimeSnapshot, kind: Component): RuntimeItem | undefined {
  const name = RUNTIME_NAMES[kind]
  if (kind === 'llama') {
    const packages = snapshot.packages.filter(item => item.kind === 'llama')
    const cpu = packages.find(item => item.backend === 'cpu')
    const vulkan = packages.find(item => item.backend === 'vulkan')
    const hasGpu = snapshot.hardware.adapters.some(adapter => adapter.vendor !== 'other')
    const choice = hasGpu ? vulkan ?? cpu : cpu ?? vulkan
    if (!choice) return
    return { id: choice.id, kind, name: `${name} (${choice.backend === 'vulkan' ? 'Vulkan' : 'CPU'})`,
      bytes: choice.bytes + (choice.companions?.reduce((sum, part) => sum + part.bytes, 0) ?? 0) }
  }
  if (kind === 'crisp') {
    const choice = CRISP_RUNTIME_VERSIONS.find(item => item.backend === 'cpu')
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

export async function applySetupModels(configuration: SetupConfiguration) {
  const policy: ModelPolicy = { enabled: {}, defaults: {}, selections: {} }
  const modelGateway: Partial<Record<GatewayCapability, true>> = {}
  for (const slot of ['asr', 'mt', 'tts', 'llm', 'ocr'] as const) {
    const bindings = configuration.models[slot].map(id => (CLOUD_MODELS.has(id) ? 'cloud:' : 'resource:') + id)
    if (bindings.length) {
      policy.defaults[slot] = bindings[0]
      modelGateway[slot] = true
    }
    for (const binding of bindings) policy.enabled[modelPolicyKey(slot, binding)] = true
  }
  if (Object.keys(policy.defaults).length) await updateSettings({ modelPolicy: policy, modelGateway })
}
