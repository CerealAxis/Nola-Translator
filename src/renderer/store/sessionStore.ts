/**
 * Live session state machine: `idle | starting | running | paused | stopping | error`.
 *
 * `engineStatus` is only ever observed, never inferred. A failed stop keeps its
 * session id until a retry confirms that the engine ended the session.
 */

import { DEFAULT_SETTINGS } from '@/bridge'
import type { NolaBridge } from '@/bridge'
import type {
  CaptionSegment,
  EngineChannelEvent,
  EngineEvent,
  EngineProcessState,
  SessionConfig,
  SessionStatus,
} from '@/bridge'
import { createStore } from './createStore'
import type { MeetingModeSnapshot } from '../../shared/meeting-mode'
import { supportErrorCodeForCause } from '../../shared/error-catalog'
import { isSessionAlreadyRunningError } from '../../shared/ipc-error'
import { configurationOf, recognitionLanguages } from '../../shared/model-capabilities'
import { normalizeLanguage } from '../../shared/languages'
import { resolveSessionModelBindings } from '../../shared/model-gateway'

/** Cap on finalized segments. Two to three hours of speech fits, and memory stays bounded. */
export const MAX_FINALIZED_SEGMENTS = 2048
/** Interim coalescing window. The engine revises every 100-200ms, so 60ms collapses a burst into one render. */
const INTERIM_BATCH_MS = 60
const TICK_MS = 1000

export interface MissingResource {
  resourceId: string
  name: string
  kind: 'recognition' | 'translation'
}

export class UnsupportedRecognitionLanguageError extends Error {
  readonly code = 'UNSUPPORTED_RECOGNITION_LANGUAGE'
  constructor(readonly language: string) { super(`不支持此语言：${language}`) }
}

export function unsupportedRecognitionLanguageOf(error: unknown): string | null {
  return error instanceof UnsupportedRecognitionLanguageError ? error.language : null
}

/**
 * Engine process state as the main process measures it. `recovering` vs `failed`
 * is only whether the main process has retries left; `idle` is not a fault.
 * `booting` is the first seconds of a launch: store init calls `listResources`,
 * and that is what starts the engine.
 */
export type EngineStatus = 'idle' | 'booting' | 'ready' | 'recovering' | 'failed'

/**
 * The only `EngineProcessState` -> `EngineStatus` mapping, written exhaustively
 * so a sixth state fails to compile instead of falling through to `?? 'idle'`.
 * `stopping` maps to `idle`, not `booting`: a closing engine is already unusable.
 * Ending a session does not stop the engine process, so `idle` is not a stall.
 */
const ENGINE_PROCESS_STATE_TO_UI: Record<EngineProcessState, EngineStatus> = {
  stopped: 'idle',
  starting: 'booting',
  ready: 'ready',
  stopping: 'idle',
  recovering: 'recovering',
  failed: 'failed',
}


export interface SessionState {
  liveConfig?: SessionConfig
  captionsEnabled?: boolean
  interrupted?: boolean
  inputAt?: number
  soundAt?: number
  captionAt?: number
  playingSegment?: string
  backlogMs?: number
  speechMuted?: boolean
  meeting?: MeetingModeSnapshot
  speakerEdits?: {
    sessionId: string
    rows: Map<string, Pick<CaptionSegment, 'speakerId' | 'speakerName' | 'speakerNumber'>>
  }
  status: SessionStatus
  pausePending: boolean
  playbackPhase?: 'waiting' | 'synthesizing' | 'playing' | 'idle' | 'failed'
  waitingSpeechCount?: number
  playbackJob?: { jobId: string; state: 'failed' | 'unknown' }
  sessionId: string | null
  meetingId: string | null
  startedAtMs: number | null
  /** Timer reading. Frozen while paused, resumes from the frozen point. */
  elapsedMs: number
  /**
   * The concrete engine reason, shown with translated actions and included in diagnostics.
   */
  error: string | null
  /** UPPER_SNAKE code; the UI looks its copy up by this. */
  errorCode: string | null
  /** Engine request identifier that lets support find the matching launch-log event. */
  errorRequestId: string | null
  /** Missing model caught by preflight, so the UI can offer "install now". */
  missing: MissingResource | null
  /**
   * Process-level state, keeping "never started", "cannot start" and
   * "reconnecting" apart. Observed, never inferred.
   */
  engineStatus: EngineStatus
  engineVersion: string | null
  /** Finalized segments, ascending by startedAtMs, capped at MAX_FINALIZED_SEGMENTS. */
  segments: readonly CaptionSegment[]
  /** Current unconfirmed segment. At most one, because the engine revises the last line. */
  interim: CaptionSegment | null
}

const initialState: SessionState = {
  status: 'idle',
  pausePending: false,
  sessionId: null,
  meetingId: null,
  startedAtMs: null,
  elapsedMs: 0,
  error: null,
  errorCode: null,
  errorRequestId: null,
  missing: null,
  engineStatus: 'idle',
  engineVersion: null,
  segments: [],
  interim: null,
}

export const sessionStore = createStore<SessionState>(initialState)

let bridge: NolaBridge | null = null
let pendingStart: { id: string; cancelled: boolean; sent: boolean } | undefined
let unsubscribe: (() => void) | null = null
let unsubscribeMeeting: (() => void) | null = null
let attachmentVersion = 0

/**
* Whether an `engineStateChanged` has arrived since the last attach.
*
* `getEngineState()` is a round trip, and the state can change while it is in
* flight — as an event, which overtakes the reply — so the edge wins.
*/
let engineStateSeen = false

let tickTimer: ReturnType<typeof setInterval> | null = null
let interimTimer: ReturnType<typeof setTimeout> | null = null
let pendingInterim: CaptionSegment | null = null
/** Ticker pause ledger. */
let pausedAtMs: number | null = null
let pausedTotalMs = 0

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCodeOf(error: unknown): string {
  if (isSessionAlreadyRunningError(error)) return 'SESSION_ALREADY_RUNNING'
  if (typeof error === 'object' && error !== null && 'engineCode' in error && typeof error.engineCode === 'string') {
    return error.engineCode.toUpperCase()
  }
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code.toUpperCase()
  }
  const message = errorMessage(error)
  if (/(?:^|:\s*)sessionNotRunning$/.test(message)) return 'SESSIONNOTRUNNING'
  if (/^[A-Z][A-Z0-9_]{2,63}$/.test(message)) return message
  if (/^[a-z][a-zA-Z0-9_]{2,63}$/.test(message) && supportErrorCodeForCause(message) !== 'ERR-999') {
    return message.toUpperCase()
  }
  const match = /([a-zA-Z_]+)[:：]/.exec(message)
  return match ? match[1].toUpperCase() : 'SESSION_ERROR'
}

function errorRequestIdOf(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'correlationId' in error && typeof error.correlationId === 'string') {
    return error.correlationId
  }
  return typeof error === 'object' && error !== null && 'requestId' in error && typeof error.requestId === 'string'
    ? error.requestId
    : null
}

/**
 * Engine `status` code -> `SessionStatus`, the only place this mapping happens
 * (`ipcBridge` forwards `EngineEvent` untouched). `ready` maps to `undefined`:
 * it is the engine-level handshake, which `engineStatus` already reports. The
 * engine emits only `listening` / `idle` / `paused` today.
 */
const ENGINE_STATUS_TO_UI: Record<Extract<EngineEvent, { type: 'status' }>['code'], SessionStatus | undefined> = {
  idle: 'idle',
  starting: 'starting',
  ready: undefined,
  listening: 'running',
  paused: 'paused',
  stopping: 'stopping',
}

/**
 * Error code for `state === 'error'` when the engine process is gone.
 */
export const ENGINE_LOST_CODE = 'ENGINE_LOST'

/**
* Writes `engineStatus` from the main process's measured state
* (`engineStateChanged`, or the `getEngineState()` read at attach time), and
* finalises a lost engine here so both entry points pass through one place.
*/
function applyEngineState(state: EngineProcessState): void {
  const engineStatus = ENGINE_PROCESS_STATE_TO_UI[state]
  sessionStore.setState({ engineStatus })
  if (engineStatus === 'recovering' || engineStatus === 'failed') abandonSessionOnEngineLoss()
}

/**
* The engine process is gone while this window still holds a session. A restart
* is a *new* process with no session, recording or loaded weights, so remaining
* retries change nothing: the engine may heal, this session will not. Teardown
* matches `sessionStopped` except the verdict, `error` + `ENGINE_LOST`.
*/
function abandonSessionOnEngineLoss(): void {
  const { sessionId } = sessionStore.getState()
  // No session here: the main window is idle, the overlay has not adopted `sessionStarted`, or teardown ran.
  if (sessionId === null) return
  stopTicker()
  pausedAtMs = null
  pausedTotalMs = 0
  // The caption stream is dead with the engine; keeping it would freeze the last line on screen.
  clearSessionTranscript()
  sessionStore.setState({
    status: 'error',
    // Diagnostic only: exit code and signal live in the main process, not on this edge.
    error: '本地引擎进程已退出',
    errorCode: ENGINE_LOST_CODE,
    interrupted: true,
    errorRequestId: null,
    sessionId: null,
    meetingId: null,
    startedAtMs: null,
    elapsedMs: elapsedNow(),
  })
}

/**
 * The resource `SessionConfig` needs but the snapshot lacks; null means it can
 * start. Runs before `startSession`, so an unfinished config is never reported as
 * a broken engine. Only `local` is preflighted, and `translationModelId` alone
 * decides which local model is required.
 */
export function findMissingResource(
  snapshot: { readonly resources: readonly { resourceId: string; name: string; installed: boolean; kind?: string }[]; storagePath?: string },
  config: SessionConfig,
): MissingResource | null {
  return findMissingSessionResource(snapshot, resolveSessionModelBindings(config))
}

function findMissingSessionResource(snapshot: Parameters<typeof findMissingResource>[0], config: SessionConfig): MissingResource | null {
  if (config.s2sModel) return null
  // No target language, or not a local provider: no local model to preflight.
  const translationResourceId = config.targetLanguages.length === 0 || config.translationProvider !== 'local' && config.fallbackTranslationProvider !== 'local'
    ? null
    : config.translationModelId?.trim() || DEFAULT_SETTINGS.translation.localModelId
  const requiredIds = [...((config.recognitionProvider ?? 'local') === 'local' ? [config.recognitionModelId] : []), ...(translationResourceId ? [translationResourceId] : [])]

  for (const id of requiredIds) {
    const record = id ? snapshot.resources.find((item) => item.resourceId === id) : undefined
    if (!record?.installed) {
      return { resourceId: record?.resourceId ?? id ?? '', name: record?.name ?? '', kind: record?.kind === 'translationModel' || translationResourceId === id ? 'translation' : 'recognition' }
    }
  }
  return null
}

function elapsedNow(): number {
  const { startedAtMs, elapsedMs } = sessionStore.getState()
  if (startedAtMs === null) return elapsedMs
  if (pausedAtMs !== null) return pausedAtMs - startedAtMs - pausedTotalMs
  return Date.now() - startedAtMs - pausedTotalMs
}

function startTicker(): void {
  stopTicker()
  tickTimer = setInterval(() => {
    // Only while running: a paused or stopping session has had its interval removed.
    if (sessionStore.getState().status !== 'running') return
    sessionStore.setState({ elapsedMs: elapsedNow() })
  }, TICK_MS)
}

function stopTicker(): void {
  if (tickTimer !== null) {
    clearInterval(tickTimer)
    tickTimer = null
  }
}

/** Interim batching: only the last revision within 60ms is rendered. Later revisions overwrite the interim line, so dropping intermediates loses nothing. */
function scheduleInterim(segment: CaptionSegment): void {
  if (pendingInterim?.segmentId === segment.segmentId && pendingInterim.revision >= segment.revision) return
  pendingInterim = segment
  if (interimTimer !== null) clearTimeout(interimTimer)
  interimTimer = setTimeout(() => {
    interimTimer = null
    pendingInterim = null
    sessionStore.setState(state => {
      if (state.segments.some(item => item.segmentId === segment.segmentId && item.revision >= segment.revision)
          || state.interim?.segmentId === segment.segmentId && state.interim.revision >= segment.revision) return state
      return { interim: segment }
    })
  }, INTERIM_BATCH_MS)
}

function appendFinal(segment: CaptionSegment): void {
  sessionStore.setState((state) => {
    const index = state.segments.findIndex(item => item.segmentId === segment.segmentId)
    const previous = state.segments[index]
    // The engine sometimes resends a segment; a lower revision must not roll back a finalized one.
    if (previous && previous.revision > segment.revision) {
      // The finalized revision still supersedes the interim revision of the same
      // segment, so that one goes too. Leaving it behind would draw the segment
      // twice: the final line and the longer interim accumulation of it.
      return state.interim?.segmentId === segment.segmentId ? { ...state, interim: null } : state
    }

    const next = [...state.segments]
    if (index < 0) next.push(segment)
    else next[index] = segment
    if (!previous || previous.startedAtMs !== segment.startedAtMs) {
      next.sort((left, right) => left.startedAtMs - right.startedAtMs)
    }
    // Over the cap, drop the oldest: finalized segments are only trimmed from the head.
    const capped = next.length > MAX_FINALIZED_SEGMENTS
      ? next.slice(next.length - MAX_FINALIZED_SEGMENTS)
      : next

    return {
      segments: capped,
      interim: state.interim?.segmentId === segment.segmentId ? null : state.interim,
    }
  })
}

/**
 * Starts a session. Preflight runs first: a missing model is refused with
 * `missing` exposed for the UI. A second call while `starting` is rejected so
 * the engine never receives two starts.
 */
export async function startSession(config: SessionConfig): Promise<void> {
  if (!bridge) throw new Error('initStores 还没注入 bridge')
  const { status, sessionId } = sessionStore.getState()
  if (status === 'error' && sessionId !== null) throw new Error('上一次会话还没收尾')
  if (status === 'starting' || status === 'stopping') {
    throw new Error('上一次会话还没收尾')
  }
  if (status === 'running' || status === 'paused') {
    throw new Error('已有会话在运行')
  }

  // This is an advisory preflight; the main process owns the final session mutex.
  // A temporary browser-status IPC failure must not silently block desktop startup.
  const captionStatus = await Promise.resolve(bridge.settings?.browserConnection?.('status')).catch(() => undefined)
  if (captionStatus?.captionServiceActive || captionStatus?.sessionStarting) {
    sessionStore.setState({ status: 'idle', error: null, errorCode: null, errorRequestId: null })
    throw new Error('SESSION_ALREADY_RUNNING')
  }
  // Another press can arrive while the read-only reservation query is in flight.
  if (!['idle', 'error'].includes(sessionStore.getState().status)) throw new Error('上一次会话还没收尾')

  const attempt = { id: crypto.randomUUID(), cancelled: false, sent: false }
  pendingStart = attempt
  sessionStore.setState({ status: 'starting', pausePending: false, error: null, errorCode: null, errorRequestId: null, missing: null })
  try {
    await startPendingSession(bridge, config, attempt)
  } finally {
    if (pendingStart === attempt) {
      pendingStart = undefined
      if (attempt.cancelled && sessionStore.getState().sessionId === null) sessionStore.setState({ status: 'idle' })
    }
  }
}

async function startPendingSession(currentBridge: NolaBridge, config: SessionConfig, attempt: NonNullable<typeof pendingStart>) {
  // Preflight stays outside the try: its failure means no session started, not an engine fault.
  let missing: MissingResource | null
  try {
    const snapshot = await currentBridge.engine.listResources()
    if (attempt.cancelled) return
    let effectiveConfig = resolveSessionModelBindings(config)
    if (!effectiveConfig.s2sModel && (effectiveConfig.recognitionProvider ?? 'local') === 'local') {
      const model = snapshot.resources.find(item => item.resourceId === effectiveConfig.recognitionModelId)
      const capability = configurationOf(model)
      if (capability?.slot === 'recognition') {
        const supported = recognitionLanguages(model)
        const selected = normalizeLanguage(config.sourceLanguage)
        if (!supported.map(normalizeLanguage).includes(selected)) {
          if (capability.supportsAutoDetection) effectiveConfig = { ...effectiveConfig, sourceLanguage: 'auto' }
          else {
            sessionStore.setState({ status: 'idle', error: null, errorCode: null, errorRequestId: null })
            throw new UnsupportedRecognitionLanguageError(config.sourceLanguage)
          }
        }
      }
    }
    missing = findMissingSessionResource(snapshot, effectiveConfig)
    config = effectiveConfig
  } catch (error) {
    if (attempt.cancelled) return
    if (error instanceof UnsupportedRecognitionLanguageError) {
      sessionStore.setState({ status: 'idle', error: null, errorCode: null, errorRequestId: null })
      throw error
    }
    /*
     * Not even the resource list. The main process sets `failed` and forwards
     * `engineStateChanged` before it throws, so any engine verdict has already
     * landed in `engineStatus`; what arrives here is this call's own failure.
     */
    sessionStore.setState({
      status: 'error',
      error: errorMessage(error),
      errorCode: errorCodeOf(error),
      errorRequestId: errorRequestIdOf(error),
    })
    throw error
  }
  if (missing) {
    // Back to `idle`; the UI drives the install from `missing`.
    sessionStore.setState({ status: 'idle', missing, errorCode: 'MODEL_MISSING', errorRequestId: null })
    throw new Error(`缺少模型：${missing.name}`)
  }

  try {
    attempt.sent = true
    const started = await currentBridge.engine.startSession(config, attempt.id)
    if (attempt.cancelled) {
      await currentBridge.engine.stopSession(started.sessionId).catch(() => {})
      return
    }
    pausedAtMs = null
    pausedTotalMs = 0
    sessionStore.setState({
      status: 'running',
      sessionId: started.sessionId,
      liveConfig: config, captionsEnabled: config.captionsEnabled, interrupted: false, inputAt: undefined, soundAt: undefined,
      captionAt: undefined, playingSegment: undefined, backlogMs: 0, speechMuted: false,
      meetingId: started.meetingId,
      startedAtMs: Date.now(),
      elapsedMs: 0,
      segments: [],
      interim: null,
      error: null,
      errorCode: null,
      errorRequestId: null,
    })
    startTicker()
  } catch (error) {
    if (attempt.cancelled) return
    // The session's own failure (bad config, one already running); `engineStatus` is left alone.
    const conflict = isSessionAlreadyRunningError(error)
    sessionStore.setState({
      status: conflict ? 'idle' : 'error',
      error: conflict ? null : errorMessage(error),
      errorCode: conflict ? null : errorCodeOf(error),
      errorRequestId: conflict ? null : errorRequestIdOf(error),
    })
    throw error
  }
}

/**
 * Keep the id after an uncertain stop failure so the user can retry; a confirmed
 * `sessionNotRunning` response clears it on the next attempt.
 */
export async function stopSession(): Promise<void> {
  if (!bridge) throw new Error('initStores 还没注入 bridge')
  const { sessionId, status } = sessionStore.getState()
  if (sessionId === null) {
    if (pendingStart) {
      if (pendingStart.cancelled) return
      pendingStart.cancelled = true
      sessionStore.setState({ status: 'stopping' })
      if (pendingStart.sent) await bridge.engine.cancelSessionStart(pendingStart.id)
      return
    }
    sessionStore.setState({ status: 'idle' })
    return
  }
  if (status === 'stopping') throw new Error('正在结束中')
  const version = attachmentVersion
  const current = () => version === attachmentVersion && sessionStore.getState().sessionId === sessionId
  sessionStore.setState({ status: 'stopping', error: null, errorCode: null, errorRequestId: null })
  let ended = false
  try {
    await bridge.engine.stopSession(sessionId)
    ended = true
    if (current()) sessionStore.setState({ status: 'idle', error: null, errorCode: null, errorRequestId: null })
  } catch (error) {
    if (!current()) throw error
    // Keep `ENGINE_LOST`: that edge told the truth, and a code guessed from the text inverts it.
    const engineLost = sessionStore.getState().errorCode === ENGINE_LOST_CODE
    const errorCode = engineLost ? ENGINE_LOST_CODE : errorCodeOf(error)
    ended = engineLost || errorCode === 'SESSIONNOTRUNNING'
    const priorErrorRequestId = sessionStore.getState().errorRequestId
    sessionStore.setState({
      status: 'error',
      error: errorMessage(error),
      errorCode,
      errorRequestId: errorRequestIdOf(error) ?? (engineLost ? priorErrorRequestId : null),
      elapsedMs: elapsedNow(),
    })
    throw error
  } finally {
    if (current()) {
      stopTicker()
      pausedAtMs = null
      pausedTotalMs = 0
      if (ended) {
        clearSessionTranscript()
        sessionStore.setState({ sessionId: null, meetingId: null, startedAtMs: null })
      }
    }
  }
}

export async function resolvePlayback(jobId: string, action: 'retry' | 'skip'): Promise<void> {
  const { sessionId, playbackJob } = sessionStore.getState()
  if (!sessionId || playbackJob?.jobId !== jobId) throw new Error('playbackActionUnavailable')
  if (action === 'retry' && playbackJob.state !== 'failed') throw new Error('playbackActionUnavailable')
  if (!bridge) throw new Error('bridgeNotReady')
  if (!bridge.engine.resolvePlayback) throw new Error('playbackActionUnavailable')
  await bridge.engine.resolvePlayback(sessionId, jobId, action)
}

async function setSessionPaused(paused: boolean): Promise<void> {
  const { status, sessionId, pausePending } = sessionStore.getState()
  const expected = paused ? 'running' : 'paused'
  if (status !== expected || sessionId === null || pausePending) return
  if (!bridge) throw new Error('bridgeNotReady')
  const version = attachmentVersion
  sessionStore.setState({ pausePending: true })
  try {
    await bridge.engine.setPaused(sessionId, paused)
    const current = sessionStore.getState()
    // A stop or authoritative status event may overtake the IPC acknowledgement.
    if (version !== attachmentVersion || current.sessionId !== sessionId || current.status !== expected) return
    if (paused) {
      pausedAtMs = Date.now()
      sessionStore.setState({ status: 'paused', elapsedMs: elapsedNow() })
      stopTicker()
    } else {
      if (pausedAtMs !== null) pausedTotalMs += Date.now() - pausedAtMs
      pausedAtMs = null
      sessionStore.setState({ status: 'running' })
      startTicker()
    }
  } finally {
    if (version === attachmentVersion && sessionStore.getState().sessionId === sessionId) sessionStore.setState({ pausePending: false })
  }
}

export function pauseSession(): Promise<void> { return setSessionPaused(true) }
export function resumeSession(): Promise<void> { return setSessionPaused(false) }

export function resetSessionError(): void {
  if (sessionStore.getState().status !== 'error') return
  if (sessionStore.getState().sessionId !== null) {
    sessionStore.setState({ status: 'running', error: null, errorCode: null, errorRequestId: null })
    startTicker()
    return
  }
  // `engineStatus` stays untouched: the guide's own ENG-001 alert owns it, and only the main process clears it.
  sessionStore.setState({ status: 'idle', error: null, errorCode: null, errorRequestId: null })
}

/**
 * Clear this session's live captions. Every teardown path calls it: the
 * `stopSession` `finally`, `sessionStopped`, and `abandonSessionOnEngineLoss`.
 * Keeping them is not harmless — `CaptionTrack` is keyed on `sessionId ?? 'idle'`,
 * so a null id remounts it and redraws the last line.
 */
export function clearSessionTranscript(): void {
  if (interimTimer !== null) {
    clearTimeout(interimTimer)
    interimTimer = null
  }
  pendingInterim = null
  sessionStore.setState({ segments: [], interim: null, pausePending: false })
}
export function attachSessionStore(next: NolaBridge): void {
  const version = ++attachmentVersion
  bridge = next
  unsubscribeMeeting?.()
  let meetingChanged = false
  unsubscribeMeeting = next.meetingMode?.onChanged(meeting => {
    meetingChanged = true
    sessionStore.setState({ meeting })
  }) ?? null
  void next.meetingMode?.snapshot().then(meeting => {
    if (bridge === next && !meetingChanged) sessionStore.setState({ meeting })
  }).catch(() => undefined)
  unsubscribe?.()
  let hydrating = !!next.engine.getSessionSnapshot
  const buffered: EngineChannelEvent[] = []
  const applyEvent = (event: EngineChannelEvent) => {
    switch (event.type) {
      case 'engineStateChanged':
        // The edge has been seen, so the initial read below must not overwrite it.
        engineStateSeen = true
        applyEngineState(event.state)
        break
      case 'ready':
        /*
         * Only `engineVersion` is read here — engine-reported data available
         * nowhere else. A successful handshake is not evidence for
         * `engineStatus`: the process may already have died, which is why that
         * field comes from `engineStateChanged` instead.
         */
        sessionStore.setState({ engineVersion: event.engineVersion })
        break
      /*
       * Adopt the session. The overlay is a separate document that never calls
       * `startSession()`, so without this branch its `sessionId` stays null and the
       * `caption` branch below drops every line. Adoption happens only when nothing
       * is held, so a late event cannot replace a live session.
       */
      case 'sessionStarted': {
        if (pendingStart?.cancelled) break
        if (event.meetingId !== undefined) {
          const currentId = sessionStore.getState().sessionId
          if (currentId === null || currentId === event.sessionId) sessionStore.setState({ meetingId: event.meetingId })
        }
        if (event.captionsEnabled !== undefined && sessionStore.getState().sessionId === event.sessionId) {
          sessionStore.setState({ captionsEnabled: event.captionsEnabled })
        }
        let adopted = false
        sessionStore.setState((state) => {
          if (state.sessionId !== null) return state
          adopted = true
          return {
            ...state,
            status: 'running',
            sessionId: event.sessionId,
            captionsEnabled: event.captionsEnabled,
            startedAtMs: Date.now(),
            elapsedMs: 0,
            playbackPhase: undefined,
            waitingSpeechCount: undefined,
            playbackJob: undefined,
            segments: [],
            interim: null,
          }
        })
        if (adopted) {
          pausedAtMs = null
          pausedTotalMs = 0
          startTicker()
        }
        break
      }
      case 'liveInput':
        if (sessionStore.getState().sessionId === event.sessionId) sessionStore.setState({
          inputAt: Date.now(), ...(event.signal === 'sound' ? { soundAt: Date.now() } : {}),
        })
        break
      case 'liveSpeech':
        if (sessionStore.getState().sessionId === event.sessionId) sessionStore.setState({
          playingSegment: event.segmentId, backlogMs: event.backlogMs, speechMuted: event.muted,
        })
        break
      case 'caption': {
        const { sessionId } = sessionStore.getState()
        // A late event from an older session must not pollute this one's captions.
        if (sessionId === null || event.sessionId !== sessionId) return
        sessionStore.setState({ captionAt: Date.now() })
        if (event.segment.isFinal) {
          if (interimTimer !== null && pendingInterim?.segmentId === event.segment.segmentId
              && pendingInterim.revision <= event.segment.revision) {
            clearTimeout(interimTimer)
            interimTimer = null
            pendingInterim = null
          }
          appendFinal(event.segment)
        } else {
          scheduleInterim(event.segment)
        }
        break
      }
      case 'realtimePlayback':
        if (event.sessionId === sessionStore.getState().sessionId) sessionStore.setState({ playbackPhase: event.phase, waitingSpeechCount: event.waitingCount, playbackJob: event.playbackJob })
        break
      case 'error':
        sessionStore.setState({
          status: (event.recoverable && (event.details?.scope === 'task' || event.details?.scope === 'consumer' || event.code === 'audioPlaybackUnavailable')) || sessionStore.getState().sessionId === null ? sessionStore.getState().status : 'error',
          error: event.code,
          errorCode: event.code.toUpperCase(),
          errorRequestId: typeof event.details?.correlationId === 'string' && event.details.correlationId ? event.details.correlationId : event.requestId,
        })
        break
      /*
       * The engine's authoritative session state: pause and resume are answered with
       * a `status` event, not an `error`, so ignoring it leaves the UI showing
       * "running" for a session the engine has left. `ready` stays out, and with no
       * session held the event is ignored — the engine broadcasts to both windows.
       */
      case 'status': {
        const next = ENGINE_STATUS_TO_UI[event.code]
        if (next === undefined) break
        const current = sessionStore.getState()
        if (current.sessionId === null) break
        if (current.status === 'stopping') break
        // A matching acknowledgement must not count the same pause twice.
        if (current.status === next) break

        if (next === 'paused') {
          if (pausedAtMs === null) pausedAtMs = Date.now()
          sessionStore.setState({ status: 'paused', elapsedMs: elapsedNow(), playingSegment: undefined, backlogMs: 0 })
          stopTicker()
        } else {
          if (pausedAtMs !== null) {
            pausedTotalMs += Date.now() - pausedAtMs
            pausedAtMs = null
          }
          sessionStore.setState({ status: next, elapsedMs: elapsedNow() })
          if (next === 'running') startTicker()
          else stopTicker()
        }
        break
      }
      case 'sessionStopped':
        // The engine has finished; align the UI without guessing the final duration.
        if (sessionStore.getState().sessionId !== event.sessionId) return
        stopTicker()
        // The main process stopped the session, so this window never ran `stopSession` and clears captions itself.
        clearSessionTranscript()
        sessionStore.setState({ status: 'idle', sessionId: null, meetingId: null, startedAtMs: null,
          interrupted: !!sessionStore.getState().liveConfig && sessionStore.getState().status !== 'stopping',
          playbackPhase: undefined, waitingSpeechCount: undefined, playbackJob: undefined })
        pausedAtMs = null
        pausedTotalMs = 0
        break
      default:
        break
    }
  }
  unsubscribe = next.events.onEngineEvent(event => {
    if (hydrating) buffered.push(event)
    else applyEvent(event)
  })
  if (hydrating) {
    void next.engine.getSessionSnapshot!().then(snapshot => {
      if (bridge !== next || attachmentVersion !== version || !snapshot) return
      // Status events have no session id; a new-session edge fences earlier buffered state.
      let anchor = -1
      buffered.forEach((event, index) => { if (event.type === 'sessionStarted' && event.sessionId === snapshot.sessionId) anchor = index })
      if (anchor > 0) buffered.splice(0, anchor)
      sessionStore.setState({ sessionId: snapshot.sessionId, meetingId: snapshot.meetingId, status: snapshot.status,
        captionsEnabled: snapshot.captionsEnabled, startedAtMs: snapshot.startedAtMs, elapsedMs: snapshot.elapsedMs,
        segments: snapshot.segments.filter(segment => segment.isFinal), interim: snapshot.segments.filter(segment => !segment.isFinal).at(-1) ?? null })
      pausedTotalMs = Math.max(0, Date.now() - snapshot.startedAtMs - snapshot.elapsedMs)
      pausedAtMs = snapshot.status === 'paused' ? Date.now() : null
      if (snapshot.status === 'running') startTicker()
    }).catch(() => undefined).finally(() => {
      if (bridge !== next || attachmentVersion !== version) return
      hydrating = false
      for (const event of buffered) applyEvent(event)
      buffered.length = 0
    })
  }

  /*
   * Read the level once, after subscribing. Events carry edges only, and a reload
   * usually finds the engine already ready — an edge that will never fire again —
   * so without this read the window sits at `idle` forever. It does not start the
   * engine.
   */
  engineStateSeen = false
  void Promise.resolve()
    .then(() => next.engine.getEngineState())
    .then(
      (state) => {
        if (engineStateSeen) return
        applyEngineState(state)
      },
      () => undefined
    )
}

export function detachSessionStore(): void {
  attachmentVersion++
  if (pendingStart) {
    pendingStart.cancelled = true
    if (pendingStart.sent) void bridge?.engine.cancelSessionStart(pendingStart.id).catch(console.error)
    pendingStart = undefined
  }
  unsubscribeMeeting?.()
  unsubscribeMeeting = null
  unsubscribe?.()
  unsubscribe = null
  bridge = null
  stopTicker()
  if (interimTimer !== null) {
    clearTimeout(interimTimer)
    interimTimer = null
  }
  pendingInterim = null
  pausedAtMs = null
  pausedTotalMs = 0
  // Reset to `idle`; the next attach re-reads, so a carried-over value would claim a readiness never seen.
  engineStateSeen = false
  sessionStore.setState(initialState)
}
