import type { RuntimeKind } from './compute'
import type { ModelConfiguration } from './model-capabilities'
import type {
  AudioDevice,
  AudioPreviewSource,
  CaptionSegment,
  EngineEvent,
  EngineProcessState,
  HubInspectResult,
  HubSearchResult,
  MeetingMeta,
  ModelDownloadSource,
  PrewarmResult,
  ResourceRecord,
  ResourceSnapshot,
  SessionConfig,
} from './contracts'
import type { AppSettings, AppSettingsPatch, CredentialProvider } from './settings'
import type { ComputeSnapshot, RuntimeSnapshot } from './compute'
import type { BrowserConnectionAction, BrowserConnectionStatus, BrowserKind } from './browser'
import type { AppUpdateCheckResult, RecentReleaseFeed } from './app-updates'
import type { SupportErrorCode } from './error-catalog'

export const SYSTEM_TEXT_SCALE_CHANGED = 'app:system-text-scale-changed'

export type DiagnosticCopyContext = {
  supportCode?: SupportErrorCode
  /** Engine request ID, when the failing operation reached the engine. */
  correlationId?: string
}

export type SessionStartResult = { sessionId: string; meetingId: string | null }
/** A caption-related toast sent to the independent desktop notification surface. */
export type MainErrorNotification = {
  message: string
  description?: string
  type?: 'success' | 'info' | 'warning' | 'error' | 'loading'
  actionLabel?: string
  actionPage?: '#/model-gateway'
  actionId?: 'retry-session' | 'runtime-engine' | 'runtime-llama'
  duration?: number
}

/**
 * Where models are stored, plus one number measured from that folder.
 * `usedBytes` is optional and absent when the folder cannot be listed — 0 would read as "nothing is
 * stored here", and an invented figure is worse than none.
 */
export type ModelStorageInfo = {
  activePath: string
  configuredPath: string
  restartRequired: boolean
  /**
   * Bytes occupied by everything under `configuredPath`, walked recursively. Absent when the
   * folder itself could not be listed; a subtree that could not be read is skipped, so the figure
   * can sit slightly under the real total.
   */
  usedBytes?: number
}

/**
 * Engine lifecycle emitted by the **main process**, not by the engine. The renderer otherwise
 * cannot tell never-started from failed-to-start from died-mid-session.
 * `type` collides with no `EngineEvent` variant, so the union still narrows.
 */
export type EngineLifecycleEvent = {
  type: 'engineStateChanged'
  state: EngineProcessState
}

/**
 * Everything the renderer receives on the `engine:event` channel, including the main process's
 * own lifecycle events — the channel name and `onEngineEvent` predate that branch. Merged rather
 * than split because one pipe keeps ordering: the protocol handshake and the process-ready state
 * stay strictly ordered, which is what `startSession` used to infer from message order.
 */
export type EngineChannelEvent = EngineEvent | EngineLifecycleEvent | { type: 'transcriptSaveFailed' }

/** Pages the caption overlay can send the main window to. */
export type OverlayTargetPage = 'appearance' | 'captions' | 'resources' | 'translation' | 'torch' | 'llama' | 'crisp'

export type NolaTranslatorApi = {
  getDesktopAppearanceBoot(): import('./desktop-appearance').DesktopAppearanceBoot | null
  onSystemTextScaleChanged(listener: (scale: number) => void): () => void
  voices?: import('./tts/voice-library-api').VoiceLibraryApi
  desktopData?: import('./desktop-data').DesktopDataApi
  nolaAccount?: import('./nola-account').NolaAccountApi
  isMainlandChina?(): Promise<boolean>
  wordRules?: import('./word-rules').WordRulesBridge
  textProcessing?: import('./text-processing').TextProcessingBridge
  glossary?: import('./glossary').GlossaryBridge
  comic?: import('./comic').ComicBridge
  gameTranslation?: import('./game-translation').GameTranslationBridge
  video?: import('./video-translation').VideoBridge
  listComics?(): Promise<import('./comic').ComicProjectSummary[]>
  gateway?: import('./model-gateway').ModelGatewayApi
  activity?: import('./feature-activity').FeatureActivityApi
  meetingMode?: import('./meeting-mode').MeetingModeApi
  screenTranslation?: import('./screen-translation').ScreenTranslationBridge
  requestQuit?(): Promise<void>
  confirmQuit?(): Promise<void>
  onQuitRequested?(callback: () => void): () => void
  cancelLanguageModel?(id: string): Promise<void>
  releaseDirectModel?(): Promise<void>
  agentWorkspace?(action: import('./agent-workspace').WorkspaceAction): Promise<import('./agent-workspace').AgentWorkspaceSnapshot>
  printDocumentText?: import('./document-pdf').PrintDocumentText
  onBrowserSubtitles?: (cb: (input: import('./meeting-record').RecordInput) => void) => () => void
  shareCaptions?: import('./caption-sharing').CaptionSharing
  onShareChanged?: (cb: () => void) => () => void
  configureObs?: import('./obs-captions').ConfigureObs
  directModel?(request: import('./agent-workspace').DirectModelRequest, inspect?: boolean): Promise<import('./agent-workspace').DirectModelResult>
  listCloudModels?(request: import('./cloud-model-tools').CloudModelListRequest): Promise<import('./cloud-model-tools').RemoteChatModel[]>
  probeCloudModel?(request: import('./cloud-model-tools').CloudModelProbeRequest): Promise<{ audio?: string }>
  chatGptPlan?(request: import('./chatgpt-plan').ChatGptPlanRequest): Promise<import('./chatgpt-plan').ChatGptPlanResult>
  streamLanguageModel?(request: import('./language-model').LanguageModelStreamRequest): Promise<void>
  resolveLanguageModelAudio?(result: import('./language-model').LanguageModelAudioResult): Promise<void>
  onLanguageModelStream?(callback: (event: import('./language-model').LanguageModelStreamEvent) => void): () => void
  offline?: import('./offline').OfflineApi
  openOverlayMenu(request: import('./overlay-menu').OverlayMenuRequest): Promise<void>
  presentOverlayMenu(id: number): Promise<void>
  closeOverlayMenu(id: number): Promise<void>
  onOverlayMenuChanged(listener: (menu: import('./overlay-menu').OverlayMenuPresentation | null) => void): () => void
  requiresPortal?: boolean
  runtimeTarget?: string
  macOSMajor?: number
  isWindows: boolean
  minimizeMainWindow(): Promise<void>
  toggleMainWindowMaximize(): Promise<boolean>
  isMainWindowMaximized(): Promise<boolean>
  closeMainWindow(): Promise<void>
  onMainWindowMaximizedChanged(listener: (maximized: boolean) => void): () => void
  openRuntimeSettings(component: 'engine' | 'llama' | 'crisp'): Promise<void>
  browserConnection?(action: BrowserConnectionAction, enabled?: boolean, browser?: BrowserKind): Promise<BrowserConnectionStatus>
  listDevices(): Promise<AudioDevice[]>
  previewAudioInput(source: AudioPreviewSource, id: string): Promise<void>
  stopAudioInputPreview(id: string): Promise<void>
  onAudioInputLevel(callback: (id: string, level: number) => void): () => void
  listComputeDevices(): Promise<ComputeSnapshot>
  getRuntimes(): Promise<RuntimeSnapshot>
  prepareRuntimes(components?: readonly RuntimeKind[]): Promise<RuntimeSnapshot>
  installRuntime(id: string, repair?: boolean): Promise<void>
  uninstallRuntime(kind: RuntimeKind): Promise<void>
  importRuntime(): Promise<boolean>
  cancelRuntimeInstall(): Promise<void>
  listResources(): Promise<ResourceSnapshot>
  manageResource(resourceId: string, action: 'install' | 'remove' | 'cancel' | 'pause' | 'resume', source?: ModelDownloadSource): Promise<ResourceRecord>
  /**
   * Search Hugging Face for candidate models. Filters published PyTorch/GGUF weights from one
   * metadata response; the category narrows the server query, while README reads and runtime
   * installation checks stay off this path.
   */
  searchHuggingFace(query: string, kind: 'all' | 'asr' | 'mt' | 'quant', cursor?: string): Promise<HubSearchResult>
  /** What one repo declares about itself, and whether the engine can run it. Read-only. */
  inspectHuggingFace(repo: string): Promise<HubInspectResult>
  /** A plain text excerpt from the repository's README, fetched separately from search. */
  getHuggingFaceModelCard(repo: string, revision?: string): Promise<string>
  /**
   * Judge a repo, register it, and start its download. The engine judges compatibility *before*
   * transferring anything, so a rejection here is the compatibility reason, not a partial download.
   */
  installHuggingFaceModel(
    repo: string,
    slot?: 'recognition' | 'translation',
    source?: ModelDownloadSource,
  ): Promise<ResourceRecord>
  configureModel(resourceId: string, configuration: ModelConfiguration): Promise<ResourceRecord>
  startSession(config: SessionConfig): Promise<SessionStartResult>
  /**
   * Loads the configured recognition and translation weights and answers when they are resident,
   * which is what "enable captions" means. Preparation reserves the models without opening
   * an audio session; a browser session opened afterwards reuses these weights.
   * A refusal arrives as `state: 'failed'` with the engine's own `code`, never as a thrown error,
   * so the UI can tell a missing model from a language the model does not cover.
   */
  prewarmModels(): Promise<PrewarmResult>
  /**
   * Starts the engine process and completes the handshake. Weights are *not* loaded — the process
   * is up and its devices can be listed. Distinct from `getEngineState`, which starts nothing.
   */
  ensureEngineReady(): Promise<EngineProcessState>
  stopSession(sessionId: string): Promise<void>
  setSessionPaused(sessionId: string, paused: boolean): Promise<void>
  setSpeechRate(rate: number): void
  controlSpeech(sessionId: string, action: 'live' | 'language' | 'mute', language?: string): Promise<void>
  resolvePlayback(sessionId: string, jobId: string, action: 'retry' | 'skip'): Promise<void>
  onEngineEvent(listener: (event: EngineChannelEvent) => void): () => void
  /**
   * The engine subprocess's current state. Read-only, and never starts the engine — asking whether
   * it is up must not itself be a reason to start it. Pairs with `onEngineEvent`: that channel
   * gives changes, this gives the level. Subscribe, then read once, or an engine that was already
   * up emits nothing at all.
   */
  getEngineState(): Promise<EngineProcessState>
  getSessionSnapshot?(): Promise<import('./session-reader').SessionReaderSnapshot | null>
  /** False is a browser-caption service conflict; the window was not shown. */
  openMainPage(path: string): Promise<void>
  onMainPageRequested?(listener: (path: string) => void): () => void
  onDataMigrationProgress?(listener: (percent: number) => void): () => void
  onMainErrorNotification?(listener: (notification: MainErrorNotification) => void): () => void
  showOverlay(mode?: 'standalone' | 'workspace'): Promise<boolean>
  hideOverlay(): Promise<void>
  getOverlayVisibility(): Promise<boolean>
  /** Hides the floating captions window without stopping the active session. */
  closeOverlay(): Promise<void>
  minimizeOverlay(): Promise<void>
  resizeOverlay(width: number, height: number): Promise<void>
  /**
   * The caption lock is session state: the main process holds it for the window flags and returns
   * the value now in force, so a caller never has to guess what the lock is after a race.
   */
  setOverlayLocked(locked: boolean): Promise<boolean>
  onOverlayLockChanged(listener: (locked: boolean) => void): () => void
  onOverlayVisibilityChanged(listener: (visible: boolean) => void): () => void
  openAppearance(page?: OverlayTargetPage): Promise<void>
  onOpenAppearance(listener: (page: OverlayTargetPage) => void): () => void
  getSettings(): Promise<AppSettings>
  listInstalledFonts?(): Promise<string[]>
  getModelStorage(): Promise<ModelStorageInfo>
  chooseModelStorageDirectory(): Promise<ModelStorageInfo | null>
  restartApp(): Promise<void>
  updateSettings(patch: AppSettingsPatch): Promise<AppSettings>
  onSettingsChanged(listener: (settings: AppSettings) => void): () => void
  listMeetings(): Promise<MeetingMeta[]>
  searchMeetings?(query: string): Promise<import('./meeting-record').RecordHit[]>
  setMeetingMinutes?(id: string, minutes: import('./meeting-record').MeetingMinutes, revision: number): Promise<MeetingMeta>
  draftMeeting?(binding: string, transcript: string): Promise<string>
  editMeeting?(meetingId: string, edit: import('./meeting-record').RecordEdit): Promise<MeetingMeta>
  saveConversation?(input: import('./meeting-record').RecordInput): Promise<MeetingMeta>
  getMeeting(meetingId: string): Promise<MeetingMeta | null>
  readMeeting(meetingId: string): Promise<CaptionSegment[]>
  renameMeeting(meetingId: string, title: string): Promise<MeetingMeta>
  /** An empty string clears the note. */
  setMeetingNotes(meetingId: string, notes: string): Promise<MeetingMeta>
  deleteMeeting(meetingId: string): Promise<boolean>
  exportMeeting(meetingId: string, format: 'txt' | 'srt' | 'vtt' | 'md', options?: import('./meeting-record').RecordExport | { document: 'minutes' | 'transcript'; content: string }): Promise<string | null>
  recognizeMeeting?(id: string, options: import('./contracts').MeetingRecognition): Promise<MeetingMeta>
  importRecording?(file: File, options: import('./contracts').RecordingImport): Promise<MeetingMeta>
  meetingWaveform?(id: string): Promise<number[]>
  getMeetingAudioUrl(meetingId: string): Promise<string | null>
  getDiagnostics(): Promise<Record<string, string | number>>
  copyDiagnostics(context?: DiagnosticCopyContext): Promise<void>
  openLogs(): Promise<void>
  hasTranslationCredential(provider: CredentialProvider): Promise<boolean>
  setTranslationCredential(provider: CredentialProvider, value: string): Promise<void>
  /**
   * Opens or closes the desktop's caption-service gate, and answers with the connection
   * status as it stands afterwards. The status is the return value rather than a bare
   * boolean so a caller paints the value that is actually in force — another window may
   * have moved it since this page mounted.
   */
  setCaptionService(active: boolean): Promise<BrowserConnectionStatus>
  /**
   * Opens the user's default browser with no URL. `shell.openExternal` needs a protocol URL, so the
   * main process resolves the registered handler itself; see `open-default-browser.ts`.
   */
  openDefaultBrowser(): Promise<void>
  removeVirtualCable?(): Promise<void>
  installVirtualCable?(): Promise<'closed' | 'cancelled'>
  getVirtualCableDriverVersion?(): Promise<string | null>
  notifyMainError?(notification: MainErrorNotification): void
  previewOverlayToast?(notification: MainErrorNotification): void
  dismissOverlayToast?(): void
  triggerOverlayToastAction?(actionId: MainErrorNotification['actionId']): void
  onOverlayToastAction?(listener: (actionId: NonNullable<MainErrorNotification['actionId']>) => void): () => void
  checkLatestRelease(force?: boolean): Promise<AppUpdateCheckResult>
  listRecentReleases?(): Promise<RecentReleaseFeed>
  openReleasePage(url: string): Promise<void>
}
