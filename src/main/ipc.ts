import { installVirtualCable, releaseVirtualCable, readVirtualCableDriverVersion } from './virtual-cable-installer'
import { loggedHandle } from './logged-ipc'
import { followGatewayBinding } from '../shared/model-policy'
import { modelConfigurationSchema } from '../shared/model-capabilities'
import { randomUUID } from 'node:crypto'

import { BrowserWindow, ipcMain, net, screen } from 'electron'

import type { AudioDevice, EngineEvent, EngineProcessState, ModelDownloadSource, PrewarmConfig, PrewarmResult, ResourceRecord, SessionConfig } from '../shared/contracts'
import type { EngineChannelEvent } from '../shared/bridge'
import { DEFAULT_SETTINGS, NO_TRANSLATION_LANGUAGE, type AppSettings, type CredentialProvider } from '../shared/settings'
import type { EngineProcess } from './engine-process'
import type { MeetingStore } from './meeting-store'
import { computeOverlayBounds } from './windows'
import { openOverlayMenu, presentOverlayMenu, closeOverlayMenu } from './overlay-menu'
import { readHubModelCard } from './hub-model-card'
import { resolveModelNetwork } from './network-region'
import { SessionController } from './session-controller'
import { openDefaultBrowser as launchDefaultBrowser } from './open-default-browser'
import { sendToRenderer } from './window-options'

export const IPC_CHANNELS = {
  listComputeDevices: 'engine:list-compute-devices',
  listDevices: 'engine:list-devices',
  installVirtualCable: 'app:install-virtual-cable',
  removeVirtualCable: 'app:remove-virtual-cable',
  getVirtualCableDriverVersion: 'app:get-virtual-cable-driver-version',
  listResources: 'engine:list-resources',
  manageResource: 'engine:manage-resource',
  searchHuggingFace: 'hub:search',
  inspectHuggingFace: 'hub:inspect',
  getHuggingFaceModelCard: 'hub:model-card',
  installHuggingFaceModel: 'hub:install', configureModel: 'model:configure',
  startSession: 'engine:start-session',
  prewarmModels: 'engine:prewarm-models',
  ensureEngineReady: 'engine:ensure-ready',
  stopSession: 'engine:stop-session',
  setSessionPaused: 'engine:set-session-paused',
  controlSpeech: 'engine:control-speech',
  resolvePlayback: 'engine:resolve-playback',
  event: 'engine:event',
  getEngineState: 'engine:get-state',
  getSessionSnapshot: 'engine:session-snapshot',
  showOverlay: 'overlay:show',
  hideOverlay: 'overlay:hide',
  getOverlayVisibility: 'overlay:is-visible',
  closeOverlay: 'overlay:close',
  minimizeOverlay: 'overlay:minimize',
  resizeOverlay: 'overlay:resize',
  openOverlayMenu: 'overlay:open-menu',
  presentOverlayMenu: 'overlay:present-menu',
  closeOverlayMenu: 'overlay:close-menu',
  openDefaultBrowser: 'app:open-default-browser',
} as const

/**
 * The prewarm payload, read from settings rather than taken from the caller. `compute` is the
 * whole point: the engine's loaded-runtime cache is keyed on it, and `SessionController.start`
 * overwrites a session's `compute` from the same settings, so both sides of a prewarm-then-start
 * sequence read one source. The credential is left out — a cloud provider keeps no local weights,
 * so there is nothing to load and no key to hand over.
 */
export function prewarmConfigFrom(settings: AppSettings): PrewarmConfig {
  const translation = settings.translation
  return {
    recognitionBinding: followGatewayBinding(settings, 'asr'), translationBinding: followGatewayBinding(settings, 'mt'),
    compute: { ...settings.compute },
    ...recognitionFieldsOf(settings.recognition),
    recognitionModelId: settings.recognition.modelId,
    sourceLanguage: settings.recognition.sourceLanguage,
    targetLanguages: translation.targetLanguage === NO_TRANSLATION_LANGUAGE ? [] : [translation.targetLanguage],
    allowIntermediateTranslation: supportsIntermediateTranslation(translation.provider) && translation.translateIntermediate,
    intermediateTranslationIntervalMs: translation.intermediateTranslationIntervalMs,
    translationProvider: translation.provider,
    translationModelId: translation.localModelId,
    translationOptions: translationOptionsOf(translation, settings.modelWorkspace),
    ...fallbackTranslationFieldsOf(translation),
  }
}

export function registerEngineIpc(
  engine: EngineProcess,
  getOverlayWindow: (create?: boolean) => BrowserWindow | null,
  getTranslationCredential: (provider: CredentialProvider) => Promise<string> = async () => '',
  meetings: MeetingStore | null = null,
  getSettings: () => AppSettings = () => DEFAULT_SETTINGS,
  prepareEnvironment: (config: SessionConfig) => Promise<void> = async () => {},
  onStartingChanged: (starting: boolean) => void = () => {},
  whenRuntimeReady: () => Promise<void> = async () => {},
  onSessionStopped: () => void = () => {},
  sharedController?: SessionController,
  prepareCaptionService?: (config: PrewarmConfig) => Promise<PrewarmResult>,
  resourceInUse: (resourceId: string) => boolean = () => false,
  listProcessSources: () => Promise<AudioDevice[]> = async () => [],
  manageSpecialResource?: (resourceId: string, action: 'install' | 'remove' | 'cancel' | 'pause' | 'resume', source?: ModelDownloadSource) => Promise<ResourceRecord | undefined>,
): () => void {
  const controller = sharedController ?? new SessionController({ engine, meetings, getSettings, getCredential: getTranslationCredential, prepare: prepareEnvironment, whenReady: whenRuntimeReady, startingChanged: onStartingChanged, hideOverlay: () => getOverlayWindow()?.hide() })
  let overlayCloseStopsSession = false
  const sessionEngine = controller.engine
  const ensureReady = async () => { await whenRuntimeReady(); if (engine.currentState !== 'ready') await engine.start() }
  const releaseSessionOnEngineLoss = () => controller.releaseOnLoss()
  /**
   * The engine never confirmed the stop, so the session is over from the app's point of view.
   * The main process tracks that separately and has to be told, or it keeps refusing the next
   * start.
   */
  function notifySessionStopped(sessionId: string): void {
    onSessionStopped()
    forwardEvent({ protocolVersion: 1, type: 'sessionStopped', requestId: `close-${randomUUID()}`, sessionId })
  }
  let listingDevices: Promise<AudioDevice[]> | null = null
  loggedHandle(IPC_CHANNELS.listDevices, async () => {
    if (listingDevices) return listingDevices
    const request = (async () => {
      await ensureReady()
      const response = await engine.request(
        { protocolVersion: 1, type: 'listDevices', requestId: `devices-${randomUUID()}` },
        'devices'
      )
      return [...response.devices, ...await listProcessSources().catch(() => [])]
    })()
    listingDevices = request
    try { return await request } finally { if (listingDevices === request) listingDevices = null }
  })

  loggedHandle(IPC_CHANNELS.listComputeDevices, async () => {
    await ensureReady()
    const response = await engine.request(
      { protocolVersion: 1, type: 'listComputeDevices', requestId: `compute-${randomUUID()}` },
      // A first PyTorch/driver enumeration can exceed the normal engine request budget.
      'computeDevices', 60_000,
    )
    const { protocolVersion: _version, type: _type, requestId: _request, ...snapshot } = response
    return snapshot
  })


  loggedHandle(IPC_CHANNELS.listResources, async () => {
    await ensureReady()
    const response = await engine.request(
      { protocolVersion: 1, type: 'listResources', requestId: `resources-${randomUUID()}` },
      'resources'
    )
    return { storagePath: response.storagePath, resources: response.resources }
  })

  loggedHandle(
    IPC_CHANNELS.manageResource,
    async (_event, resourceId: unknown, action: unknown, downloadSource: unknown) => {
      if (typeof resourceId !== 'string' || !['install', 'remove', 'cancel', 'pause', 'resume'].includes(String(action))) {
        throw new Error('INVALID_ARGUMENT')
      }
      if (downloadSource !== undefined && !['huggingface', 'hf-mirror', 'modelscope'].includes(String(downloadSource))) {
        throw new Error('INVALID_ARGUMENT')
      }
      if ((action === 'remove' || action === 'install') && resourceInUse(resourceId)) throw new Error('resourceInUse')
      const source = downloadSource as ModelDownloadSource | undefined
      const special = await manageSpecialResource?.(resourceId, action as 'install' | 'remove' | 'cancel' | 'pause' | 'resume', source)
      if (special) return special
      await ensureReady()
      const response = await engine.request(
        {
          protocolVersion: 1,
          type: 'manageResource',
          requestId: `resource-action-${randomUUID()}`,
          resourceId,
          action: action as 'install' | 'remove' | 'cancel' | 'pause' | 'resume',
          downloadSource: downloadSource as 'huggingface' | 'hf-mirror' | 'modelscope' | undefined,
          network: await resolveModelNetwork(getSettings().network),
        },
        'resourceActionResult'
      )
      return response.resource
    }
  )

  loggedHandle(
    IPC_CHANNELS.searchHuggingFace,
    async (_event, query: unknown, kind: unknown, cursor: unknown) => {
      /*
       * An empty query is legal: `search=` returns Hugging Face's most-downloaded list, so
       * "nothing typed" is "browse the hub". Overlength is a different fault — pasted text, a
       * scripted call — and keeps its own message so the two are not diagnosed as one.
       */
      if (typeof query !== 'string') {
        throw new Error('INVALID_ARGUMENT')
      }
      if (query.length > 256) {
        throw new Error('INVALID_ARGUMENT')
      }
      if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 2048)) {
        throw new Error('INVALID_ARGUMENT')
      }
      // 'asr'/'mt' are the renderer's category names; the engine keys on a slot instead, and
      // 'quant' is the same filter expressed as a weight format.
      if (kind !== 'all' && kind !== 'asr' && kind !== 'mt' && kind !== 'quant') throw new Error('INVALID_ARGUMENT')
      const slot = kind === 'asr' ? 'recognition' : kind === 'mt' ? 'translation' : undefined
      await ensureReady()
      const response = await engine.request(
        {
          protocolVersion: 1,
          type: 'searchHubModels',
          requestId: `hub-search-${randomUUID()}`,
          query,
          ...(slot ? { slot } : {}),
          ...(kind === 'quant' ? { weightFormat: 'gguf' as const } : {}),
          ...(typeof cursor === 'string' ? { cursor } : {}),
          limit: 20,
          network: await resolveModelNetwork(getSettings().network),
        },
        'hubModels',
        // Search reads metadata once; model cards and install checks use separate requests.
        35 * 1000
      )
      return {
        query: response.query,
        models: response.models,
        candidates: response.candidates,
        rateLimited: response.rateLimited,
        nextCursor: response.nextCursor,
      }
    }
  )

  loggedHandle(IPC_CHANNELS.getHuggingFaceModelCard, (_event, repo: unknown, revision: unknown) =>
    readHubModelCard(repo, revision, net.fetch, async () => resolveModelNetwork(getSettings().network)))

  loggedHandle(IPC_CHANNELS.configureModel, async (_event, resourceId: unknown, configuration: unknown) => {
    if (sessionEngine === engine && controller.busy) throw new Error('sessionAlreadyRunning')
    if (typeof resourceId !== 'string' || resourceId.length > 256) throw new Error('INVALID_ARGUMENT')
    if (resourceInUse(resourceId)) throw new Error('resourceInUse')
    const validated = modelConfigurationSchema.parse(configuration)
    await ensureReady()
    const response = await engine.request({ protocolVersion: 1, type: 'configureModel', requestId: `configure-${randomUUID()}`, resourceId, configuration: validated }, 'resourceActionResult')
    return response.resource
  })

  loggedHandle(IPC_CHANNELS.inspectHuggingFace, async (_event, repo: unknown) => {
    if (typeof repo !== 'string' || repo.length < 3 || repo.length > 256) {
      throw new Error('INVALID_ARGUMENT')
    }
    await ensureReady()
    const response = await engine.request(
      { protocolVersion: 1, type: 'inspectHubRepo', requestId: `hub-inspect-${randomUUID()}`, repo, network: await resolveModelNetwork(getSettings().network) },
      'hubInspect',
      30 * 1000
    )
    return {
      repo: response.repo,
      revision: response.revision,
      fileCount: response.fileCount,
      downloadBytes: response.downloadBytes,
      compatibility: response.compatibility,
    }
  })

  loggedHandle(
    IPC_CHANNELS.installHuggingFaceModel,
    async (_event, repo: unknown, slot: unknown, downloadSource: unknown) => {
      if (typeof repo !== 'string' || repo.length < 3 || repo.length > 256) {
        throw new Error('INVALID_ARGUMENT')
      }
      if (slot !== undefined && slot !== 'recognition' && slot !== 'translation') {
        throw new Error('INVALID_ARGUMENT')
      }
      if (downloadSource !== undefined && !['huggingface', 'hf-mirror'].includes(String(downloadSource))) {
        throw new Error('INVALID_ARGUMENT')
      }
      if ((slot !== undefined && sessionEngine === engine && controller.busy) || resourceInUse(`hub:${repo}`)) {
        // An install rewrites files a live session has already loaded, and forcing a
        // mid-meeting weight unload to swap models is not this channel's call to make.
        throw new Error('sessionAlreadyRunning')
      }
      await ensureReady()
      // Returns once the download is under way; progress arrives as `resourceChanged` events.
      const response = await engine.request(
        {
          protocolVersion: 1,
          type: 'installHubRepo',
          requestId: `hub-install-${randomUUID()}`,
          repo,
          ...(slot ? { slot } : {}),
          downloadSource: downloadSource as 'huggingface' | 'hf-mirror' | undefined,
          network: await resolveModelNetwork(getSettings().network),
        },
        'resourceActionResult',
        60 * 1000
      )
      return response.resource
    }
  )

  loggedHandle(IPC_CHANNELS.getSessionSnapshot, () => controller.readerSnapshot())
  loggedHandle(IPC_CHANNELS.startSession, async (_event, config: unknown) => {
    const started = await controller.start(config, 'desktop')
    broadcast({ protocolVersion: 1, type: 'sessionStarted', requestId: `attached-${randomUUID()}`, ...started })
    return started
  })
  loggedHandle(IPC_CHANNELS.stopSession, async (_event, sessionId: unknown) => {
    if (typeof sessionId !== 'string') throw new Error('INVALID_ARGUMENT')
    controller.assertOwner(sessionId, 'desktop')
    await controller.stop(sessionId)
    getOverlayWindow()?.hide()
  })
  loggedHandle(IPC_CHANNELS.setSessionPaused, async (_event, sessionId: unknown, paused: unknown) => {
    if (typeof sessionId !== 'string' || typeof paused !== 'boolean') throw new Error('INVALID_ARGUMENT')
    controller.assertOwner(sessionId, 'desktop')
    await controller.pause(sessionId, paused)
  })
  loggedHandle(IPC_CHANNELS.controlSpeech, async (_event, sessionId: unknown, action: unknown, language: unknown) => {
    if (typeof sessionId !== 'string' || (action !== 'live' && action !== 'language' && action !== 'mute')
        || (action === 'language' && (typeof language !== 'string' || language.length > 32))) throw new Error('INVALID_ARGUMENT')
    controller.assertOwner(sessionId, 'desktop')
    const session = controller.getBackendSession(sessionId)
    if (!session) throw new Error('playbackActionUnavailable')
    await session.controlSpeech(action, typeof language === 'string' ? language : undefined)
  })
  loggedHandle(IPC_CHANNELS.resolvePlayback, async (_event, sessionId: unknown, jobId: unknown, action: unknown) => {
    if (typeof sessionId !== 'string' || typeof jobId !== 'string' || !/^tts-[a-f0-9]{32}$/.test(jobId) || (action !== 'retry' && action !== 'skip')) throw new Error('INVALID_ARGUMENT')
    controller.assertOwner(sessionId, 'desktop')
    const session = controller.getBackendSession(sessionId)
    if (!session) throw new Error('playbackActionUnavailable')
    await session.resolvePlayback(jobId, action)
  })
  loggedHandle(IPC_CHANNELS.getEngineState, () => engine.currentState)

  // Starting the engine process is not loading weights: it is here for a caller that needs the
  // pipe and the device list, and it takes no session reservation.
  loggedHandle(IPC_CHANNELS.ensureEngineReady, async () => {
    await ensureReady()
    return engine.currentState
  })

  // What "enable captions" means: the models are resident, so the browser side starts a session
  // against weights that are already in memory.
  loggedHandle(IPC_CHANNELS.prewarmModels, async () => {
    const config = prewarmConfigFrom(getSettings())
    return prepareCaptionService ? prepareCaptionService(config) : controller.prewarm(config)
  })

  loggedHandle(IPC_CHANNELS.showOverlay, (_event, mode: unknown) => {
    const window = getOverlayWindow(true)
    if (!window) throw new Error('overlayWindowUnavailable')
    overlayCloseStopsSession = mode !== 'workspace'
    if (window.isMinimized()) window.restore()
    window.show()
    return true
  })
  loggedHandle(IPC_CHANNELS.hideOverlay, () => getOverlayWindow()?.hide())
  loggedHandle(IPC_CHANNELS.getOverlayVisibility, () => {
    const window = getOverlayWindow()
    return !!window && !window.isDestroyed() && window.isVisible() && !window.isMinimized()
  })
  loggedHandle(IPC_CHANNELS.closeOverlay, async () => {
    if (overlayCloseStopsSession) await controller.stopCurrent()
    else getOverlayWindow()?.hide()
    overlayCloseStopsSession = false
  })
  loggedHandle(IPC_CHANNELS.minimizeOverlay, () => {
    const window = getOverlayWindow()
    // skipTaskbar must be false for this to be recoverable; see windows.ts.
    if (window && !window.isDestroyed()) window.minimize()
  })
  loggedHandle(IPC_CHANNELS.resizeOverlay, (event, width: unknown, height: unknown) => {
    const window = getOverlayWindow()
    if (!window || event.sender !== window.webContents) return
    if (!Number.isFinite(width) || !Number.isFinite(height)) return
    const bounds = window.getBounds()
    const workArea = screen.getDisplayMatching(bounds).workArea
    window.setBounds(computeOverlayBounds('free', workArea, { ...bounds,
      width: Math.min(workArea.width, Math.max(420, Math.round(width as number))),
      height: Math.min(workArea.height, Math.max(52, Math.round(height as number))),
    }))
  })
  loggedHandle(IPC_CHANNELS.openOverlayMenu, (event, request: unknown) => {
    const window = getOverlayWindow()
    if (!window || window.isDestroyed() || event.sender !== window.webContents) return
    return openOverlayMenu(window, request, getSettings().theme)
  })
  loggedHandle(IPC_CHANNELS.presentOverlayMenu, (event, id: unknown) => presentOverlayMenu(BrowserWindow.fromWebContents(event.sender), id))
  loggedHandle(IPC_CHANNELS.closeOverlayMenu, (event, id: unknown) => closeOverlayMenu(BrowserWindow.fromWebContents(event.sender), id))
  // "Open the browser", with no URL. `shell.openExternal` cannot express it, so the main process
  // resolves the user's own handler instead; see open-default-browser.ts for why.
  loggedHandle(IPC_CHANNELS.removeVirtualCable, () => releaseVirtualCable())
  loggedHandle(IPC_CHANNELS.installVirtualCable, () => installVirtualCable())
  loggedHandle(IPC_CHANNELS.getVirtualCableDriverVersion, () => readVirtualCableDriverVersion())
  loggedHandle(IPC_CHANNELS.openDefaultBrowser, () => launchDefaultBrowser())

  const broadcast = (event: EngineChannelEvent): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      sendToRenderer(window, IPC_CHANNELS.event, event)
    }
  }

  // Settle the ledger before broadcasting. The renderer re-reads the meeting list on this edge,
  // and would otherwise cache the record as still in progress with a 00:00:00 duration.
  const forwardEvent = (event: EngineEvent): void => {
    const browser = controller.isBrowserEvent(event)
    controller.handleEvent(event)
    if (browser) return
    if (event.type !== 'sessionStopped') {
      broadcast(event)
      return
    }
    getOverlayWindow()?.hide()
    // `Promise.resolve()`, not `meetings?.finish(x).finally(broadcast)`: the optional chain
    // short-circuits to `undefined`, so the broadcast would never happen at all.
    const finalized = meetings
      ? meetings.finish(event.sessionId).catch((error) => console.error('meeting finalize failed', error))
      : Promise.resolve()
    void finalized.finally(() => broadcast(event))
  }
  engine.on('event', forwardEvent)
  if (sessionEngine !== engine) sessionEngine.on('event', forwardEvent)

  /*
   * The engine's state rides the same `engine:event` channel as protocol events, which is what
   * keeps "handshake done" and "process ready" strictly ordered in the renderer.
   *
   * `recovering` vs `failed` is `EngineProcess`'s to decide alone, since only it holds the
   * backoff table, and the renderer maps it one-to-one rather than counting retries. Forwarding
   * `state` alone still covers a crash: both `connectWithRetries` and `handleTermination`
   * `setState` before emitting `fatalError` / `crash`.
   */
  const forwardState = (state: EngineProcessState): void => {
    if (sessionEngine === engine && (state === 'recovering' || state === 'failed')) releaseSessionOnEngineLoss()
    // Inventory failures cannot end capture owned by the independent business process.
    if (sessionEngine !== engine && controller.busy && (state === 'recovering' || state === 'failed')) return
    broadcast({ type: 'engineStateChanged', state })
  }
  engine.on('state', forwardState)
  const sessionState = (state: EngineProcessState) => {
    if (state === 'recovering' || state === 'failed') {
      const id = controller.activeSessionId
      releaseSessionOnEngineLoss()
      if (id) notifySessionStopped(id)
    }
  }
  if (sessionEngine !== engine) sessionEngine.on('state', sessionState)

  return () => {
    engine.off('event', forwardEvent)
    if (sessionEngine !== engine) { sessionEngine.off('event', forwardEvent); sessionEngine.off('state', sessionState) }
    // A listener left on the long-lived EngineProcess is a real leak: every later state change
    // would still broadcast into windows whose IPC has already been torn down.
    engine.off('state', forwardState)
    // Every channel this module registers, so a second registration cannot inherit a handler
    // that still points at the previous engine instance.
    Object.values(IPC_CHANNELS).forEach((channel) => ipcMain.removeHandler(channel))
  }
}
import { fallbackTranslationFieldsOf, recognitionFieldsOf, supportsIntermediateTranslation, translationOptionsOf } from '../shared/cloud-config'
