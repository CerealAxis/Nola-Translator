/**
 * The real `NolaBridge`, a thin adapter over `window.nolaTranslator` as injected
 * by `src/preload/index.ts`. Which preload method backs each one is in
 * `BRIDGE_TIERS` / `BRIDGE_ADAPTER_NOTES`; a method with no channel rejects
 * rather than no-ops, since a search that returned `[]` reads as working.
 */

import type { NolaBridge, RouteId } from '../contract'
import type { NolaTranslatorApi } from '../../../shared/bridge'
import { restoreIpcError } from '../../../shared/ipc-error'
import type {
  AppSettings,
  AppSettingsPatch,
  AudioDevice,
  CaptionSegment,
  ExportFormat,
  MainErrorNotification,
  MeetingMeta,
  OverlayTargetPage,
  ResourceRecord,
  ResourceSnapshotWithRate,
  SessionConfig,
  SessionStartResult,
} from '../types'

/**
 * The overlay says which page it wants; the app says which route. The two
 * vocabularies do not contain each other, so the mapping is written out — a
 * `RouteId` silently cast to `undefined` leaves the window on its old page. The
 * tab travels too: a bare `settings` normalizes to `#/settings/general`.
 */
const OVERLAY_PAGE_TO_ROUTE: Record<OverlayTargetPage, { route: RouteId; path: string }> = {
  appearance: { route: 'settings', path: '#/settings/appearance' },
  captions: { route: 'overlay', path: '#/overlay' },
  resources: { route: 'models', path: '#/models' },
  translation: { route: 'settings', path: '#/settings/translation' },
  torch: { route: 'settings', path: '#/settings/engine?component=engine' },
  llama: { route: 'settings', path: '#/settings/engine?component=llama' },
  crisp: { route: 'settings', path: '#/settings/engine?component=crisp' },
}

class MissingIpcApiError extends Error {
  constructor(method: string) {
    super(`window.nolaTranslator is not available — ${method} 需要 Electron preload 注入的 IPC 桥接`)
    this.name = 'MissingIpcApiError'
  }
}

/** The only place this file reads `window.nolaTranslator`; `?? undefined` keeps one falsy check (`!injected`) sufficient below. */
function injectedApi(): NolaTranslatorApi | undefined {
  if (typeof window === 'undefined') return undefined
  return window.nolaTranslator ?? undefined
}

export function pathForSelectedDirectory(file: File): string | undefined {
  return injectedApi()?.getPathForSelectedDirectory?.(file, file.webkitRelativePath) || undefined
}

export function relayOverlayToast(notification: MainErrorNotification): void {
  injectedApi()?.notifyMainError?.(notification)
}

/**
 * Whether a bridge exists at all — the single test for "is there an engine
 * behind this". `initStores` and the banner in `main.tsx` both ask it rather
 * than reading `window` themselves, so the two cannot disagree.
 */
export function isIpcBridgeAvailable(): boolean {
  return injectedApi() !== undefined
}

/**
 * One report per method name. Several stores subscribe to the same event
 * method, so without this the console says the same sentence once per
 * subscription.
 */
const reportedMissingMethods = new Set<string>()

function reportMissingIpcApi(method: string): void {
  if (reportedMissingMethods.has(method)) return
  reportedMissingMethods.add(method)
  console.error('[nola] IPC 桥接缺失', new MissingIpcApiError(method))
}

/**
 * Reads the API at call time rather than module load, so a late preload
 * injection is not a hard failure. With no bridge, reject with the method name:
 * a bare "engine unavailable" says nothing when a dozen calls can fail.
 */
async function call<T>(method: keyof NolaTranslatorApi, run: (injected: NolaTranslatorApi) => Promise<T>): Promise<T> {
  const injected = injectedApi()
  if (!injected) throw new MissingIpcApiError(String(method))
  try { return await run(injected) }
  catch (error) { throw restoreIpcError(error) }
}

function adaptFeature<T extends object>(feature: T | undefined): T | undefined {
  if (!feature) return undefined
  return Object.fromEntries(Object.entries(feature).map(([key, method]) => [
    key,
    typeof method === 'function' ? (...args: unknown[]) => {
      const result = Reflect.apply(method, feature, args)
      return result instanceof Promise ? result.catch(error => { throw restoreIpcError(error) }) : result
    } : method,
  ])) as T
}

/**
 * With no bridge, a subscription reports once and hands back an empty
 * unsubscribe, so the caller's teardown path has something to call.
 */
function subscribe<T>(method: keyof NolaTranslatorApi, run: (injected: NolaTranslatorApi) => (listener: (value: T) => void) => () => void, listener: (value: T) => void): () => void {
  const injected = injectedApi()
  if (!injected) {
    reportMissingIpcApi(String(method))
    return () => undefined
  }
  return run(injected)(listener)
}

export function createIpcBridge(): NolaBridge {
  return {
    screenTranslation: adaptFeature(injectedApi()?.screenTranslation),
    voices: adaptFeature(injectedApi()?.voices),
    desktopData: adaptFeature(injectedApi()?.desktopData),
    nolaAccount: adaptFeature(injectedApi()?.nolaAccount),
    glossary: adaptFeature(injectedApi()?.glossary),
    comic: adaptFeature(injectedApi()?.comic),
    wordRules: adaptFeature(injectedApi()?.wordRules),
    textProcessing: adaptFeature(injectedApi()?.textProcessing),
    gameTranslation: adaptFeature(injectedApi()?.gameTranslation),
    video: adaptFeature(injectedApi()?.video),
    requestQuit: () => call('requestQuit', api => api.requestQuit?.() ?? Promise.reject(new MissingIpcApiError('requestQuit'))),
    confirmQuit: () => call('confirmQuit', api => api.confirmQuit?.() ?? Promise.reject(new MissingIpcApiError('confirmQuit'))),
    onQuitRequested: cb => injectedApi()?.onQuitRequested?.(cb) ?? (() => undefined),
    gateway: {
      snapshot: () => call('gateway', api => api.gateway?.snapshot() ?? Promise.reject(new MissingIpcApiError('gateway.snapshot'))),
      start: () => call('gateway', api => api.gateway?.start() ?? Promise.reject(new MissingIpcApiError('gateway.start'))),
      stop: () => call('gateway', api => api.gateway?.stop() ?? Promise.reject(new MissingIpcApiError('gateway.stop'))),
      revealKey: () => call('gateway', api => api.gateway?.revealKey() ?? Promise.reject(new MissingIpcApiError('gateway.revealKey'))),
      rotateKey: () => call('gateway', api => api.gateway?.rotateKey() ?? Promise.reject(new MissingIpcApiError('gateway.rotateKey'))),
      openPerformanceMonitor: () => call('gateway', api => api.gateway?.openPerformanceMonitor?.() ?? Promise.reject(new MissingIpcApiError('gateway.openPerformanceMonitor'))),
      performanceSnapshot: () => call('gateway', api => api.gateway?.performanceSnapshot?.() ?? Promise.reject(new MissingIpcApiError('gateway.performanceSnapshot'))),
      onChanged: cb => subscribe('gateway', api => api.gateway?.onChanged ?? (() => () => undefined), cb),
    },
    activity: {
      snapshot: () => call('activity', api => api.activity?.snapshot() ?? Promise.reject(new MissingIpcApiError('activity.snapshot'))),
      stop: () => call('activity', api => api.activity?.stop() ?? Promise.reject(new MissingIpcApiError('activity.stop'))),
      onChanged: cb => subscribe('activity', api => api.activity?.onChanged ?? (() => () => undefined), cb),
    },
    meetingMode: injectedApi()?.meetingMode ? {
      snapshot: () => call('meetingMode', api => api.meetingMode!.snapshot()),
      start: (settings, surface) => call('meetingMode', api => api.meetingMode!.start(settings, surface)),
      update: (settings, surface, id) => call('meetingMode', api => api.meetingMode!.update(settings, surface, id)),
      stop: id => call('meetingMode', api => api.meetingMode!.stop(id)),
      setPaused: (paused, id) => call('meetingMode', api => api.meetingMode!.setPaused(paused, id)),
      onChanged: cb => subscribe('meetingMode', api => api.meetingMode?.onChanged ?? (() => () => undefined), cb),
    } : undefined,
    offline: {
      selectModel: (kind, repo, path) => call('offline', api => api.offline?.selectModel(kind, repo, path) ?? Promise.reject(new MissingIpcApiError('offline.selectModel'))),
      selectDestination: path => call('offline', api => api.offline?.selectDestination(path) ?? Promise.reject(new MissingIpcApiError('offline.selectDestination'))),
      selectBundle: () => call('offline', api => api.offline?.selectBundle() ?? Promise.reject(new MissingIpcApiError('offline.selectBundle'))),
      prepare: (request, destination) => call('offline', api => api.offline?.prepare(request, destination) ?? Promise.reject(new MissingIpcApiError('offline.prepare'))),
      install: token => call('offline', api => api.offline?.install(token) ?? Promise.reject(new MissingIpcApiError('offline.install'))),
      snapshot: () => call('offline', api => api.offline?.snapshot() ?? Promise.reject(new MissingIpcApiError('offline.snapshot'))),
      cancel: () => call('offline', api => api.offline?.cancel() ?? Promise.reject(new MissingIpcApiError('offline.cancel'))),
      openOutput: () => call('offline', api => api.offline?.openOutput() ?? Promise.reject(new MissingIpcApiError('offline.openOutput'))),
    },
    runtimes: {
      openSettings: component => call('openRuntimeSettings', injected => injected.openRuntimeSettings(component)),
      list: () => call('getRuntimes', (injected) => injected.getRuntimes()),
      prepare: (components) => call('prepareRuntimes', (injected) => injected.prepareRuntimes(components)),
      install: (id, repair) => call('installRuntime', (injected) => injected.installRuntime(id, repair)),
      uninstall: (kind) => call('uninstallRuntime', (injected) => injected.uninstallRuntime(kind)),
      import: () => call('importRuntime', (injected) => injected.importRuntime()),
      cancel: () => call('cancelRuntimeInstall', (injected) => injected.cancelRuntimeInstall()),
    },
    engine: {
      listComputeDevices: () => call('listComputeDevices', (injected) => injected.listComputeDevices()),
      listDevices: () => call('listDevices', (injected) => injected.listDevices()),
      previewAudioInput: (source, onLevel, signal) => call('previewAudioInput', async injected => {
        signal.throwIfAborted()
        const id = crypto.randomUUID()
        const off = injected.onAudioInputLevel((requestId, level) => { if (id === requestId && !signal.aborted) onLevel(level) })
        const stop = () => { void injected.stopAudioInputPreview(id).catch(() => undefined) }
        signal.addEventListener('abort', stop, { once: true })
        try { await injected.previewAudioInput(source, id) }
        finally { off(); signal.removeEventListener('abort', stop) }
      }),
      listResources: () => call('listResources', (injected) => injected.listResources() as Promise<ResourceSnapshotWithRate>),
      manageResource: (resourceId, action, source) => call('manageResource', (injected) => injected.manageResource(resourceId, action, source)),
      startSession: (config) => call('startSession', (injected) => injected.startSession(config)) as Promise<SessionStartResult>,
      /*
       * No payload crosses this call: the main process builds the prewarm config from
       * settings, because the engine caches loaded weights under the compute options and
       * a second copy of those options would miss that cache.
       */
      prewarmModels: () => call('prewarmModels', (injected) => injected.prewarmModels()),
      ensureEngineReady: () => call('ensureEngineReady', (injected) => injected.ensureEngineReady()),
      stopSession: (sessionId) => call('stopSession', (injected) => injected.stopSession(sessionId)),
      setSpeechRate: rate => { void call('setSpeechRate', async injected => injected.setSpeechRate(rate)) },
      controlSpeech: (sessionId, action, language) => call('controlSpeech', injected => injected.controlSpeech(sessionId, action, language)),
      resolvePlayback: (sessionId, jobId, action) => call('resolvePlayback', injected => injected.resolvePlayback(sessionId, jobId, action)),
      setPaused: (sessionId, paused) => call('setSessionPaused', injected => injected.setSessionPaused(sessionId, paused)),
      /*
       * Read-only current state; name and semantics already match the main
       * process, so the adapter translates nothing. With no bridge this takes
       * `call()`'s `MissingIpcApiError` rather than a plausible-looking value.
       */
      getEngineState: () => call('getEngineState', (injected) => injected.getEngineState()),
      getSessionSnapshot: injectedApi()?.getSessionSnapshot ? () => call('getSessionSnapshot', injected => injected.getSessionSnapshot!()) : undefined,
    },
    overlay: {
      openMenu: request => call('openOverlayMenu', injected => injected.openOverlayMenu(request)),
      presentMenu: id => call('presentOverlayMenu', injected => injected.presentOverlayMenu(id)),
      closeMenu: id => call('closeOverlayMenu', injected => injected.closeOverlayMenu(id)),
      show: mode => call('showOverlay', (injected) => injected.showOverlay(mode)),
      hide: () => call('hideOverlay', (injected) => injected.hideOverlay()),
      getVisibility: () => call('getOverlayVisibility', (injected) => injected.getOverlayVisibility()),
      close: () => call('closeOverlay', (injected) => injected.closeOverlay()),
      minimize: () => call('minimizeOverlay', (injected) => injected.minimizeOverlay()),
      resize: (width, height) => call('resizeOverlay', (injected) => injected.resizeOverlay(width, height)),
      setLocked: (locked) => call('setOverlayLocked', (injected) => injected.setOverlayLocked(locked)),
      onVisibilityChanged: cb => subscribe('onOverlayVisibilityChanged', injected => injected.onOverlayVisibilityChanged, cb),
    },
    settings: {
      browserConnection: (action, enabled, browser) => call('browserConnection', api => api.browserConnection ? api.browserConnection(action, enabled, browser) : Promise.reject(new MissingIpcApiError('browserConnection'))),
      /*
       * The gate, forwarded with its argument untouched and its answer forwarded whole:
       * `BrowserConnectionStatus` is where both the gate and the live session id live, so a
       * separate boolean would be a second source of truth to drift from it.
       */
      setCaptionService: (active) => call('setCaptionService', (injected) => injected.setCaptionService(active)),
      get: () => call('getSettings', (injected) => injected.getSettings()),
      listInstalledFonts: () => call('listInstalledFonts', injected => injected.listInstalledFonts?.() ?? Promise.resolve([])),
      update: (patch) => call('updateSettings', (injected) => injected.updateSettings(patch)),
    },
    storage: {
      get: () => call('getModelStorage', (injected) => injected.getModelStorage()),
      choose: () => call('chooseModelStorageDirectory', (injected) => injected.chooseModelStorageDirectory()),
      restartApp: () => call('restartApp', (injected) => injected.restartApp()),
    },
    meetings: {
      search: query => call('searchMeetings', api => api.searchMeetings!(query)),
      setMinutes: (id, minutes, revision) => call('setMeetingMinutes', api => api.setMeetingMinutes!(id, minutes, revision)),
      draft: (binding, transcript) => call('draftMeeting', api => api.draftMeeting!(binding, transcript)),
      edit: (id, edit) => call('editMeeting', api => api.editMeeting!(id, edit)),
      saveConversation: input => call('saveConversation', api => api.saveConversation!(input)),
      list: () => call('listMeetings', (injected) => injected.listMeetings()),
      get: (id) => call('getMeeting', (injected) => injected.getMeeting(id)),
      read: (id) => call('readMeeting', (injected) => injected.readMeeting(id)),
      rename: (id, title) => call('renameMeeting', (injected) => injected.renameMeeting(id, title)),
      setNotes: (id, notes) => call('setMeetingNotes', (injected) => injected.setMeetingNotes(id, notes)),
      remove: (id) => call('deleteMeeting', (injected) => injected.deleteMeeting(id)),
      /**
       * The main process writes the file and returns its path; the UI opens it
       * from there.
       */
      export: (id, format, options) => call('exportMeeting', (injected) => injected.exportMeeting(id, format, options)),
      recognizeRecording: (id, options) => call('recognizeMeeting', api => api.recognizeMeeting!(id, options)),
      waveform: id => call('meetingWaveform', api => api.meetingWaveform!(id)),
      audioUrl: (id) => call('getMeetingAudioUrl', (injected) => injected.getMeetingAudioUrl(id)),
    },
    diagnostics: {
      get: () => call('getDiagnostics', (injected) => injected.getDiagnostics()),
      copy: (context) => call('copyDiagnostics', (injected) => injected.copyDiagnostics(context)),
      openLogs: () => call('openLogs', (injected) => injected.openLogs()),
    },
    app: {
      listComics: () => call('listComics', injected => {
        if (!injected.listComics) throw new Error('Comic library unavailable')
        return injected.listComics()
      }),
        agentWorkspace: action => call('agentWorkspace', injected => {
          if (!injected.agentWorkspace) throw new Error('Agent workspace unavailable')
          return injected.agentWorkspace(action)
        }),
        printDocumentText: pages => call('printDocumentText', injected => {
          if (!injected.printDocumentText) throw new MissingIpcApiError('printDocumentText')
          return injected.printDocumentText(pages)
        }),
        onBrowserSubtitles: cb => injectedApi()?.onBrowserSubtitles?.(cb) ?? (() => {}),
        shareCaptions: request => call('shareCaptions', api => {
          if (!api.shareCaptions) throw new MissingIpcApiError('shareCaptions')
          return api.shareCaptions(request)
        }),
        onShareChanged: cb => injectedApi()?.onShareChanged?.(cb) ?? (() => {}),
        configureObs: options => call('configureObs', injected => {
          if (!injected.configureObs) throw new MissingIpcApiError('configureObs')
          return injected.configureObs(options)
        }),
        directModel: (request, inspect) => call('directModel', injected => {
          if (!injected.directModel) throw new Error('Direct model runtime unavailable')
          return injected.directModel(request, inspect)
        }),
      listCloudModels: request => call('listCloudModels', injected => {
        if (!injected.listCloudModels) throw new MissingIpcApiError('listCloudModels')
        return injected.listCloudModels(request)
      }),
      probeCloudModel: request => call('probeCloudModel', injected => {
        if (!injected.probeCloudModel) throw new MissingIpcApiError('probeCloudModel')
        return injected.probeCloudModel(request)
      }),
      chatGptPlan: request => call('chatGptPlan', injected => {
        if (!injected.chatGptPlan) throw new MissingIpcApiError('chatGptPlan')
        return injected.chatGptPlan(request)
      }),
      cancelLanguageModel: id => call('cancelLanguageModel', injected => injected.cancelLanguageModel?.(id) ?? Promise.resolve()),
      releaseDirectModel: () => call('releaseDirectModel', injected => injected.releaseDirectModel?.() ?? Promise.resolve()),
      resolveLanguageModelAudio: result => call('resolveLanguageModelAudio', injected => {
        if (!injected.resolveLanguageModelAudio) throw new Error('Audio preparation unavailable')
        return injected.resolveLanguageModelAudio(result)
      }),
      streamLanguageModel: request => call('streamLanguageModel', injected => {
        if (!injected.streamLanguageModel) throw new Error('Language model streaming unavailable')
        return injected.streamLanguageModel(request)
      }),
      onLanguageModelStream: callback => {
        const api = injectedApi()
        if (!api?.onLanguageModelStream) throw new Error('Language model streaming unavailable')
        return api.onLanguageModelStream(callback)
      },
      openMainPage: path => call('openMainPage', injected => injected.openMainPage(path)),
      isMainlandChina: () => call('isMainlandChina', injected => injected.isMainlandChina?.() ?? Promise.resolve(false)),
      // No payload and no translation: the main process resolves the user's default browser
      // itself, so nothing about *which* browser crosses this boundary.
      ...(injectedApi()?.removeVirtualCable ? { removeVirtualCable: () => call('removeVirtualCable', api => api.removeVirtualCable!()) } : {}),
      ...(injectedApi()?.installVirtualCable ? { installVirtualCable: () => call('installVirtualCable', api => api.installVirtualCable!()) } : {}),
      ...(injectedApi()?.getVirtualCableDriverVersion ? { getVirtualCableDriverVersion: () => call('getVirtualCableDriverVersion', api => api.getVirtualCableDriverVersion!()) } : {}),
      openDefaultBrowser: () => call('openDefaultBrowser', (injected) => injected.openDefaultBrowser()),
      notifyMainError: relayOverlayToast,
      previewOverlayToast: notification => injectedApi()?.previewOverlayToast?.(notification),
      dismissOverlayToast: () => injectedApi()?.dismissOverlayToast?.(),
      triggerOverlayToastAction: actionId => injectedApi()?.triggerOverlayToastAction?.(actionId),
      checkLatestRelease: (force) => call('checkLatestRelease', (injected) => injected.checkLatestRelease(force)),
      listRecentReleases: () => call('listRecentReleases', api => api.listRecentReleases?.() ?? Promise.reject(new MissingIpcApiError('listRecentReleases'))),
      openReleasePage: (url) => call('openReleasePage', (injected) => injected.openReleasePage(url)),
    },
    translation: {
      hasCredential: (provider) => call('hasTranslationCredential', (injected) => injected.hasTranslationCredential(provider)),
      setCredential: (provider, value) => call('setTranslationCredential', (injected) => injected.setTranslationCredential(provider, value)),
    },
    events: {
      onMainPageRequested: cb => injectedApi()?.onMainPageRequested?.(cb) ?? (() => undefined),
      onMainErrorNotification: cb => injectedApi()?.onMainErrorNotification?.(cb) ?? (() => undefined),
      onOverlayToastAction: cb => injectedApi()?.onOverlayToastAction?.(cb) ?? (() => undefined),
      onDataMigrationProgress: cb => injectedApi()?.onDataMigrationProgress?.(cb) ?? (() => undefined),
      onOverlayMenuChanged: cb => subscribe('onOverlayMenuChanged', injected => injected.onOverlayMenuChanged, cb),
      onEngineEvent: (cb) => subscribe('onEngineEvent', (injected) => injected.onEngineEvent, cb),
      onSettingsChanged: (cb) => subscribe('onSettingsChanged', (injected) => injected.onSettingsChanged, cb),
      /**
       * Different payload: the main process sends `OverlayTargetPage`, the UI
       * uses a `RouteId` plus the target hash — a bare `settings` cannot tell
       * appearance from translation. Listened for in the main window, which is
       * the document that owns the hash router.
       */
      onOverlayRequest: (cb) => subscribe('onOpenAppearance', (injected) => injected.onOpenAppearance, (page) => {
        const target = OVERLAY_PAGE_TO_ROUTE[page]
        cb(target.route, target.path)
      }),
      onOverlayLockChanged: (cb) => subscribe('onOverlayLockChanged', (injected) => injected.onOverlayLockChanged, cb),
      onOverlayVisibilityChanged: cb => subscribe('onOverlayVisibilityChanged', injected => injected.onOverlayVisibilityChanged, cb),
    },
    models: {
      configureModel: (resourceId, configuration) => call('configureModel', injected => injected.configureModel(resourceId, configuration)),
      /*
       * All three Hub methods call preload for real. The engine decides
       * `compatibility` once and the adapter forwards it untouched.
       */
      searchHuggingFace: (query, kind, cursor) =>
        call('searchHuggingFace', (injected) => injected.searchHuggingFace(query, kind, cursor)),
      inspectHuggingFace: (repo) => call('inspectHuggingFace', (injected) => injected.inspectHuggingFace(repo)),
      getHuggingFaceModelCard: (repo, revision) =>
        call('getHuggingFaceModelCard', (injected) => injected.getHuggingFaceModelCard(repo, revision)),
      installHuggingFaceModel: (repo, slot, source) =>
        call('installHuggingFaceModel', (injected) => injected.installHuggingFaceModel(repo, slot, source)),
    },
    feedback: {
      // tier 'ipc-new': the main process has no `app:feedback` channel. See BRIDGE_TIERS.
      submit: () => Promise.reject(new Error('app:feedback 通道尚未在主进程实现（ipc-new）')),
    },
  }
}
