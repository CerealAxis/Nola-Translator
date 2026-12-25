import type { RuntimeKind } from '../../shared/compute'
import type { ModelConfiguration } from '../../shared/model-capabilities'
import type { BrowserConnectionAction, BrowserConnectionStatus, BrowserKind } from '../../shared/browser'
import type { AppUpdateCheckResult, RecentReleaseFeed } from '../../shared/app-updates'
/**
 * The renderer's data-access interface: the method and type surface every
 * component reads through. The production implementation is `createIpcBridge()`,
 * which wraps `window.nolaTranslator`.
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
  HubInspectResult,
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
  documentDrafts?: import('../../shared/document-draft').DocumentDraftStorage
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
    startSession(config: SessionConfig, requestId?: string): Promise<SessionStartResult>
    cancelSessionStart(requestId: string): Promise<void>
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
    agentWorkspace?(action: import('../../shared/agent-workspace').WorkspaceAction): Promise<import('../../shared/agent-workspace').AgentWorkspaceSnapshot>
    printDocumentText?: import('../../shared/document-pdf').PrintDocumentText
    onBrowserSubtitles?: (cb: (input: import('../../shared/meeting-record').RecordInput) => void) => () => void
    shareCaptions?: import('../../shared/caption-sharing').CaptionSharing
    onShareChanged?: (cb: () => void) => () => void
    configureObs?: import('../../shared/obs-captions').ConfigureObs
    listCloudModels?(request: import('../../shared/cloud-model-tools').CloudModelListRequest): Promise<import('../../shared/cloud-model-tools').RemoteChatModel[]>
    chatGptPlan?(request: import('../../shared/chatgpt-plan').ChatGptPlanRequest): Promise<import('../../shared/chatgpt-plan').ChatGptPlanResult>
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
    getChangelogEntry?(url: string): Promise<string>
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
