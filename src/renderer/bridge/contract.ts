import type { RuntimeKind } from '../../shared/compute'
import type { ModelConfiguration } from '../../shared/model-capabilities'
import type { BrowserConnectionAction, BrowserConnectionStatus, BrowserKind } from '../../shared/browser'
import type { AppUpdateCheckResult, RecentReleaseFeed } from '../../shared/app-updates'
/**
 * The renderer's data-access interface: the method and type surface every
 * component reads through. The production implementation is `createIpcBridge()`,
 * which wraps `window.nolaTranslator`. `BRIDGE_TIERS` below keeps the groups
 * above honest: it lists methods, and the channel count moves with the desktop API.
 */

import type { ComputeSnapshot, RuntimeSnapshot } from '../../shared/compute'
import type {
  AppSettings,
  AppSettingsPatch,
  AudioDevice,
  AudioPreviewSource,
  CaptionSegment,
  CredentialProvider,
  DiagnosticCopyContext,
  EngineChannelEvent,
  EngineEvent,
  EngineProcessState,
  ExportFormat,
  MeetingMeta,
  ModelDownloadSource,
  ModelStorageInfo,
  ResourceRecord,
  ResourceSnapshotWithRate,
  ResourceState,
  SessionConfig,
  SessionStartResult,
  MainErrorNotification,
} from './types'
import type {
  HubCompatibility,
  HubInspectResult,
  HubModelSummary,
  HubSearchResult,
  PrewarmResult,
} from '../../shared/contracts'

/**
 * These four come straight from `src/shared/contracts` rather than being copied.
 * Re-exported here so every type a component needs still arrives via `@/bridge`.
 */
export type { HubCompatibility, HubInspectResult, HubModelSummary, HubSearchResult } from '../../shared/contracts'
export type { PrewarmErrorCode, PrewarmResult } from '../../shared/contracts'

/** Route id for this app's multi-window UI; `routes.tsx` holds the hash mapping. */
export type RouteId = 'onboarding' | 'voices' | 'workbench' | 'home' | 'workspace' | 'overlay' | 'meeting' | 'voice-input' | 'voice-assistant' | 'screen-translation' | 'video-translation' | 'recording-translation' | 'document-translation' | 'game-translation' | 'game-translation-demo' | 'comic-translation' | 'model-gateway' | 'records' | 'record' | 'models' | 'settings' | 'downloads'

export interface NolaBridge {
  voices?: import('../../shared/tts/voice-library-api').VoiceLibraryApi
  desktopData?: import('../../shared/desktop-data').DesktopDataApi
  nolaAccount?: import('../../shared/nola-account').NolaAccountApi
  wordRules?: import('../../shared/word-rules').WordRulesBridge
  textProcessing?: import('../../shared/text-processing').TextProcessingBridge
  glossary?: import('../../shared/glossary').GlossaryBridge
  comic?: import('../../shared/comic').ComicBridge
  gameTranslation?: import('../../shared/game-translation').GameTranslationBridge
  video?: import('../../shared/video-translation').VideoBridge
  screenTranslation?: import('../../shared/screen-translation').ScreenTranslationBridge
  gateway?: import('../../shared/model-gateway').ModelGatewayApi
  activity?: import('../../shared/feature-activity').FeatureActivityApi
  meetingMode?: import('../../shared/meeting-mode').MeetingModeApi
  requestQuit?(): Promise<void>
  confirmQuit?(): Promise<void>
  onQuitRequested?(callback: () => void): () => void
  offline?: import('../../shared/offline').OfflineApi
  engine: {
    listComputeDevices(): Promise<ComputeSnapshot>
    listDevices(): Promise<AudioDevice[]>
    previewAudioInput(source: AudioPreviewSource, onLevel: (level: number) => void, signal: AbortSignal): Promise<void>
    listResources(): Promise<ResourceSnapshotWithRate>
    manageResource(resourceId: string, action: 'install' | 'remove' | 'cancel' | 'pause' | 'resume', source?: ModelDownloadSource): Promise<ResourceRecord>
    startSession(config: SessionConfig): Promise<SessionStartResult>
    stopSession(sessionId: string): Promise<void>
    setSpeechRate?(rate: number): void
    controlSpeech?(sessionId: string, action: 'live' | 'language' | 'mute', language?: string): Promise<void>
    resolvePlayback?(sessionId: string, jobId: string, action: 'retry' | 'skip'): Promise<void>
    /**
     * Loads the configured recognition and translation weights and answers once
     * they are resident. Progress arrives as `type: 'modelsPrewarmed'` events with
     * `state: 'loading'`; only `ready` and `failed` settle the call. A refusal is
     * a `PrewarmResult` with `state: 'failed'`, not a rejection, so a missing model
     * stays distinguishable from a transport failure.
     */
    prewarmModels(): Promise<PrewarmResult>
    /**
     * Starts the engine process and completes the handshake, loading no weights.
     * The returned state says the process is up, never that captions can run.
     */
    ensureEngineReady(): Promise<EngineProcessState>
    /** Real IPC confirms or rejects the change; in-memory demos may complete synchronously. */
    setPaused(sessionId: string, paused: boolean): Promise<void> | void
    /**
     * The engine subprocess state (`stopped | starting | ready | stopping |
     * recovering | failed`). Read-only, and it does not start the engine: it is
     * the level to `events.onEngineEvent`'s edge, so call it once after
     * subscribing to catch an already-ready engine, then keep listening.
     */
    getEngineState(): Promise<EngineProcessState>
    getSessionSnapshot?(): Promise<import('../../shared/session-reader').SessionReaderSnapshot | null>
  }
  /*
   * Window-level actions for the caption window. `minimize` is a real taskbar
   * minimize, while `close` hides the window and leaves the session running.
   */
  overlay: {
    /** Desktop-only surface; embedded demos retain their local Base UI portals. */
    openMenu?(request: import('../../shared/overlay-menu').OverlayMenuRequest): Promise<void>
    presentMenu?(id: number): Promise<void>
    closeMenu?(id: number): Promise<void>
    /** False means the browser-caption service is reserved; show a conflict toast. */
    show(mode?: 'standalone' | 'workspace'): Promise<boolean>
    hide(): Promise<void>
    getVisibility(): Promise<boolean>
    close(): Promise<void>
    minimize(): Promise<void>
    resize(width: number, height: number): Promise<void>
    /** Session-scoped: the lock is never written to the settings file. Returns the value in force. */
    setLocked(locked: boolean): Promise<boolean>
    onVisibilityChanged(cb: (visible: boolean) => void): () => void
  }
  settings: {
    get(): Promise<AppSettings>
    listInstalledFonts?(): Promise<string[]>
    update(patch: AppSettingsPatch): Promise<AppSettings>
    browserConnection?(action: BrowserConnectionAction, enabled?: boolean, browser?: BrowserKind): Promise<BrowserConnectionStatus>
    /**
     * Opens or closes the desktop's caption-service gate. Answered with the
     * status in force afterwards, so the page reads the gate from the same
     * answer it paints — the value asked for and the value in force can differ.
     */
    setCaptionService(active: boolean): Promise<BrowserConnectionStatus>
  }
  runtimes: {
    openSettings(component: 'engine' | 'llama' | 'crisp'): Promise<void>
    list(): Promise<RuntimeSnapshot>
    prepare(components?: readonly RuntimeKind[]): Promise<RuntimeSnapshot>
    install(id: string, repair?: boolean): Promise<void>
    uninstall(kind: RuntimeKind): Promise<void>
    import(): Promise<boolean>
    cancel(): Promise<void>
  }
  storage: { get(): Promise<ModelStorageInfo>; choose(): Promise<ModelStorageInfo | null>; restartApp(): Promise<void> }
  meetings: {
    search?(query: string): Promise<import('../../shared/meeting-record').RecordHit[]>
    setMinutes?(id: string, minutes: import('../../shared/meeting-record').MeetingMinutes, revision: number): Promise<MeetingMeta>
    draft?(binding: string, transcript: string): Promise<string>
    edit?(id: string, edit: import('../../shared/meeting-record').RecordEdit): Promise<MeetingMeta>
    saveConversation?(input: import('../../shared/meeting-record').RecordInput): Promise<MeetingMeta>
    list(): Promise<MeetingMeta[]>
    get(id: string): Promise<MeetingMeta | null>
    read(id: string): Promise<CaptionSegment[]>
    rename(id: string, title: string): Promise<MeetingMeta>
    /** Meeting notes. Written by the main process; exports stay caption-only (TXT/SRT/VTT). */
    setNotes(id: string, notes: string): Promise<MeetingMeta>
    remove(id: string): Promise<boolean>
    /** The path of the file the main process wrote, not its text. */
    export(id: string, format: ExportFormat, options?: import('../../shared/meeting-record').RecordExport | { document: 'minutes' | 'transcript'; content: string }): Promise<string | null>
    recognizeRecording?(id: string, options: import('../../shared/contracts').MeetingRecognition): Promise<MeetingMeta>
    importRecording?(file: File, options: import('../../shared/contracts').RecordingImport): Promise<MeetingMeta>
    waveform?(id: string): Promise<number[]>
    audioUrl(id: string): Promise<string | null>
  }
  diagnostics: { get(): Promise<Record<string, string | number>>; copy(context?: DiagnosticCopyContext): Promise<void>; openLogs?(): Promise<void> }
  /**
   * Opens the user's default browser with **no URL** — the video-captions page's "open browser"
   * button, which must not invent a start page to satisfy `shell.openExternal`.
   */
  app: {
    isMainlandChina?(): Promise<boolean>
    listComics?(): Promise<import('../../shared/comic').ComicProjectSummary[]>
    cancelLanguageModel?(id: string): Promise<void>
    releaseDirectModel?(): Promise<void>
    agentWorkspace?(action: import('../../shared/agent-workspace').WorkspaceAction): Promise<import('../../shared/agent-workspace').AgentWorkspaceSnapshot>
    printDocumentText?: import('../../shared/document-pdf').PrintDocumentText
    onBrowserSubtitles?: (cb: (input: import('../../shared/meeting-record').RecordInput) => void) => () => void
    shareCaptions?: import('../../shared/caption-sharing').CaptionSharing
    onShareChanged?: (cb: () => void) => () => void
    configureObs?: import('../../shared/obs-captions').ConfigureObs
    directModel?(request: import('../../shared/agent-workspace').DirectModelRequest, inspect?: boolean): Promise<import('../../shared/agent-workspace').DirectModelResult>
    listCloudModels?(request: import('../../shared/cloud-model-tools').CloudModelListRequest): Promise<import('../../shared/cloud-model-tools').RemoteChatModel[]>
    probeCloudModel?(request: import('../../shared/cloud-model-tools').CloudModelProbeRequest): Promise<{ audio?: string }>
    chatGptPlan?(request: import('../../shared/chatgpt-plan').ChatGptPlanRequest): Promise<import('../../shared/chatgpt-plan').ChatGptPlanResult>
    streamLanguageModel?(request: import('../../shared/language-model').LanguageModelStreamRequest): Promise<void>
    resolveLanguageModelAudio?(result: import('../../shared/language-model').LanguageModelAudioResult): Promise<void>
    onLanguageModelStream?(callback: (event: import('../../shared/language-model').LanguageModelStreamEvent) => void): () => void
    openMainPage?(path: string): Promise<void>
    openDefaultBrowser(): Promise<void>
    removeVirtualCable?(): Promise<void>
    installVirtualCable?(): Promise<'closed' | 'cancelled'>
    getVirtualCableDriverVersion?(): Promise<string | null>
    notifyMainError?(notification: MainErrorNotification): void
    previewOverlayToast?(notification: MainErrorNotification): void
    dismissOverlayToast?(): void
    triggerOverlayToastAction?(actionId: MainErrorNotification['actionId']): void
    checkLatestRelease(force?: boolean): Promise<AppUpdateCheckResult>
    listRecentReleases?(): Promise<RecentReleaseFeed>
    openReleasePage(url: string): Promise<void>
  }
  translation: { hasCredential(p: CredentialProvider): Promise<boolean>; setCredential(p: CredentialProvider, v: string): Promise<void> }
  events: {
    onDataMigrationProgress?(cb: (percent: number) => void): () => void
    onMainPageRequested?(cb: (path: string) => void): () => void
    onMainErrorNotification?(cb: (notification: MainErrorNotification) => void): () => void
    onOverlayToastAction?(cb: (actionId: NonNullable<MainErrorNotification['actionId']>) => void): () => void
    onOverlayMenuChanged?(cb: (menu: import('../../shared/overlay-menu').OverlayMenuPresentation | null) => void): () => void
    /**
     * Engine events. The payload is `EngineChannelEvent` = the engine's
     * protocol events union the main process's lifecycle `engineStateChanged`,
     * forwarded on one channel so the UI can tell "never started" from
     * "cannot start" from "reconnecting" without inferring any of it.
     */
    onEngineEvent(cb: (e: EngineChannelEvent) => void): () => void
    onSettingsChanged(cb: (s: AppSettings) => void): () => void
    /**
     * The overlay asking the main window to navigate. Two arguments: `route`
     * highlights the nav item, `path` is what actually changes the hash — a bare
     * `route: 'settings'` cannot tell the appearance tab from translation.
     */
    onOverlayRequest(cb: (route: RouteId, path: string) => void): () => void
    /** The caption lock moving, so every window showing the overlay draws the same lock state. */
    onOverlayLockChanged(cb: (locked: boolean) => void): () => void
    onOverlayVisibilityChanged(cb: (visible: boolean) => void): () => void
  }
  /**
   * Hugging Face metadata search, filtered by PyTorch/GGUF. The README loads
   * asynchronously; the runtime adapter check happens at install time.
   */
  models: {
    configureModel(resourceId: string, configuration: ModelConfiguration): Promise<ResourceRecord>
    searchHuggingFace(query: string, kind: 'all' | 'asr' | 'mt' | 'quant', cursor?: string): Promise<HubSearchResult>
    /** Read-only re-check of one repo, independent of the search list. */
    inspectHuggingFace(repo: string): Promise<HubInspectResult>
    getHuggingFaceModelCard(repo: string, revision?: string): Promise<string>
    /**
     * Verdict, registration, then the download. The engine refuses a repo it
     * cannot run before transferring a byte, so a rejection here carries a
     * compatibility reason, not a half-finished download. Progress, cancel and
     * removal afterwards take the built-in model's route (`resourceChanged`).
     */
    installHuggingFaceModel(repo: string, slot?: 'recognition' | 'translation', source?: ModelDownloadSource): Promise<ResourceRecord>
  }
  /**
   * tier 'ipc-new': the main process has no feedback channel.
   */
  feedback: { submit(text: string): Promise<void> }
}

/**
 * `'ipc'` means the main process has the channel, `'ipc-new'` that it does not.
 * Two methods have no UI caller: `overlay.hide` and `overlay.resize`.
 */
export const BRIDGE_TIERS: Record<string, 'ipc' | 'ipc-new'> = {
  'nolaAccount.command': 'ipc',
  'nolaAccount.onChanged': 'ipc',
  'nolaAccount.listSubscriberAvatars': 'ipc',
  'app.cancelLanguageModel': 'ipc',
  'app.releaseDirectModel': 'ipc',
    'app.agentWorkspace': 'ipc',
    'app.printDocumentText': 'ipc',
    'app.onBrowserSubtitles': 'ipc',
    'app.shareCaptions': 'ipc',
    'app.onShareChanged': 'ipc',
    'app.configureObs': 'ipc',
    'app.directModel': 'ipc',
  'app.streamLanguageModel': 'ipc',
  'app.resolveLanguageModelAudio': 'ipc',
  'app.onLanguageModelStream': 'ipc',
  'engine.listDevices': 'ipc',
  'engine.previewAudioInput': 'ipc',
  'engine.listResources': 'ipc',
  'engine.manageResource': 'ipc',
  'engine.startSession': 'ipc',
  'engine.prewarmModels': 'ipc',
  'engine.ensureEngineReady': 'ipc',
  'engine.stopSession': 'ipc',
  'engine.setPaused': 'ipc',
  'engine.getEngineState': 'ipc',
  'engine.getSessionSnapshot': 'ipc',
  'overlay.show': 'ipc',
  'overlay.hide': 'ipc',
  'overlay.close': 'ipc',
  'overlay.minimize': 'ipc',
  'overlay.resize': 'ipc',
  'overlay.setLocked': 'ipc',
  'settings.get': 'ipc',
  'settings.update': 'ipc',
  'settings.listInstalledFonts': 'ipc',
  'settings.setCaptionService': 'ipc',
  'storage.get': 'ipc',
  'storage.choose': 'ipc',
  'storage.restartApp': 'ipc',
  'meetings.list': 'ipc',
  'meetings.get': 'ipc',
  'meetings.read': 'ipc',
  'meetings.rename': 'ipc',
  'meetings.remove': 'ipc',
  'meetings.export': 'ipc',
  'meetings.search': 'ipc',
  'meetings.setMinutes': 'ipc',
  'meetings.draft': 'ipc',
  'meetings.edit': 'ipc',
  'meetings.saveConversation': 'ipc',
  'meetings.recognizeRecording': 'ipc',
  'meetings.importRecording': 'ipc',
  'meetings.waveform': 'ipc',
  'meetings.audioUrl': 'ipc',
  'diagnostics.get': 'ipc',
  'diagnostics.copy': 'ipc',
  'diagnostics.openLogs': 'ipc',
  'app.openMainPage': 'ipc',
  'app.isMainlandChina': 'ipc',
  'events.onMainPageRequested': 'ipc',
  'events.onMainErrorNotification': 'ipc',
  'events.onOverlayToastAction': 'ipc',
  'events.onDataMigrationProgress': 'ipc',
  'app.openDefaultBrowser': 'ipc',
  'app.installVirtualCable': 'ipc',
  'app.removeVirtualCable': 'ipc',
  'app.getVirtualCableDriverVersion': 'ipc',
  'app.notifyMainError': 'ipc',
  'app.previewOverlayToast': 'ipc',
  'app.dismissOverlayToast': 'ipc',
  'app.triggerOverlayToastAction': 'ipc',
  'app.checkLatestRelease': 'ipc',
  'app.listRecentReleases': 'ipc',
  'app.openReleasePage': 'ipc',
  'translation.hasCredential': 'ipc',
  'translation.setCredential': 'ipc',
  'events.onEngineEvent': 'ipc',
  'events.onSettingsChanged': 'ipc',
  'events.onOverlayRequest': 'ipc',
  'events.onOverlayLockChanged': 'ipc',
  'models.searchHuggingFace': 'ipc',
  'models.configureModel': 'ipc',
  'models.inspectHuggingFace': 'ipc',
  'models.getHuggingFaceModelCard': 'ipc',
  'models.installHuggingFaceModel': 'ipc',
  'feedback.submit': 'ipc-new',
  'meetingMode.snapshot': 'ipc',
  'meetingMode.start': 'ipc',
  'meetingMode.update': 'ipc',
  'meetingMode.stop': 'ipc',
  'meetingMode.setPaused': 'ipc',
  'meetingMode.onChanged': 'ipc',
  'screenTranslation.snapshot': 'ipc',
  'screenTranslation.sources': 'ipc',
  'screenTranslation.command': 'ipc',
  'screenTranslation.onChanged': 'ipc',
  'screenTranslation.windowBootstrap': 'ipc',
}

/**
 * The channel exists (it is listed in `BRIDGE_TIERS` above); what is missing is
 * a field in the main process's types. The renderer already bridges it with the
 * `ResourceRecordWithRate` intersection type.
 */
export const BRIDGE_MISSING_FIELDS: Record<string, string> = {
  'engine.listResources().bytesPerSecond': 'ResourceRecord',
}

/**
 * Where a UI method name differs from the desktop API method name, and what the
 * adapter has to do about it. Tiered `'ipc'` because the channel does exist;
 * the adaptation cost is what this table records.
 */
export const BRIDGE_ADAPTER_NOTES: Record<string, string> = {
  'engine.prewarmModels': 'bridge: prewarmModels() · engine:prewarm-models — 无参数，载荷由主进程从设置读出（引擎按 compute 键缓存已加载权重，调用方再传一份就会缓存不命中）；loading 态走事件通道，返回值只可能是 ready / failed',
  'engine.ensureEngineReady': 'bridge: ensureEngineReady() · engine:ensure-ready — 只拉起进程并握手，不加载权重，返回值是进程状态而不是「字幕可用」',
  'engine.setPaused': 'bridge: setSessionPaused(sessionId, paused) · engine:set-session-paused — IPC 确认或拒绝暂停状态变更',
  'engine.getEngineState': 'bridge: getEngineState() · engine:get-state — 只读，名字与语义都与主进程一致，适配器不做任何翻译（主进程那条处理器刻意不调 ensureReady，否则「问引擎在不在」会变成「启动引擎」）',
  'events.onEngineEvent':
    'bridge: onEngineEvent(listener) · engine:event — 载荷是 EngineChannelEvent（协议事件 ∪ 主进程发的 engineStateChanged）。适配器原样透传，**不做**类型筛除：把生命周期事件滤掉就等于把「引擎崩了」重新变回界面看不见，而它靠推断已经猜错过三次。状态机归 sessionStore（ENGINE_PROCESS_STATE_TO_UI）',
  'overlay.close': 'bridge: closeOverlay() · overlay:close（仅隐藏悬浮字幕，快速同传继续运行）',
  'overlay.minimize': 'bridge: minimizeOverlay() · overlay:minimize（真最小化到任务栏）',
  'meetings.remove': 'bridge: deleteMeeting(meetingId) · meeting:delete（bridge 上叫 remove：delete 是保留字）',
  'meetings.export': 'bridge: exportMeeting(meetingId, format) · meeting:export（返回写好的文件路径，不是文本）',
  'meetings.search': 'bridge: searchMeetings(query) · meeting:search',
  'meetings.recognizeRecording': 'bridge: recognizeMeeting(id, options) · meeting:recognize-recording',
  'meetings.importRecording': 'bridge: importRecording(file, options) · meeting:import-recording',
  'meetings.waveform': 'bridge: meetingWaveform(id) · meeting:waveform',
  'meetings.setMinutes': 'bridge: setMeetingMinutes(id, minutes, revision) · meeting:set-minutes',
  'meetings.draft': 'bridge: draftMeeting(binding, transcript) · meeting:draft',
  'meetings.edit': 'bridge: editMeeting(id, edit) · meeting:edit',
  'meetings.saveConversation': 'bridge: saveConversation(input) · meeting:conversation',
  'events.onOverlayRequest':
    'bridge: onOpenAppearance(listener) · app:appearance-requested — 载荷类型不同：主仓发 OverlayTargetPage，界面用 RouteId + 目标 hash；ipcBridge 负责映射',
  'overlay.setLocked': 'bridge: setOverlayLocked(locked) · overlay:set-locked — 会话级状态，不进设置文件；返回值是主进程当前生效的值',
  'events.onOverlayLockChanged': 'bridge: onOverlayLockChanged(listener) · overlay:locked-changed — 锁变化时向所有窗口广播，适配器原样透传布尔值',
  'models.searchHuggingFace':
    "bridge: searchHuggingFace(query, kind) · hub:search — kind 是界面词汇，'asr'→slot recognition、'mt'→slot translation，映射在主进程；返回值是 HubSearchResult 而不是 ResourceRecord[]，因为能不能装是引擎判定的，不是一条本地记录",
  'models.configureModel': 'bridge: configureModel(resourceId, configuration)',
  'models.inspectHuggingFace': 'bridge: inspectHuggingFace(repo) · hub:inspect（只读复查单个仓库，不注册不下载）',
  'models.installHuggingFaceModel':
    'bridge: installHuggingFaceModel(repo, slot?) · hub:install（返回的是注册后的 ResourceRecord，之后的进度/取消/卸载与内置模型同一条路）',
  'feedback.submit': 'NO CHANNEL — 主进程必须新增 app:feedback',
  'app.openDefaultBrowser': 'bridge: openDefaultBrowser() · app:open-default-browser — 不带 URL，适配器原样透传；选哪个浏览器是主进程读注册表决定的，不是这里，也不是渲染进程',
  'app.notifyMainError': 'bridge: notifyMainError(notification) · app:overlay-error — 悬浮字幕窗口发送通知，由主进程验证来源并显示在独立通知窗',
  'app.previewOverlayToast': 'bridge: previewOverlayToast(notification) · app:overlay-toast-preview — 仅开发构建的主窗口可触发独立通知窗预览',
  'app.dismissOverlayToast': 'bridge: dismissOverlayToast() · app:overlay-toast-dismissed — 独立通知窗关闭最后一条 Toast 时隐藏窗口',
  'app.triggerOverlayToastAction': 'bridge: triggerOverlayToastAction(actionId) · app:overlay-toast-action — 独立通知窗将有限操作转交给悬浮字幕',
  'events.onMainErrorNotification': 'bridge: onMainErrorNotification(listener) · app:main-error-notification — 独立通知窗订阅悬浮字幕相关通知',
  'events.onOverlayToastAction': 'bridge: onOverlayToastAction(listener) · app:overlay-toast-action — 悬浮字幕处理独立通知窗发来的操作',
  'events.onDataMigrationProgress': 'bridge: onDataMigrationProgress(listener) · app:data-migration-progress',
  'settings.setCaptionService':
    'bridge: setCaptionService(active) · browser:caption-service — 字幕服务闸门，不是 engine:prewarm-models 的加载态；返回 BrowserConnectionStatus 而非 boolean，页面挂载时用 browserConnection(\'status\') 读初值，两者读的是同一个字段 captionServiceActive',
}

/**
 * Flattens the engine's `state + phase` into the state the model list draws.
 * The engine reports `running` for anything in flight, so `phase` is what
 * separates "queued" from "verifying" — a distinction the list acts on, and one
 * that lives here rather than in five components.
 */
export function resourceStateOf(record: ResourceRecord): ResourceState {
  if (record.state === 'failed') return 'failed'
  if (record.state === 'paused') return 'paused'
  if (record.state === 'running') {
    if (record.phase === 'remove') return 'removing'
    if (record.phase === 'verify' || record.phase === 'install') return 'verifying'
    if (record.phase === 'resolve') return 'queued'
    return 'downloading'
  }
  return record.installed ? 'installed' : 'absent'
}
