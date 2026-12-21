import './migration'
import { appearanceBoot, request as invoke, subscribe } from './ipc'
import { SYSTEM_TEXT_SCALE_CHANGED } from '../shared/bridge'

import type { NolaTranslatorApi, EngineChannelEvent, OverlayTargetPage } from '../shared/bridge'
import type { EngineProcessState, HubInspectResult, HubSearchResult, PrewarmResult, ResourceRecord, SessionConfig } from '../shared/contracts'
import { RealtimePlaybackOwner, type PlaybackChunk } from '../renderer/bridge/realtime-playback'
import { vbCablePair } from '../shared/virtual-audio'
import type { OfflineGame } from '../shared/game-translation'

const gameDropWebview = (window as Window & {
  chrome?: { webview?: EventTarget & { postMessageWithAdditionalObjects?(message: string, items: object[]): void } }
}).chrome?.webview

async function openDroppedGame(item: DataTransferItem): Promise<OfflineGame> {
  const file = item.getAsFile()
  const object = file ?? await (item as DataTransferItem & {
    getAsFileSystemHandle?(): Promise<FileSystemHandle | null>
  }).getAsFileSystemHandle?.().catch(() => null)
  if (!object || !gameDropWebview?.postMessageWithAdditionalObjects) throw new Error('invalidGamePath')

  const token = crypto.randomUUID()
  let complete = (_accepted: boolean) => {}
  const ready = new Promise<boolean>(resolve => { complete = resolve })
  const receive: EventListener = event => {
    const { data } = event as MessageEvent<{ kind?: string; token?: string; accepted?: boolean }>
    if (data?.kind === 'nola-game-drop-ready' && data.token === token) complete(!!data.accepted)
  }
  gameDropWebview.addEventListener('message', receive)
  const timeout = window.setTimeout(() => complete(false), 2500)
  try {
    gameDropWebview.postMessageWithAdditionalObjects('nola-game-drop:' + token, [object])
    if (!(await ready)) throw new Error('invalidGamePath')
    return await invoke('game:offline-open-drop', { token })
  } finally {
    window.clearTimeout(timeout)
    gameDropWebview.removeEventListener('message', receive)
  }
}

async function readGameBytes(id: string, path?: string, family?: string, signal?: AbortSignal) {
  const channel = path === undefined ? 'game:offline-font' : 'game:offline-read'
  let buffer: Uint8Array<ArrayBuffer> | undefined
  let offset = 0
  do {
    signal?.throwIfAborted()
    const result = await invoke<{ size: number; data: string } | null>(channel, { id, path, family, offset })
    if (!result && !offset && path === undefined) return null
    if (!result || !Number.isSafeInteger(result.size) || result.size < 0) throw new Error('invalidGameResource')
    buffer ??= new Uint8Array(result.size)
    const chunk = atob(result.data)
    if (result.size !== buffer.length || offset + chunk.length > result.size || (!chunk && result.size)) {
      throw new Error('invalidGameResource')
    }
    for (let i = 0; i < chunk.length; i++) buffer[offset++] = chunk.charCodeAt(i)
  } while (offset < buffer.length)
  return buffer
}

let realtimePlayback: {
  token: string
  owner: RealtimePlaybackOwner
  pending: Promise<void>
  removeDeviceListener?: () => void
} | undefined

function closeRealtimePlayback(): void {
  const playback = realtimePlayback
  realtimePlayback = undefined
  if (playback) {
    playback.removeDeviceListener?.()
    void playback.owner.close().catch(() => {})
  }
}

subscribe('realtime:playback-configure', (token: string, { device, inputCable }: { device?: string; inputCable?: string }) => {
  closeRealtimePlayback()
  const owner = new RealtimePlaybackOwner(ack => invoke('realtime:playback-ack', token, ack))
  const pending = (async () => {
    if (!device || device === 'default') return
    if (inputCable) {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const sink = devices.find(endpoint => endpoint.kind === 'audiooutput' && endpoint.deviceId === device)
      if (!sink?.label) throw new Error('audioPlaybackUnavailable')
      if (vbCablePair(sink.label, 'Input') === inputCable) throw new Error('audioRouteConflict')
    }
    await owner.setSinkId(device)
  })()
  const playback: NonNullable<typeof realtimePlayback> = { token, owner, pending }
  realtimePlayback = playback
  const report = (result: true | 'audioRouteConflict' | 'audioPlaybackUnavailable') => {
    if (realtimePlayback?.token === token) void invoke('realtime:playback-ready', token, result).catch(() => {})
  }
  void pending.then(() => {
    if (realtimePlayback !== playback) return
    report(true)
    const media = navigator.mediaDevices
    if (!device || device === 'default' || !media?.addEventListener) return
    const verifySink = () => {
      void media.enumerateDevices().then(devices => {
        if (realtimePlayback !== playback || devices.some(endpoint => endpoint.kind === 'audiooutput' && endpoint.deviceId === device)) return
        closeRealtimePlayback()
        void invoke('realtime:playback-device-lost', token).catch(() => {})
      }).catch(() => {})
    }
    media.addEventListener('devicechange', verifySink)
    playback.removeDeviceListener = () => media.removeEventListener('devicechange', verifySink)
  }, error => report(error instanceof Error && error.message === 'audioRouteConflict' ? 'audioRouteConflict' : 'audioPlaybackUnavailable'))
})
subscribe('realtime:playback-chunk', (token: string, chunk: PlaybackChunk) => {
  const playback = realtimePlayback
  if (playback?.token !== token) return
  playback.pending = playback.pending.then(async () => {
    if (realtimePlayback === playback) await playback.owner.accept(chunk)
  })
  void playback.pending.catch(() => {
    if (realtimePlayback !== playback) return
    void invoke('realtime:playback-ack', token, {
      claimId: chunk.claimId, generation: chunk.generation, audioStreamId: chunk.audioStreamId,
      state: 'unknown', chunkSeq: -1, playedSampleOffset: 0,
    }).catch(() => {})
    closeRealtimePlayback()
    void invoke('realtime:playback-device-lost', token).catch(() => {})
  })
})
subscribe('realtime:playback-fence', (token: string, generation: number) => {
  if (realtimePlayback?.token === token) realtimePlayback.owner.stop(generation)
})
subscribe('realtime:playback-close', (token: string) => {
  if (realtimePlayback?.token === token) closeRealtimePlayback()
})
window.addEventListener('unload', closeRealtimePlayback)

function notifyHost(channel: string, ...args: unknown[]): void {
  void invoke(channel, ...args).catch(console.error)
}

// Record structural activity only. Never read labels, page text or form values.
window.addEventListener('DOMContentLoaded', () => {
  const navigation = () => notifyHost('diagnostics:ui-activity', { type: 'navigation', route: location.hash })
  navigation()
  window.addEventListener('hashchange', navigation)
  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target.closest('button,a,[role="button"]') : null
    if (target) notifyHost('diagnostics:ui-activity', { type: 'interaction', route: location.hash, element: {
      tag: target.tagName.toLowerCase(), id: target.id || undefined,
      role: target.getAttribute('role') ?? undefined, type: target.getAttribute('type') ?? undefined,
      name: target.getAttribute('name') ?? undefined, action: target.getAttribute('data-action') ?? undefined,
    } })
  }, true)
})

const channels = {
  openOverlayMenu: 'overlay:open-menu',
  presentOverlayMenu: 'overlay:present-menu',
  closeOverlayMenu: 'overlay:close-menu',
  overlayMenuChanged: 'overlay:menu-changed',
  listComputeDevices: 'engine:list-compute-devices',
  getRuntimes: 'runtime:list', installRuntime: 'runtime:install', uninstallRuntime: 'runtime:uninstall', importRuntime: 'runtime:import', cancelRuntimeInstall: 'runtime:cancel',
  prepareRuntimes: 'runtime:prepare',
  openRuntimeSettings: 'runtime:settings',
  listDevices: 'engine:list-devices',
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
  resolvePlayback: 'engine:resolve-playback',
  event: 'engine:event',
  getEngineState: 'engine:get-state',
  openMainPage: 'app:open-main-page', mainPageRequested: 'app:main-page-requested',
  showOverlay: 'overlay:show',
  hideOverlay: 'overlay:hide',
  getOverlayVisibility: 'overlay:is-visible',
  overlayVisibilityChanged: 'overlay:visibility-changed',
  closeOverlay: 'overlay:close',
  minimizeOverlay: 'overlay:minimize',
  resizeOverlay: 'overlay:resize',
  setOverlayLocked: 'overlay:set-locked', overlayLockChanged: 'overlay:locked-changed',
  openAppearance: 'app:open-appearance',
  appearanceRequested: 'app:appearance-requested',
  getSettings: 'app:get-settings', updateSettings: 'app:update-settings', settingsChanged: 'settings:changed',
  listInstalledFonts: 'app:list-installed-fonts',
  minimizeMainWindow: 'app:window:minimize', toggleMainWindowMaximize: 'app:window:toggle-maximize',
  getMainWindowMaximized: 'app:window:is-maximized', mainWindowMaximizedChanged: 'app:window:maximized-changed',
  closeMainWindow: 'app:window:close',
  getModelStorage: 'storage:get', chooseModelStorageDirectory: 'storage:choose', restartApp: 'app:restart',
  listMeetings: 'meeting:list', getMeeting: 'meeting:get', readMeeting: 'meeting:read',
  renameMeeting: 'meeting:rename', setMeetingNotes: 'meeting:set-notes', deleteMeeting: 'meeting:delete', exportMeeting: 'meeting:export',
  meetingAudioUrl: 'meeting:audio-url',
  searchMeetings: 'meeting:search', editMeeting: 'meeting:edit', saveConversation: 'meeting:conversation',
  recognizeMeeting: 'meeting:recognize-recording',
  importRecording: 'meeting:import-recording',
  meetingWaveform: 'meeting:waveform',
  setMeetingMinutes: 'meeting:set-minutes',
  draftMeeting: 'meeting:draft',
  getDiagnostics: 'diagnostics:get', copyDiagnostics: 'diagnostics:copy', openLogs: 'diagnostics:open-logs',
  hasTranslationCredential: 'translation:has-credential', setTranslationCredential: 'translation:set-credential',
  setCaptionService: 'browser:caption-service',
  openDefaultBrowser: 'app:open-default-browser',
  installVirtualCable: 'app:install-virtual-cable',
  removeVirtualCable: 'app:remove-virtual-cable',
  getVirtualCableDriverVersion: 'app:get-virtual-cable-driver-version',
  notifyMainError: 'app:overlay-error', mainErrorNotification: 'app:main-error-notification',
  previewOverlayToast: 'app:overlay-toast-preview',
  dismissOverlayToast: 'app:overlay-toast-dismissed',
  overlayToastAction: 'app:overlay-toast-action',
  checkLatestRelease: 'app:check-latest-release', listRecentReleases: 'app:list-recent-releases', openReleasePage: 'app:open-release-page',
} as const

const rendererFlushes = new Set<() => Promise<void>>()
subscribe('comic:flush', (token: string) => {
  void Promise.all([...rendererFlushes].map(callback => Promise.resolve().then(callback)))
    .then(() => invoke('comic:flush-result', { token, ok: true }), () => invoke('comic:flush-result', { token, ok: false }))
    .catch(() => {})
})

const api: NolaTranslatorApi = {
  isMainlandChina: () => invoke('app:is-mainland-china'),
  nolaAccount: {
    listSubscriberAvatars: input => invoke('nola-account:subscriber-avatars', input),
    command: action => invoke('nola-account:command', action),
    uploadFeedbackMedia: input => invoke('nola-account:feedback-upload', input),
    submitFeedback: input => invoke('nola-account:feedback-submit', input),
    searchFeedbackMentions: query => invoke('nola-account:feedback-mentions', query),
    onChanged: callback => subscribe('nola-account:changed', callback),
  },
  getDesktopAppearanceBoot: () => appearanceBoot(),
  onSystemTextScaleChanged: listener => subscribe(SYSTEM_TEXT_SCALE_CHANGED, listener),
  listComics: () => invoke('language-model:comics'),
  video: {
    job: (request, file) => invoke('video:job', request, file),
    onJobs: callback => subscribe('video:jobs', callback),
    processVideo: (request, file) => invoke('video:process', request, file),
    onVideoProgress: callback => subscribe('video:progress', callback),
  },
  gameTranslation: {
    componentStatus: () => invoke('game:component-status'),
    installComponent: () => invoke('game:component-install'),
    onComponentProgress: callback => subscribe('game:component-progress', callback),
    offline: {
      startup: () => invoke('game:offline-startup'),
      choose: folder => invoke('game:offline-choose', { folder }),
      openDropped: gameDropWebview?.postMessageWithAdditionalObjects ? openDroppedGame : undefined,
      async read(id, path, signal) {
        const bytes = await readGameBytes(id, path, undefined, signal)
        if (!bytes) throw new Error('invalidGameResource')
        return bytes.buffer
      },
      readTargets: (id, language, indices) => invoke('game:offline-read-targets', { id, language, indices }),
      findTargets: (id, language, query) => invoke('game:offline-find-targets', { id, language, query }),
      writeTargets: (id, language, targets) => invoke('game:offline-write-targets', { id, language, targets }),
      close: id => invoke('game:offline-close', { id }),
      font: (id, family, signal) => readGameBytes(id, undefined, family, signal),
      chooseOutput: () => invoke('game:offline-choose-output'),
      begin: (id, directory, launcher) => invoke('game:offline-begin', { id, directory, launcher }),
      async write(id, path, content, signal) {
        const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
        const chunk = 1536 * 1024
        if (!bytes.length) throw new Error('invalidGameResource')
        for (let offset = 0; offset < bytes.length; offset += chunk) {
          signal?.throwIfAborted()
          const end = Math.min(offset + chunk, bytes.length)
          const parts: string[] = []
          for (let i = offset; i < end; i += 8192) {
            parts.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, end))))
          }
          await invoke('game:offline-write', { id, path, offset, data: btoa(parts.join('')), final: end === bytes.length })
        }
      },
      finish: (id, options) => invoke('game:offline-finish', { id, ...options }),
      abort: id => invoke('game:offline-abort', { id }),
      openOutput: token => invoke('game:offline-open-output', { token }),
      launch: (id, language) => invoke('game:offline-launch', { id, language }),
    },
    snapshot: () => invoke('game:snapshot'),
    sources: () => invoke('game:sources'),
    command: command => invoke('game:command', command),
    chooseUnityDirectory: () => invoke('game:choose-unity-directory'),
    inspectUnityDirectory: path => invoke('game:inspect-unity-directory', path),
    unity: {
      snapshot: path => invoke('game:unity-snapshot', path),
      prepare: path => invoke('game:unity-prepare', path),
      restore: path => invoke('game:unity-restore', path),
      connect: options => invoke('game:unity-connect', options),
      control: command => invoke('game:unity-control', command),
      onChanged: listener => subscribe('game:unity-changed', listener),
    },
    onChanged: listener => subscribe('game:changed', listener),
  },

  voices: {
    list: () => invoke('voices:list'),
    save: (profile, expectedRevision) => invoke('voices:save', profile, expectedRevision),
    delete: (id, expectedRevision) => invoke('voices:delete', id, expectedRevision),
    importAudio: (id, role) => invoke('voices:import-audio', id, role),
    audio: id => invoke('voices:audio', id),
    capabilities: (binding, refresh, modelId, catalog) => invoke('voices:capabilities', binding, refresh, modelId, catalog),
    compatibility: (binding, language, refs, usage) => invoke('voices:compatibility', binding, language, refs, usage),
    addProviderVoice: (binding, voiceId, name) => invoke('voices:add-provider-voice', binding, voiceId, name),
    bindings: (id, revision) => invoke('voices:bindings', id, revision),
    refreshBinding: (id, revision, bindingId, remove) => invoke('voices:refresh-binding', id, revision, bindingId, remove),
    prepare: (id, revision, binding, text, language) => invoke('voices:prepare', id, revision, binding, text, language),
    preview: (binding, ref, text, language) => invoke('voices:preview', binding, ref, text, language),
  },
  desktopData: {
    snapshot: () => invoke('desktop-data:snapshot'),
    clearCache: before => invoke('desktop-data:clear-cache', before),
    clearLogs: before => invoke('desktop-data:clear-logs', before),
    backup: options => invoke('desktop-data:backup', options),
    restore: password => invoke('desktop-data:restore', password),
  },
  comic: {
    onFlushRequested: callback => {
      rendererFlushes.add(callback)
      void invoke('comic:flush-ready', true).catch(() => {})
      return () => {
        rendererFlushes.delete(callback)
        if (!rendererFlushes.size) void invoke('comic:flush-ready', false).catch(() => {})
      }
    },
    listProjects: () => invoke('comic:list'), openProject: id => invoke('comic:open', id),
    openQuickWorkspace: () => invoke('comic:quick'), saveQuickToLibrary: id => invoke('comic:save-quick', id),
    deleteProject: id => invoke('comic:delete', [id]), restoreProject: id => invoke('comic:restore', [id]),
    deleteProjects: ids => invoke('comic:delete', ids), restoreProjects: ids => invoke('comic:restore', ids),
    importProject: request => invoke('comic:import', request), exportProject: request => invoke('comic:export', request),
    edit: request => invoke('comic:edit', request), run: request => invoke('comic:run', request),
    listTasks: () => invoke('comic:tasks'), controlTask: (id, action) => invoke('comic:task-control', { id, action }),
    image: (projectId, pageId, kind, maxPixels) => invoke('comic:image', { projectId, pageId, kind, ...(maxPixels ? { maxPixels } : {}) }),
    thumbnail: (projectId, pageId) => invoke('comic:image', { projectId, pageId, kind: 'source', maxPixels: 40000 }),
    listFonts: () => invoke('comic:fonts'), readFont: family => invoke('comic:read-font', family),
    onChanged: callback => subscribe('comic:changed', callback),
  },
  wordRules: {
    snapshot: () => invoke('word-rules:snapshot'), command: request => invoke('word-rules:command', request),
    testMatch: request => invoke('word-rules:test', request),
    onChanged: callback => subscribe('word-rules:changed', callback),
  },
  textProcessing: {
    snapshot: () => invoke('text-processing:snapshot'),
    save: (key, value) => invoke('text-processing:save', { key, value }),
    preview: (text, overrides) => invoke('text-processing:preview', { text, overrides }),
    onChanged: callback => subscribe('text-processing:changed', callback),
    onError: callback => subscribe('text-processing:error', callback),
  },
  glossary: {
    snapshot: () => invoke('glossary:snapshot'),
    command: request => invoke('glossary:command', request),
    testMatch: request => invoke('glossary:test', request),
    onChanged: listener => subscribe('glossary:changed', listener),
  },
  screenTranslation: {
    snapshot: () => invoke('screen:snapshot'),
    sources: () => invoke('screen:sources'),
    command: command => invoke('screen:command', command),
    windowBootstrap: () => invoke('screen:bootstrap'),
    onChanged: callback => subscribe('screen:changed', callback),
  },
  requestQuit: () => invoke('app:request-quit'),
  confirmQuit: () => invoke('app:confirm-quit'),
  onQuitRequested: callback => subscribe('app:quit-requested', callback),
  gateway: {
    infer: (request, inspect) => invoke('model-gateway:request', request, inspect),
    stream: request => invoke('model-gateway:stream', request),
    cancel: id => invoke('app:language-model:cancel', id),
    probe: request => invoke('model-gateway:probe', request),
    resolveAudio: result => invoke('app:language-model:audio-result', result),
    onStream: callback => subscribe('app:language-model:chunk', callback),
    snapshot: () => invoke('model-gateway:status'),
    start: () => invoke('model-gateway:start'),
    stop: () => invoke('model-gateway:stop'),
    revealKey: () => invoke('model-gateway:reveal-key'),
    rotateKey: () => invoke('model-gateway:rotate-key'),
    openPerformanceMonitor: () => invoke('model-gateway:open-performance-monitor'),
    performanceSnapshot: () => invoke('model-gateway:performance-snapshot'),
    onChanged: callback => subscribe('model-gateway:changed', callback),
  },
  activity: {
    snapshot: () => invoke('feature-activity:snapshot'),
    stop: () => invoke('feature-activity:stop'),
    onChanged: callback => subscribe('feature-activity:changed', callback),
  },
  meetingMode: {
    snapshot: () => invoke('meeting-mode:snapshot'),
    start: (settings, surface) => invoke('meeting-mode:start', settings, surface),
    update: (settings, surface, id) => invoke('meeting-mode:update', settings, surface, id),
    stop: id => invoke('meeting-mode:stop', id),
    setPaused: (paused, id) => invoke('meeting-mode:set-paused', paused, id),
    onChanged: callback => subscribe('meeting-mode:changed', callback),
  },
  cancelLanguageModel: id => invoke('app:language-model:cancel', id),
  releaseDirectModel: () => invoke('app:direct-model:release'),
  agentWorkspace: action => invoke('app:agent-workspace', action),
  printDocumentText: pages => invoke('document:print-text', pages),
  onBrowserSubtitles: cb => subscribe('browser:subtitles', cb),
  shareCaptions: request => invoke('share:command', request),
  onShareChanged: cb => subscribe('share:changed', cb),
  configureObs: options => invoke('obs:configure', options),
  directModel: (request, inspect) => invoke('model-gateway:request', request, inspect),
  listCloudModels: request => invoke('cloud-model:list', request),
  probeCloudModel: request => invoke('model-gateway:probe', request),
  chatGptPlan: request => invoke('cloud-model:chatgpt-plan', request),
  streamLanguageModel: request => invoke('model-gateway:stream', request),
  resolveLanguageModelAudio: result => invoke('app:language-model:audio-result', result),
  onLanguageModelStream: callback => subscribe('app:language-model:chunk', callback),
  offline: {
    selectModel: (kind, repo, path) => invoke('offline:select-model', kind, repo, path),
    selectDestination: path => invoke('offline:select-destination', path),
    selectBundle: () => invoke('offline:select-bundle'),
    prepare: (request, destination) => invoke('offline:prepare', request, destination),
    install: token => invoke('offline:install', token),
    snapshot: () => invoke('offline:snapshot'),
    cancel: () => invoke('offline:cancel'),
    openOutput: () => invoke('offline:open-output'),
  },
  openOverlayMenu: request => invoke(channels.openOverlayMenu, request),
  presentOverlayMenu: id => invoke(channels.presentOverlayMenu, id),
  closeOverlayMenu: id => invoke(channels.closeOverlayMenu, id),
  onOverlayMenuChanged: listener => subscribe(channels.overlayMenuChanged, listener),
  requiresPortal: window.nolaHost.platform === 'linux' && (window.nolaHost.XDG_SESSION_TYPE === 'wayland'
    || !!window.nolaHost.WAYLAND_DISPLAY && window.nolaHost.XDG_SESSION_TYPE !== 'x11'),
  runtimeTarget: window.nolaHost.platform + '-' + window.nolaHost.arch,
  macOSMajor: window.nolaHost.platform === 'darwin' ? window.nolaHost.macOSMajor : 0,
  isWindows: window.nolaHost.platform === 'win32',
  minimizeMainWindow: () => invoke<void>(channels.minimizeMainWindow),
  toggleMainWindowMaximize: () => invoke<boolean>(channels.toggleMainWindowMaximize),
  isMainWindowMaximized: () => invoke<boolean>(channels.getMainWindowMaximized),
  closeMainWindow: () => invoke<void>(channels.closeMainWindow),
  onMainWindowMaximizedChanged: (listener) => subscribe(channels.mainWindowMaximizedChanged, listener),
  browserConnection: (action, enabled, browser) => invoke('browser:connection', action, enabled, browser),
  listComputeDevices: () => invoke(channels.listComputeDevices),
  getRuntimes: () => invoke(channels.getRuntimes),
  prepareRuntimes: components => invoke(channels.prepareRuntimes, components),
  openRuntimeSettings: component => invoke(channels.openRuntimeSettings, component),
  installRuntime: (id, repair) => invoke(channels.installRuntime, id, repair),
  uninstallRuntime: (kind) => invoke(channels.uninstallRuntime, kind),
  importRuntime: () => invoke(channels.importRuntime),
  cancelRuntimeInstall: () => invoke(channels.cancelRuntimeInstall),
  listDevices: () => invoke(channels.listDevices),
  previewAudioInput: (source, id) => invoke('audio:preview-input', source, id),
  stopAudioInputPreview: id => invoke('audio:stop-input-preview', id),
  onAudioInputLevel: callback => subscribe('audio:input-level', callback),
  listResources: () => invoke(channels.listResources),
  manageResource: (resourceId, action, source) => invoke(channels.manageResource, resourceId, action, source),
  searchHuggingFace: (query, kind, cursor): Promise<HubSearchResult> =>
    invoke(channels.searchHuggingFace, query, kind, cursor),
  inspectHuggingFace: (repo): Promise<HubInspectResult> => invoke(channels.inspectHuggingFace, repo),
  getHuggingFaceModelCard: (repo, revision) => invoke(channels.getHuggingFaceModelCard, repo, revision),
  installHuggingFaceModel: (repo, slot, source): Promise<ResourceRecord> =>
    invoke(channels.installHuggingFaceModel, repo, slot, source),
  configureModel: (resourceId, configuration) => invoke(channels.configureModel, resourceId, configuration),
  startSession: (config: SessionConfig) => invoke(channels.startSession, config),
  prewarmModels: (): Promise<PrewarmResult> => invoke(channels.prewarmModels),
  ensureEngineReady: () => invoke<EngineProcessState>(channels.ensureEngineReady),
  stopSession: (sessionId: string) => invoke(channels.stopSession, sessionId),
  setSessionPaused: (sessionId: string, paused: boolean) =>
    invoke(channels.setSessionPaused, sessionId, paused),
  setSpeechRate: (rate: number) => realtimePlayback?.owner.setRate(rate),
  controlSpeech: (sessionId, action, language) => invoke('engine:control-speech', sessionId, action, language),
  resolvePlayback: (sessionId: string, jobId: string, action: 'retry' | 'skip') =>
    invoke(channels.resolvePlayback, sessionId, jobId, action),
  /*
   * The payload is `EngineChannelEvent`, not `EngineEvent`: this one channel also carries
   * `engineStateChanged` from the main process. Deliberately not split into two listeners —
   * merged, the IPC pipe guarantees delivery order; split, the UI would have to interleave two
   * streams itself and could conclude the engine is healthy when it is not.
   */
  onEngineEvent: (listener: (event: EngineChannelEvent) => void) => subscribe(channels.event, listener),
  getEngineState: () => invoke<EngineProcessState>(channels.getEngineState),
  getSessionSnapshot: () => invoke('engine:session-snapshot'),
  onDataMigrationProgress: callback => subscribe('app:data-migration-progress', callback),
  openMainPage: path => invoke(channels.openMainPage, path),
  onMainPageRequested: listener => subscribe(channels.mainPageRequested, listener),
  onMainErrorNotification: callback => subscribe(channels.mainErrorNotification, callback),
  showOverlay: (mode?: 'standalone' | 'workspace') => invoke(channels.showOverlay, mode),
  hideOverlay: () => invoke(channels.hideOverlay),
  getOverlayVisibility: () => invoke(channels.getOverlayVisibility),
  closeOverlay: () => invoke(channels.closeOverlay),
  minimizeOverlay: () => invoke(channels.minimizeOverlay),
  resizeOverlay: (width, height) => invoke(channels.resizeOverlay, width, height),
  setOverlayLocked: (locked) => invoke<boolean>(channels.setOverlayLocked, locked),
  onOverlayLockChanged: (listener) => subscribe(channels.overlayLockChanged, listener),
  onOverlayVisibilityChanged: (listener) => subscribe(channels.overlayVisibilityChanged, listener),
  openAppearance: (page?: OverlayTargetPage) => invoke(channels.openAppearance, page),
  onOpenAppearance: (listener) => subscribe(channels.appearanceRequested, listener),
  getSettings: () => invoke(channels.getSettings),
  listInstalledFonts: () => invoke(channels.listInstalledFonts),
  getModelStorage: () => invoke(channels.getModelStorage),
  chooseModelStorageDirectory: () => invoke(channels.chooseModelStorageDirectory),
  restartApp: () => invoke(channels.restartApp),
  updateSettings: (patch) => invoke(channels.updateSettings, patch),
  onSettingsChanged: (listener) => subscribe(channels.settingsChanged, listener),
  listMeetings: () => invoke(channels.listMeetings),
  searchMeetings: query => invoke(channels.searchMeetings, query),
  setMeetingMinutes: (id, minutes, revision) => invoke(channels.setMeetingMinutes, id, minutes, revision),
  draftMeeting: (binding, transcript) => invoke(channels.draftMeeting, binding, transcript),
  editMeeting: (id, edit) => invoke(channels.editMeeting, id, edit),
  saveConversation: input => invoke(channels.saveConversation, input),
  getMeeting: (meetingId) => invoke(channels.getMeeting, meetingId),
  readMeeting: (meetingId) => invoke(channels.readMeeting, meetingId),
  renameMeeting: (meetingId, title) => invoke(channels.renameMeeting, meetingId, title),
  setMeetingNotes: (meetingId, notes) => invoke(channels.setMeetingNotes, meetingId, notes),
  deleteMeeting: (meetingId) => invoke(channels.deleteMeeting, meetingId),
  exportMeeting: (meetingId, format, options) => invoke(channels.exportMeeting, meetingId, format, options),
  recognizeMeeting: (id, options) => invoke(channels.recognizeMeeting, id, options),
  importRecording: (file, options) => invoke(channels.importRecording, file, options),
  meetingWaveform: id => invoke(channels.meetingWaveform, id),
  getMeetingAudioUrl: (meetingId) => invoke(channels.meetingAudioUrl, meetingId),
  getDiagnostics: () => invoke(channels.getDiagnostics),
  copyDiagnostics: (context) => invoke(channels.copyDiagnostics, context),
  openLogs: () => invoke(channels.openLogs),
  hasTranslationCredential: (provider) => invoke(channels.hasTranslationCredential, provider),
  setTranslationCredential: (provider, value) => invoke(channels.setTranslationCredential, provider, value),
  setCaptionService: (active) => invoke(channels.setCaptionService, active),
  ...(window.nolaHost.platform === 'linux' ? { removeVirtualCable: () => invoke<void>(channels.removeVirtualCable) } : {}),
  installVirtualCable: () => invoke<'closed' | 'cancelled'>(channels.installVirtualCable),
  ...(window.nolaHost.platform === 'win32' && window.nolaHost.arch === 'x64' ? { getVirtualCableDriverVersion: () => invoke<string | null>(channels.getVirtualCableDriverVersion) } : {}),
  openDefaultBrowser: () => invoke(channels.openDefaultBrowser),
  notifyMainError: notification => notifyHost(channels.notifyMainError, notification),
  previewOverlayToast: notification => notifyHost(channels.previewOverlayToast, notification),
  dismissOverlayToast: () => notifyHost(channels.dismissOverlayToast),
  triggerOverlayToastAction: actionId => notifyHost(channels.overlayToastAction, actionId),
  onOverlayToastAction: listener => subscribe(channels.overlayToastAction, listener),
  checkLatestRelease: (force?: boolean) => invoke(channels.checkLatestRelease, force),
  listRecentReleases: () => invoke(channels.listRecentReleases),
  openReleasePage: (url: string) => invoke(channels.openReleasePage, url),
}

Object.defineProperty(window, 'nolaTranslator', { value: Object.freeze(api) })
