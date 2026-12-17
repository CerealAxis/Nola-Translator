import { supportsModelRuntime } from '../../shared/model-engines'
import { astrBotSpeechPreset } from '../../shared/astrbot-speech-presets'
import type { ModelConfiguration } from '../../shared/model-capabilities'
/**
 * Model domain: resource snapshot + audio devices + Hub search + credentials.
 *
 * Progress arrives every 200ms, and re-running `listResources()` each time
 * jitters scroll — so a `resourceChanged` record replaces one entry in place.
 */

import type { NolaBridge } from '@/bridge'
import type {
  AudioDevice,
  CredentialProvider,
  HubInspectResult,
  HubModelSummary,
  HubSearchResult,
  ResourceRecord,
  ResourceRecordWithRate,
} from '@/bridge'
import { createStore, createWriteQueue } from './createStore'
import { CREDENTIAL_PROVIDERS } from '../../shared/settings'
import { sourcePreset } from '../../shared/model-workspace'
import { customCredentialSlot, customModelsOf } from '../../shared/custom-models'

export type HubKind = 'all' | 'asr' | 'mt' | 'quant'

export interface HubSearchState {
  query: string
  kind: HubKind
  /** Repo metadata already filtered down to PyTorch/GGUF formats. */
  results: HubModelSummary[]
  /** Candidates fetched before that filter and before pagination. */
  candidates: number
  /** The hub answered 429 partway through the deep check. */
  rateLimited: boolean
  loading: boolean
  /** The search itself failed. Zero results with no error means "found 0", not a failure. */
  failed: boolean
}

export interface ModelsState {
  storagePath: string
  /**
   * `ResourceRecordWithRate` rather than a bare `ResourceRecord`: the bridge's
   * `listResources()` returns a readonly array of the intersection type with the
   * optional `bytesPerSecond` (see bridge/types.ts). The store only reads, so
   * readonly is right; the upserts below build new arrays.
   */
  resources: readonly ResourceRecordWithRate[]
  finishedDownloads: readonly { id: string; name: string; state: 'completed' | 'cancelled' }[]
  devices: AudioDevice[]
  loaded: boolean
  loading: boolean
  error: string | null
  /** Resource ids with an install, remove or cancel still in flight. */
  busyIds: readonly string[]
  /** Engine handshake, populated by the `ready` event. */
  engineVersion: string | null
  credentials: Readonly<Record<CredentialProvider, boolean>>
  hub: HubSearchState
}

const initialState: ModelsState = {
  storagePath: '',
  resources: [],
  finishedDownloads: [],
  devices: [],
  loaded: false,
  loading: false,
  error: null,
  busyIds: [],
  engineVersion: null,
  credentials: { cloud: false, 'fallback-cloud': false, microsoft: false, google: false, 'fallback-google': false, 'aliyun-asr': false, 'minimax-asr': false, 'deepseek-asr': false, 'mimo-tts': false },
  hub: { query: '', kind: 'asr', results: [], candidates: 0, rateLimited: false, loading: false, failed: false },
}

export const modelsStore = createStore<ModelsState>(initialState)

let bridge: NolaBridge | null = null
let unsubscribe: (() => void) | null = null
let busy = new Set<string>()
let searchGeneration = 0
const removedResources = new Set<string>()
const downloadSamples = new Map<string, { at: number; bytes: number; rate?: number }>()

const enqueue = createWriteQueue()

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function setBusy(ids: Iterable<string>): void {
  busy = new Set(ids)
  modelsStore.setState({ busyIds: [...busy] })
}

/** Replaces one record in place, leaving list order and every other reference alone. */
function patchResource(resource: ResourceRecord): void {
  if (!supportsModelRuntime(resource)) return
  if (resource.resourceId.startsWith('hub:') && resource.phase === 'remove') {
    if (resource.state === 'idle' && !resource.installed) {
      removedResources.add(resource.resourceId)
      downloadSamples.delete(resource.resourceId)
      modelsStore.setState(state => ({ resources: state.resources.filter(item => item.resourceId !== resource.resourceId) }))
      return
    }
    // A fast removal may finish before its action acknowledgement arrives.
    if (removedResources.has(resource.resourceId)) return
  } else removedResources.delete(resource.resourceId)
  let measured: ResourceRecordWithRate = resource
  if (resource.state === 'running' && resource.phase === 'download' && resource.downloadBytes && resource.progress !== undefined) {
    const now = Date.now()
    const bytes = resource.downloadBytes * Math.min(1, Math.max(0, resource.progress))
    const previous = downloadSamples.get(resource.resourceId)
    if (!previous || bytes < previous.bytes) downloadSamples.set(resource.resourceId, { at: now, bytes })
    else {
      const seconds = (now - previous.at) / 1000
      if (seconds >= 0.5) {
        const instant = (bytes - previous.bytes) / seconds
        const rate = previous.rate === undefined ? instant : (previous.rate + instant) / 2
        downloadSamples.set(resource.resourceId, { at: now, bytes, rate })
      }
      measured = { ...resource, bytesPerSecond: downloadSamples.get(resource.resourceId)?.rate }
    }
  } else downloadSamples.delete(resource.resourceId)
  modelsStore.setState((state) => {
    const index = state.resources.findIndex((item) => item.resourceId === resource.resourceId)
    if (index < 0) {
      return { resources: [...state.resources, measured] }
    }
    const next = [...state.resources]
    const prior = next[index]
    next[index] = measured
    if (prior.phase !== 'remove' && (prior.state === 'running' || prior.state === 'cancelling') && resource.state === 'idle' && resource.phase !== 'remove') {
      const finishedDownloads: ModelsState['finishedDownloads'] = [
        { id: resource.resourceId, name: resource.name, state: resource.installed ? 'completed' : 'cancelled' },
        ...state.finishedDownloads.filter(task => task.id !== resource.resourceId),
      ]
      return { resources: next, finishedDownloads: finishedDownloads.slice(0, 50) }
    }
    if (resource.state === 'running' && resource.phase !== 'remove' && state.finishedDownloads.some(task => task.id === resource.resourceId)) {
      return { resources: next, finishedDownloads: state.finishedDownloads.filter(task => task.id !== resource.resourceId) }
    }
    return { resources: next }
  })
}

export async function probeAudioDevices(): Promise<AudioDevice[]> {
  if (!bridge) throw new Error('IPC bridge unavailable')
  const devices = await bridge.engine.listDevices()
  modelsStore.setState({ devices })
  return devices
}

export async function loadModels(options: { includeDevices?: boolean } = {}): Promise<void> {
  if (!bridge) return
  if (modelsStore.getState().loading) return
  const includeDevices = options.includeDevices ?? true
  modelsStore.setState({ loading: true, error: null })
  // Credential flags come from the settings IPC, not from the engine, so they are fetched on
  // their own: a cold engine can let `listResources` time out, and failing the whole call with
  // it left every credential-gated cloud card reading as unconfigured — its default button
  // disabled — even though the catalog still filled in from the engine's `resources` event.
  const credentials = loadCredentials(bridge).then(
    (flags) => {
      modelsStore.setState({ credentials: flags })
      return flags
    },
    () => modelsStore.getState().credentials,
  )
  try {
    // Both engine calls block until the handshake finishes, so on a cold start this
    // resolves after the engine is up rather than answering empty. Preflight can skip
    // the independent device probe so a transient enumeration fault does not hide models.
    // Keep that isolation for the normal load too: device enumeration is not required to show
    // the model catalog, and a transient audio-device fault must not discard a good resource list.
    const [snapshot, devices] = await Promise.all([
      bridge.engine.listResources(),
      includeDevices
        ? bridge.engine.listDevices().catch(() => modelsStore.getState().devices)
        : Promise.resolve(modelsStore.getState().devices),
    ])
    modelsStore.setState({
      storagePath: snapshot.storagePath,
      resources: snapshot.resources.filter(supportsModelRuntime),
      devices,
      credentials: await credentials,
      loaded: true,
      loading: false,
    })
  } catch (error) {
    modelsStore.setState({ loading: false, error: errorMessage(error) })
    throw error
  }
}

/** Providers that need a query, i.e. the top-level keys of `credentials.json`. */

async function loadCredentials(target: NolaBridge): Promise<Record<CredentialProvider, boolean>> {
  const settings = await target.settings.get()
  const workspaceSlots = settings.modelWorkspace?.connections.filter(connection => connection.capability === 'LLM' || sourcePreset(connection.service) || astrBotSpeechPreset(connection.service))
    .map(connection => customCredentialSlot(connection.id)) ?? []
  const providers = [...new Set([...CREDENTIAL_PROVIDERS, ...workspaceSlots, ...customModelsOf(settings.translation).map(model => customCredentialSlot(model.id, settings.modelWorkspace))])]
  const entries = await Promise.all(
    providers.map(async (provider) => [provider, await target.translation.hasCredential(provider)] as const),
  )
  return entries.reduce<Record<CredentialProvider, boolean>>(
    (flags, [provider, present]) => {
      flags[provider] = present
      return flags
    },
    { cloud: false, 'fallback-cloud': false, microsoft: false, google: false, 'fallback-google': false, 'aliyun-asr': false, 'minimax-asr': false, 'deepseek-asr': false, 'mimo-tts': false },
  )
}

export async function manageResource(
  resourceId: string,
  action: 'install' | 'remove' | 'cancel' | 'pause' | 'resume',
  source?: import('../../shared/contracts').ModelDownloadSource,
): Promise<ResourceRecord> {
  if (!bridge) throw new Error('initStores 还没注入 bridge')
  setBusy([...busy, resourceId])
  modelsStore.setState({ error: null })
  return enqueue(async () => {
    try {
      const resource = await bridge!.engine.manageResource(resourceId, action, source)
      patchResource(resource)
      return resource
    } catch (error) {
      modelsStore.setState({ error: errorMessage(error) })
      throw error
    } finally {
      const remaining = new Set(busy)
      remaining.delete(resourceId)
      setBusy(remaining)
    }
  })
}

/**
 * Hub metadata search. Only the newest request may write the shared state, but
 * every caller still gets its own return value.
 */
export async function searchHub(query: string, kind: HubKind, cursor?: string): Promise<HubSearchResult> {
  if (!bridge) throw new Error('initStores 还没注入 bridge')
  const generation = ++searchGeneration
  modelsStore.setState((state) => ({ hub: { ...state.hub, query, kind, loading: true, failed: false } }))
  try {
    const result = await bridge.models.searchHuggingFace(query, kind, cursor)
    if (generation === searchGeneration) modelsStore.setState((state) => ({
      hub: {
        ...state.hub,
        query,
        kind,
        results: result.models,
        candidates: result.candidates,
        rateLimited: result.rateLimited,
        loading: false,
      },
    }))
    return result
  } catch (error) {
    if (generation === searchGeneration) modelsStore.setState((state) => ({ hub: { ...state.hub, query, kind, loading: false, failed: true } }))
    throw error
  }
}

/**
 * Self-installed model: the engine judges it, registers it and starts the
 * download, after which progress travels on `resourceChanged`. The busy key is
 * the **repo** — the engine's id is unknown until the call returns — and a
 * failure does not write `state.error`, since this channel can refuse early.
 */
export async function configureModel(resourceId: string, configuration: ModelConfiguration): Promise<void> {
  if (!bridge) throw new Error('Bridge unavailable')
  const record = await bridge.models.configureModel(resourceId, configuration)
  patchResource(record)
}

export async function installHubModel(
  repo: string,
  slot: 'recognition' | 'translation',
  source?: import('../../shared/contracts').ModelDownloadSource,
): Promise<ResourceRecord> {
  if (!bridge) throw new Error('initStores 还没注入 bridge')
  setBusy([...busy, repo])
  return enqueue(async () => {
    try {
      const record = await bridge!.models.installHuggingFaceModel(repo, slot, source)
      patchResource(record)
      return record
    } finally {
      const remaining = new Set(busy)
      remaining.delete(repo)
      setBusy(remaining)
    }
  })
}

/**
 * Read-only re-check of one repo, for the detail drawer's "judge again": the
 * engine re-reads config and file list, so the answer is the fact as of now.
 * Writes no store state — the caller holds the verdict.
 */
export async function inspectHubModel(repo: string): Promise<HubInspectResult> {
  if (!bridge) throw new Error('initStores 还没注入 bridge')
  return bridge.models.inspectHuggingFace(repo)
}

export async function loadHubModelCard(repo: string, revision?: string): Promise<string> {
  if (!bridge) throw new Error('initStores 还没注入 bridge')
  return bridge.models.getHuggingFaceModelCard(repo, revision)
}

export function clearHubSearch(): void {
  searchGeneration += 1
  modelsStore.setState({ hub: { ...initialState.hub } })
}

export async function setTranslationCredential(
  provider: CredentialProvider,
  value: string,
): Promise<void> {
  if (!bridge) throw new Error('initStores 还没注入 bridge')
  modelsStore.setState({ error: null })
  try {
    await bridge.translation.setCredential(provider, value)
    const present = await bridge.translation.hasCredential(provider)
    modelsStore.setState((state) => ({ credentials: { ...state.credentials, [provider]: present } }))
  } catch (error) {
    modelsStore.setState({ error: errorMessage(error) })
    throw error
  }
}

export async function checkCredential(provider: CredentialProvider): Promise<boolean> {
  if (!bridge) return false
  const present = await bridge.translation.hasCredential(provider)
  modelsStore.setState(state => ({ credentials: { ...state.credentials, [provider]: present } }))
  return present
}

export function clearModelsError(): void {
  modelsStore.setState({ error: null })
}

export function attachModelsStore(next: NolaBridge): void {
  bridge = next
  unsubscribe?.()
  unsubscribe = next.events.onEngineEvent((event) => {
    switch (event.type) {
      case 'resources':
        // Whole-table snapshot; the 200ms download events take the branches below.
        modelsStore.setState({
          storagePath: event.storagePath,
          resources: event.resources.filter(supportsModelRuntime),
          loaded: true,
        })
        break
      case 'resourceChanged':
      case 'resourceActionResult': {
        const { resource } = event
        const dependencyId = resource.kind === 'pythonComponent' ? resource.resourceId
          : resource.kind === 'ocrModel' || resource.kind === 'detectModel' || resource.kind === 'inpaintModel' ? 'python-opencv' : undefined
        const refresh = resource.state === 'idle' && dependencyId && modelsStore.getState().resources.some(item =>
          item.resourceId === dependencyId && item.installed !== resource.installed
          && (resource.kind === 'pythonComponent' || resource.installed))
        patchResource(event.resource)
        if (refresh) void loadModels({ includeDevices: false }).catch(() => undefined)
        break
      }
      case 'devices':
        modelsStore.setState({ devices: event.devices })
        break
      case 'ready':
        modelsStore.setState({ engineVersion: event.engineVersion })
        // A restarted engine can expose a newer built-in catalog while the renderer still holds
        // the previous snapshot. Refresh on every handshake; device enumeration is independent.
        void loadModels({ includeDevices: false }).catch(() => undefined)
        break
      default:
        break
    }
  })
}

export function detachModelsStore(): void {
  removedResources.clear()
  downloadSamples.clear()
  searchGeneration += 1
  unsubscribe?.()
  unsubscribe = null
  bridge = null
  busy = new Set()
  modelsStore.setState(initialState)
}
