import { byteBuffer } from './tts/adapters/sound'
import type { WebSocket } from 'ws'
import { z } from 'zod'

import type { PlaybackAck, PlaybackChunk } from '../renderer/bridge/realtime-playback'
import type { CaptionSegment, EngineEvent, SessionConfig, Translation } from '../shared/contracts'
import { LiveTiming } from './live-timing'
import { BackendPlayback } from './backend-playback'
import { BackendBrowserInput } from './backend-browser-input'
import { vbCablePair } from '../shared/virtual-audio'
import { backendError, backendErrorCode, backendFailure, readBackendFailure } from './backend-error'

import type { MappedBackendSession } from '../shared/session-mapping'
export * from '../shared/session-mapping'

export interface BackendSessionCallbacks {
  onEvent: (event: EngineEvent) => void
  preparePlayback?: (inputCable?: string) => Promise<void>
  onClose?: () => void
  onChunk?: (chunk: PlaybackChunk) => void
  onFence?: (generation: number) => void
  onLoss?: () => void
}

const count = z.number().int().nonnegative()
const sourceText = z.object({
  segment_id: z.string().min(1), source_revision: count, text: z.string(), language: z.string().optional(),
  stable_end_offset: count.optional(), timing_quality: z.string().optional(),
  audio_span: z.object({ start_sample: count, end_sample: count }).nullish(),
  speaker_id: z.string().max(128).nullish(), speaker_metadata_revision: count.optional(),
})
const speakerChange = z.object({
  segment_id: z.string().nullish(), speaker_id: z.string().max(128).nullish(), speaker_metadata_revision: count,
})
const targetText = z.object({
  segment_id: z.string().min(1), target_language: z.string(), target_revision: count, text: z.string(),
  state: z.enum(['draft', 'provisional', 'committed']).optional(),
  origin: z.enum(['cascade', 's2s']).optional(),
})
const incoming = z.object({
  schema_version: z.literal(2), server_instance_id: z.string(), session_id: z.string(),
  frame: z.string().optional(), consumer_id: z.string().optional(),
  resync_required: z.boolean().optional(),
  snapshot: z.object({ snapshot_seq: count }).optional(),
  event_type: z.string().optional(), event_seq: count.optional(), payload: z.unknown().optional(),
  epoch: count.optional(), emitted_at_unix_ms: count.optional(),
})
const statusCodes = { running: 'listening', paused: 'paused', stopping: 'stopping' } as const
const MAX_BUFFERED_EVENTS = 512
const COMMAND_TIMEOUT_MS = 180_000

interface CaptionRow {
  sourceRevision: number
  segment: CaptionSegment
  targets: Map<string, { revision: number; value: Translation }>
}

export type BackendConnection = {
  baseUrl: string
  instanceId: string
  authorizationHeader(): Record<string, string>
  open(url: URL, options: { headers: Record<string, string>; handshakeTimeout: number; maxPayload: number }): WebSocket
  request?: (path: string, body?: object) => Promise<Response>
  pid: number
  diagnostic?: (event: string, detail: object) => void
}

export class BackendSession {
  private readonly serverInstance: string
  private id?: string
  private socket?: WebSocket
  private playback?: BackendPlayback
  private browserInput?: BackendBrowserInput
  private browserTimeline?: NonNullable<SessionConfig['browserTimeline']>
  private browserStreamId?: string
  private inputEpoch = 0
  private inputGeneration = 0
  private inputSampleRate?: number
  private inputSequence = -1
  private inputQueue: Promise<void> = Promise.resolve()
  private finishInput?: { resolve: () => void; reject: (error: Error) => void }
  private closed = false
  private active = false
  private playbackGeneration = 0
  private eventCursor = 0
  private readonly eventConsumerId = crypto.randomUUID()
  private eventRecovery?: Promise<void>
  private epoch = 0
  private epochOffsetMs = 0
  private captionEndMs = 0
  private stopped = false
  private paused = false
  private muted = false
  private lastSpeech?: { backlogMs: number; segmentId?: string; muted: boolean }
  private timing?: LiveTiming

  get captureClockMs(): number | undefined {
    const elapsed = this.timing?.clock
    if (this.paused || this.stopping || this.stopped || this.closed || elapsed === undefined) return
    return this.epochOffsetMs + elapsed
  }
  private s2sAudio = false
  private recoveringPlayback = false
  private stopping?: Promise<void>
  private drainEvents?: () => void
  private provider = ''
  private resourceIds: string[] = []
  private readonly early: EngineEvent[] = []
  private readonly earlyAudio: PlaybackChunk[] = []
  private readonly rows = new Map<string, CaptionRow>()
  private readonly speakerChanges = new Map<string, { speakerId: string; revision: number }>()
  private readonly speakerNumbers = new Map<string, number>()
  private readonly playbackJobs = new Map<string, 'waiting' | 'synthesizing' | 'playing'>()
  private playbackPhase: Extract<EngineEvent, { type: 'realtimePlayback' }>['phase'] = 'idle'
  private waitingCount = 0
  private blockedPlayback?: { jobId: string; state: 'failed' | 'unknown' }

  constructor(private readonly backend: BackendConnection, private readonly callbacks: BackendSessionCallbacks) {
    this.serverInstance = backend.instanceId
  }

  async models(): Promise<Set<string>> {
    const result = z.object({ models: z.array(z.object({ model_id: z.string(), enabled: z.boolean() })) })
      .parse(await this.request('/gateway/capabilities'))
    return new Set(result.models.filter(model => model.enabled).map(model => model.model_id))
  }

  async preflightProcess(selectionId: string): Promise<void> {
    const route = z.object({ safe: z.boolean() }).parse(await this.request('/audio/preflight', {
      input_mode: 'process_include', process_selection_id: selectionId,
    }))
    if (!route.safe) throw new Error('audioDeviceUnavailable')
  }

  async start(mapped: MappedBackendSession, recordingPath?: string): Promise<string> {
    const pipeline = mapped.config.pipeline
    if (pipeline.kind === 'cascade') {
      this.resourceIds = [pipeline.asr_model, pipeline.translation_model, pipeline.fallback_translation_model, pipeline.tts_model]
        .filter((id): id is string => !!id)
    }
    if (this.closed || this.id) throw new Error('Backend session already used')
    let input = mapped.config.input
    let inputCable: string | undefined
    if (input.capture_backend === 'windows_process_exclude') {
      // Windows EXCLUDE_TARGET_PROCESS_TREE includes future renderer and audio utility children.
      const excludedProcessTree = [this.backend.pid]
      const route = z.object({ safe: z.boolean(), issues: z.array(z.object({ code: z.string() })) }).parse(await this.request('/audio/preflight', {
        input_mode: 'process_exclude', excluded_process_tree: excludedProcessTree, probe_target_pid: this.backend.pid,
      }))
      if (!route.safe) throw Object.assign(new Error(route.issues[0]?.code ?? 'process_capture_unavailable'), {
        code: 'systemAudioSpeechUnavailable',
      })
      input = { ...input, excluded_process_tree: excludedProcessTree }
    } else if (input.capture_backend === 'windows_process_include') {
      const route = z.object({ safe: z.boolean(), issues: z.array(z.object({ code: z.string() })) }).parse(await this.request('/audio/preflight', {
        input_mode: 'process_include', process_selection_id: input.process_selection_id,
      }))
      if (!route.safe) throw Object.assign(new Error('audioDeviceUnavailable'), { backendCode: route.issues[0]?.code })
    } else if (input.capture_backend === 'virtual_input') {
      const virtualSpeech = input.capture_backend === 'virtual_input' && mapped.config.required_outputs.includes('audio')
      if (virtualSpeech && (!mapped.outputDeviceId || mapped.outputDeviceId === 'default')) throw new Error('audioPlaybackUnavailable')
      const route = z.object({ safe: z.boolean(), feedback_status: z.string().optional(), issues: z.array(z.object({ code: z.string() })).optional(), recording_device_name: z.string().nullish() }).parse(await this.request('/audio/preflight', {
        input_mode: 'virtual_input', input_endpoint_id: input.device_id, speech_output_endpoint_id: mapped.outputDeviceId ?? '',
        speech_output_endpoint_is_opaque: virtualSpeech,
      }))
      if (route.issues?.some(issue => issue.code === 'input_endpoint_missing' || issue.code === 'missing_input_endpoint')) throw new Error('audioDeviceUnavailable')
      if (!route.safe && !(virtualSpeech && route.feedback_status === 'unknown' && route.issues?.length === 0)) {
        throw new Error(route.issues?.some(issue => issue.code === 'feedback_loop') ? 'audioRouteConflict' : 'audioPlaybackUnavailable')
      }
      if (route.recording_device_name) inputCable = vbCablePair(route.recording_device_name, 'Output')
    }
    if (mapped.config.required_outputs.includes('audio')) await this.callbacks.preparePlayback?.(inputCable)
    if (this.closed) throw new Error('Backend session closed during start')
    const created = z.object({ session_id: z.uuid() }).parse(await this.request('/sessions', {
      command_id: crypto.randomUUID(), owner: mapped.browserTimeline ? 'browser_captions' : 'quick_interpret',
      config: { ...mapped.config, input, latency_detection: !mapped.browserTimeline, ...(recordingPath ? { recording_path: recordingPath } : {}) },
    }))
    this.id = created.session_id
    if (mapped.browserTimeline) {
      this.browserTimeline = mapped.browserTimeline
      this.browserStreamId = mapped.config.input.browser_stream_id
      if (mapped.config.input.kind === 'browser_tab') this.browserInput = new BackendBrowserInput(this.backend, created.session_id)
    }
    if (!mapped.browserTimeline) this.timing = new LiveTiming(mapped.config.required_outputs.includes('audio'),
      mapped.config.required_outputs.includes('translated_text'))
    this.s2sAudio = mapped.config.pipeline.kind === 's2s' && mapped.config.required_outputs.includes('audio')
    this.provider = mapped.config.pipeline.kind === 'cascade' ? mapped.config.pipeline.translation_model ?? '' : mapped.config.pipeline.s2s_model
    try {
      if (this.closed) throw new Error('Backend session closed during start')
      await this.connectEvents(created.session_id)
      await this.command('start', 'running', mapped.headers)
      if (this.closed) throw new Error('Backend session closed during start')
      if (mapped.config.required_outputs.includes('audio')) {
        await this.connectPlayback(created.session_id)
      }
      return created.session_id
    } catch (error) {
      await this.stop().catch(() => {})
      throw error
    }
  }

  activate(): void {
    if (this.closed || this.active) return
    this.active = true
    for (const event of this.early.splice(0)) this.callbacks.onEvent(event)
    for (const chunk of this.earlyAudio.splice(0)) this.callbacks.onChunk?.(chunk)
  }

  async pause(paused: boolean): Promise<void> {
    if (paused === this.paused) return
    if (paused) {
      this.timing?.pause()
      this.fencePlayback(this.s2sAudio)
    }
    if (this.browserTimeline) {
      this.resetBrowserInput()
      if (!paused) this.inputEpoch += 1
    }
    try {
      await this.command(paused ? 'pause' : 'resume', paused ? 'paused' : 'running')
      this.paused = paused
      if (!paused && this.s2sAudio && this.id) await this.connectPlayback(this.id, true)
    } catch (error) {
      if (this.s2sAudio || (paused && this.playback)) {
        void this.stop().catch(() => {})
        this.callbacks.onLoss?.()
      }
      throw error
    }
  }

  async resetBrowser(timeline: NonNullable<SessionConfig['browserTimeline']>): Promise<void> {
    if (!this.browserTimeline || timeline.epoch < this.browserTimeline.epoch) throw new Error('sessionStaleEpoch')
    this.resetBrowserInput()
    this.inputEpoch += 1
    this.inputSequence = -1
    this.browserTimeline = timeline
    await this.command('reset_stream', this.paused ? 'paused' : 'running')
  }

  pushBrowserAudio(frame: { streamId: string; epoch: number; sequence: number; sampleRate: number; pcmBase64: string }): Promise<void> {
    const input = this.browserInput
    if (!input || frame.epoch !== this.browserTimeline?.epoch || this.paused) return Promise.reject(new Error('sessionStaleEpoch'))
    if (frame.streamId !== this.browserStreamId) return Promise.reject(new Error('sessionInvalidStream'))
    if (frame.sequence <= this.inputSequence) return Promise.reject(new Error('sessionAudioOutOfOrder'))
    this.inputSequence = frame.sequence
    const generation = this.inputGeneration
    const task = this.inputQueue.then(async () => {
      if (generation !== this.inputGeneration) return
      if (this.inputSampleRate === undefined) {
        await input.open(this.inputEpoch, frame.sampleRate)
        if (generation !== this.inputGeneration) return
        this.inputSampleRate = frame.sampleRate
      }
      if (frame.sampleRate !== this.inputSampleRate) throw new Error('sessionInvalidStream')
      await input.push(byteBuffer.from(frame.pcmBase64, 'base64'))
    })
    this.inputQueue = task
    void task.catch(() => {})
    return task
  }

  async finishBrowser(epoch: number): Promise<void> {
    const input = this.browserInput
    if (!this.id || epoch !== this.browserTimeline?.epoch) throw new Error('sessionStaleEpoch')
    if (this.paused) await this.pause(false)
    const generation = this.inputGeneration
    await this.inputQueue
    if (generation !== this.inputGeneration) throw new Error('sessionStaleEpoch')
    if (input && this.inputSampleRate === undefined) await input.open(this.inputEpoch, 16000)
    const completed = new Promise<void>((resolve, reject) => { this.finishInput = { resolve, reject } })
    const timeout = setTimeout(() => this.finishInput?.reject(new Error('Browser input drain timed out')), 10_000)
    void completed.catch(() => {})
    try {
      if (input) await input.finish()
      else await this.request(`/sessions/${this.id}/input/end`, {})
      await completed
    } finally {
      clearTimeout(timeout)
      this.finishInput = undefined
    }
  }

  private resetBrowserInput(): void {
    this.browserInput?.reset()
    this.inputGeneration += 1
    this.inputSampleRate = undefined
    this.inputQueue = Promise.resolve()
    this.finishInput?.reject(new Error('sessionStaleEpoch'))
  }

  private fencePlayback(disconnect: boolean, advance = true): void {
    if (!this.playback) return
    if (advance) this.playback.fence(++this.playbackGeneration)
    if (disconnect) {
      this.playback.close()
      this.playback = undefined
    }
  }

  private async connectPlayback(sessionId: string, retry = false): Promise<void> {
    if (this.closed || this.stopping) return
    if (this.backend.instanceId !== this.serverInstance) throw new Error('Backend instance changed')
    const { onChunk, onFence } = this.callbacks
    if (!onChunk || !onFence) throw new Error('Playback owner unavailable')
    const playback = this.playback = new BackendPlayback(this.backend, sessionId, {
      onChunk: chunk => {
        if (this.muted || chunk.generation < this.playbackGeneration) return
        if (!this.s2sAudio && !this.browserTimeline) chunk.speedControl = true
        if (this.s2sAudio) this.timing?.streamChunk(chunk.audioStreamId, chunk.pcm.byteLength * 500 / chunk.channels / chunk.sampleRate)
        if (this.active) onChunk(chunk)
        else if (this.earlyAudio.length < MAX_BUFFERED_EVENTS) this.earlyAudio.push(chunk)
        else throw new Error('Backend session audio buffer overflow')
      },
      onFence: generation => {
        if (generation > this.playbackGeneration) this.clearSpeech()
        this.earlyAudio.length = 0
        this.playbackGeneration = Math.max(generation, this.playbackGeneration)
        onFence(this.playbackGeneration)
      },
      onDisconnect: () => {
        if (this.playback !== playback || this.closed || this.stopped || this.stopping || this.recoveringPlayback) return
        void this.connectPlayback(sessionId, true).catch(() => {
          if (this.closed || this.stopped || this.stopping) return
          this.emit({ protocolVersion: 1, type: 'error', requestId: 'backend-playback-loss',
            code: 'audioDeviceDisconnected', recoverable: true, details: { scope: 'consumer' } })
          void this.disableAudio()
        })
      },
    })
    try {
      await playback.ready
    } catch (error) {
      if (!retry || this.playback !== playback || this.closed || this.stopping) throw error
      // The old owner's disconnect may still be queued on the backend.
      await new Promise(resolve => setTimeout(resolve, 100))
      if (this.playback === playback) await this.connectPlayback(sessionId)
    }
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping
    this.playback?.close()
    this.browserInput?.close()
    if (!this.id || this.stopped) {
      this.close()
      return Promise.resolve()
    }
    return this.stopping = this.command('stop', 'closed')
      .then(async () => {
        // The REST acknowledgement can race the final caption on the separate event socket.
        if (!this.stopped && this.active && this.socket?.readyState === 1) {
          await new Promise<void>(resolve => {
            const timeout = setTimeout(resolve, 1000)
            this.drainEvents = () => { clearTimeout(timeout); resolve() }
          })
        }
        if (!this.stopped && this.active) this.emit({ protocolVersion: 1, requestId: 'backend-final-events',
          type: 'error', code: 'engineTransportUnavailable', recoverable: false })
        this.notifyStopped()
      })
      .finally(() => this.close())
  }

  acknowledge(ack: PlaybackAck): void {
    if (this.muted || !this.playback?.acknowledge(ack)) return
    this.timing?.ack(ack)
    this.emitSpeech()
  }

  private emitSpeech() {
    if (!this.id || !this.timing || this.closed) return
    const next = { ...this.timing.speechState, muted: this.muted }
    if (this.lastSpeech && this.lastSpeech.muted === next.muted && this.lastSpeech.segmentId === next.segmentId
      && Math.floor(next.backlogMs / 100) === Math.floor(this.lastSpeech.backlogMs / 100)) return
    this.lastSpeech = next
    this.emit({ protocolVersion: 1, requestId: 'speech', type: 'liveSpeech', sessionId: this.id, ...next })
  }

  private clearSpeech() {
    this.timing?.clearSpeech()
    this.emitSpeech()
  }

  async controlSpeech(action: 'live' | 'language' | 'mute', language?: string) {
    const owner = this.playback?.playbackOwnerId
    if (!owner || !this.id || this.closed || this.stopping || this.paused) throw new Error('sessionNotRunning')
    if (action !== 'language') {
      this.fencePlayback(false)
      this.clearSpeech()
    }
    const result = z.object({ generation: count }).parse(await this.request('/sessions/' + this.id + '/speech', {
      owner_id: owner, action, language,
    }))
    this.playback?.fence(result.generation)
    this.muted = action === 'mute'
    this.emitSpeech()
  }

  async disableAudio() {
    this.muted = true
    this.clearSpeech()
    await this.controlSpeech('mute').catch(() => {})
    this.fencePlayback(true, false)
  }

  usesResource(resourceId: string): boolean {
    return !this.closed && this.resourceIds.includes(resourceId)
  }

  async resolvePlayback(jobId: string, action: 'retry' | 'skip'): Promise<void> {
    const owner = this.playback?.playbackOwnerId
    if (!this.id || !owner || this.closed || this.blockedPlayback?.jobId !== jobId) throw new Error('sessionNotRunning')
    await this.request(`/sessions/${this.id}/playback/${encodeURIComponent(jobId)}/${action}`, { owner_id: owner })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.timing?.close()
    this.callbacks.onClose?.()
    this.resetBrowserInput()
    this.browserInput?.close()
    this.playback?.close()
    this.socket?.terminate()
    this.early.length = 0
    this.earlyAudio.length = 0
    this.rows.clear()
    this.speakerChanges.clear()
    this.speakerNumbers.clear()
    this.playbackJobs.clear()
  }

  private async request(path: string, body?: object, headers?: Record<string, string>): Promise<unknown> {
    if (this.backend.instanceId !== this.serverInstance) throw new Error('engineTransportUnavailable')
    let response: Response
    try {
      response = this.backend.request ? await this.backend.request(path, body) : await fetch(new URL('/api/v2' + path, this.backend.baseUrl), {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: { ...this.backend.authorizationHeader(), 'Content-Type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(body ? COMMAND_TIMEOUT_MS : 10_000),
      })
    } catch (cause) {
      const code = cause instanceof Error && cause.name === 'TimeoutError' ? 'REQUEST_TIMEOUT' : 'engineTransportUnavailable'
      throw Object.assign(new Error(code, { cause }), { engineCode: code })
    }
    if (!response.ok) {
      const failure = await readBackendFailure(response)
      const code = response.status === 422 ? 'invalidConfiguration' : 'engineTransportUnavailable'
      throw Object.assign(failure ? backendFailure(failure) : new Error(code), { status: response.status })
    }
    return response.json()
  }

  private async command(type: 'start' | 'pause' | 'resume' | 'stop' | 'reset_stream', expected: string, headers?: Record<string, string>): Promise<void> {
    const sessionId = this.id
    if (!sessionId) throw new Error('sessionNotRunning')
    const commandId = crypto.randomUUID()
    try {
      const result = z.object({ accepted: z.literal(true), command_id: z.literal(commandId),
        session_id: z.literal(sessionId), result_state: z.string() }).parse(
        await this.request(`/sessions/${sessionId}/commands`, { command_id: commandId, type }, headers),
      )
      if (result.result_state === expected) return
      if (result.result_state === 'failed') {
        const state = z.object({ last_error: backendError.nullish() }).safeParse(await this.request(`/sessions/${sessionId}`))
        if (state.data?.last_error) throw backendFailure(state.data.last_error, commandId)
      }
      const engineCode = type === 'start' ? 'sessionError' : 'internalError'
      throw Object.assign(new Error(engineCode), { engineCode })
    } catch (error) {
      const failure = error instanceof z.ZodError
        ? Object.assign(new Error('protocolValidationFailed', { cause: error }), { engineCode: 'protocolValidationFailed' })
        : error instanceof Error ? error : new Error('internalError', { cause: error })
      if (!('correlationId' in failure) || !failure.correlationId) Object.assign(failure, { correlationId: commandId })
      this.backend.diagnostic?.('backend.session.command.failed', { sessionId, command: type, commandId, error: failure })
      throw failure
    }
  }

  private connectEvents(sessionId: string): Promise<void> {
    if (this.backend.instanceId !== this.serverInstance) return Promise.reject(new Error('Backend instance changed'))
    const url = new URL(`/api/v2/sessions/${sessionId}/events`, this.backend.baseUrl)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = this.socket = this.backend.open(url, {
      headers: this.backend.authorizationHeader(), handshakeTimeout: 10_000, maxPayload: 1024 * 1024,
    })
    const consumerId = this.eventConsumerId
    const resumeCursor = this.eventCursor
    return new Promise((resolve, reject) => {
      let connected = false
      const timeout = setTimeout(() => socket.terminate(), 10_000)
      socket.on('error', () => socket.terminate())
      socket.once('close', () => {
        clearTimeout(timeout)
        reject(new Error('Backend events socket closed before handshake'))
        if (connected && this.socket === socket) this.recoverEvents(sessionId)
      })
      socket.once('open', () => socket.send(JSON.stringify({
        frame: 'hello', schema_version: 2, consumer_id: consumerId,
        resume_cursor: resumeCursor, outputs: ['source_text', 'translated_text', 'audio'],
      })))
      socket.on('message', (data, binary) => {
        if (this.closed) return
        try {
          if (binary) throw new Error('Unexpected binary on event channel')
          const event = incoming.parse(JSON.parse(data.toString()))
          if (event.session_id !== sessionId || event.server_instance_id !== this.serverInstance) throw new Error('Backend event identity mismatch')
          if (!connected) {
            if (event.frame !== 'hello_ack' || event.consumer_id !== consumerId || event.resync_required) throw new Error('Backend event replay unavailable')
            if (resumeCursor === 0) this.eventCursor = event.snapshot?.snapshot_seq ?? 0
            clearTimeout(timeout)
            connected = true
            resolve()
          } else if (event.event_seq && event.event_seq > this.eventCursor) {
            this.eventCursor = event.event_seq
            const epoch = event.epoch ?? 0
            this.receiveEvent(sessionId, event.event_type, event.payload, epoch)
          }
        } catch {
          socket.terminate()
        }
      })
    })
  }

  private recoverEvents(sessionId: string): void {
    if (this.closed || this.stopped || this.stopping || this.eventRecovery) return
    if (!this.active) {
      void this.stop().catch(() => {})
      return
    }
    const task = this.eventRecovery = (async () => {
      for (const delay of [100, 300, 800]) {
        await new Promise(resolve => setTimeout(resolve, delay))
        if (this.closed || this.stopped || this.stopping) return
        try {
          await this.connectEvents(sessionId)
          return
        } catch { /* Retry the bounded event tail while this session still owns the stream. */ }
      }
      if (this.closed || this.stopped || this.stopping) return
      this.emit({ protocolVersion: 1, type: 'error', requestId: 'backend-event-loss',
        code: 'engineTransportUnavailable', recoverable: false })
      void this.stop().catch(() => this.callbacks.onLoss?.())
      this.notifyStopped()
    })()
    void task.finally(() => {
      this.eventRecovery = undefined
      if (!this.closed && !this.stopped && this.socket?.readyState === 3) this.recoverEvents(sessionId)
    })
  }

  private emit(event: EngineEvent): void {
    if (this.active) this.callbacks.onEvent(event)
    else if (this.early.length < MAX_BUFFERED_EVENTS) this.early.push(event)
    else throw new Error('Backend session event buffer overflow')
  }

  private notifyStopped(): void {
    if (this.stopped || !this.id) return
    this.stopped = true
    this.drainEvents?.()
    this.timing?.close()
    this.finishInput?.resolve()
    this.emit({ protocolVersion: 1, type: 'sessionStopped', requestId: 'backend-stopped', sessionId: this.id })
  }

  private receiveEvent(sessionId: string, kind: string | undefined, payload: unknown, epoch: number): void {
    const envelope = { protocolVersion: 1 as const, requestId: `backend-${this.eventCursor}` }
    if (kind === 'latency_observation') {
      if (!this.timing || epoch < this.epoch || this.paused) return
      if (epoch > this.epoch) this.advanceEpoch(epoch)
      const signal = this.timing.observe(payload)
      if (this.timing.recordingOffsetMs !== undefined) this.epochOffsetMs = this.timing.recordingOffsetMs
      if (signal) this.emit({ ...envelope, type: 'liveInput', sessionId, signal })
      if (this.playback && !this.muted) this.emitSpeech()
      return
    }
    if (kind === 'synthesis_state' || kind === 'playback_state') {
      const { state, job_id, audio_stream_id, claim_id } = z.object({
        state: z.string(), job_id: z.string().nullish(), audio_stream_id: z.string().nullish(), claim_id: z.string().nullish(),
      }).parse(payload)
      const job = job_id || audio_stream_id
      const previousBlocked = this.blockedPlayback
      if (job && !this.s2sAudio && (state === 'failed' || state === 'unknown')) this.blockedPlayback = { jobId: job, state }
      else if (job === this.blockedPlayback?.jobId || (!job && !claim_id && state === 'cancelled')) this.blockedPlayback = undefined
      if (job) {
        if (state === 'queued' || state === 'complete' || state === 'waiting' || state === 'claimed') this.playbackJobs.set(job, 'waiting')
        else if (state === 'running') this.playbackJobs.set(job, 'synthesizing')
        else if (state === 'playing') this.playbackJobs.set(job, 'playing')
        else this.playbackJobs.delete(job)
      } else if (!claim_id && (state === 'cancelled' || state === 'interrupted')) {
        this.playbackJobs.clear()
      }
      const phases = [...this.playbackJobs.values()]
      const waitingCount = phases.filter(phase => phase === 'waiting').length
      const phase = this.blockedPlayback ? 'failed' : phases.includes('playing') ? 'playing' : phases.includes('synthesizing') ? 'synthesizing'
        : phases.includes('waiting') ? 'waiting' : state === 'failed' || state === 'unknown' ? 'failed' : 'idle'
      if (phase !== this.playbackPhase || waitingCount !== this.waitingCount || previousBlocked !== this.blockedPlayback) {
        this.playbackPhase = phase
        this.waitingCount = waitingCount
        this.emit({ ...envelope, type: 'realtimePlayback', sessionId, phase, waitingCount, playbackJob: this.blockedPlayback })
      }
      return
    }
    if (kind === 'pipeline_state') {
      const { state } = z.object({ state: z.string() }).parse(payload)
      if (this.s2sAudio && state === 'recovering') {
        this.recoveringPlayback = true
        this.fencePlayback(true, false)
      }
      if (this.recoveringPlayback && state === 'running') {
        this.recoveringPlayback = false
        void this.connectPlayback(sessionId, true).catch(() => {
          if (this.closed || this.stopping) return
          void this.stop().catch(() => {})
          this.callbacks.onLoss?.()
        })
      }
      if (state === 'closed' || state === 'failed') {
        this.fencePlayback(true)
        this.notifyStopped()
      }
      else if (state === 'running' || state === 'paused' || state === 'stopping') {
        this.emit({ ...envelope, type: 'status', code: statusCodes[state] })
      }
      return
    }
    if (kind === 'error') {
      const { error } = z.object({ error: backendError }).parse(payload)
      if (error.message_key === 's2sPlaybackFenced') return
      if (error.stage === 'mt' && error.scope === 'task' && epoch === this.epoch) {
        const failure = z.object({ error: z.object({ segment_id: z.string(),
          safe_details: z.object({ target_language: z.string() }) }) }).safeParse(payload)
        if (failure.success) {
          const { segment_id, safe_details: { target_language } } = failure.data.error
          const row = this.rows.get(segment_id)
          if (row && row.targets.get(target_language)?.value.state !== 'complete') {
            row.targets.set(target_language, { revision: -1, value: { targetLanguage: target_language,
              provider: this.provider, state: 'failed', errorCode: backendErrorCode(error) } })
            row.segment.revision++
            this.emit({ ...envelope, type: 'caption', sessionId, segment: {
              ...row.segment, translations: [...row.targets.values()].map(item => item.value),
            } })
          }
        }
      }
      this.backend.diagnostic?.('backend.session.event.error', { sessionId, requestId: envelope.requestId, error: backendFailure(error, envelope.requestId) })
      this.emit({ ...envelope, type: 'error', code: backendErrorCode(error),
        recoverable: !error.fatal && (error.retryable || error.scope === 'task' || error.scope === 'consumer'),
        details: { backendCode: error.code, stage: error.stage, scope: error.scope,
          messageKey: error.message_key, correlationId: error.correlation_id || envelope.requestId } })
      return
    }
    const change = kind === 'speaker_changed' ? speakerChange.parse(payload) : undefined
    const source = kind === 'source_text' || kind === 'source_committed' ? sourceText.parse(payload) : undefined
    const target = kind === 'translated_text' || kind === 'translation_committed' ? targetText.parse(payload) : undefined
    const segmentId = source?.segment_id ?? target?.segment_id ?? change?.segment_id
    if (!segmentId) return
    if (this.browserTimeline && epoch !== this.inputEpoch) return
    if (epoch < this.epoch) return
    if (epoch > this.epoch) this.advanceEpoch(epoch)
    let row = this.rows.get(segmentId)
    if (change) {
      const revision = change.speaker_metadata_revision
      if (!change.speaker_id || revision < (this.speakerChanges.get(segmentId)?.revision ?? 0)) return
      if (!this.speakerChanges.has(segmentId) && this.speakerChanges.size >= MAX_BUFFERED_EVENTS) {
        this.speakerChanges.delete(this.speakerChanges.keys().next().value!)
      }
      this.speakerChanges.set(segmentId, { speakerId: change.speaker_id, revision })
      if (!row || !this.applySpeaker(row.segment, change.speaker_id, revision)) return
    }
    if (!row) {
      if (this.rows.size >= MAX_BUFFERED_EVENTS) this.rows.delete(this.rows.keys().next().value!)
      row = { sourceRevision: -1, targets: new Map(), segment: {
        segmentId, revision: 0, captureTimed: false, startedAtMs: this.captureClockMs ?? this.captionEndMs,
        sourceText: '', isFinal: false, translations: [],
      } }
      this.rows.set(segmentId, row)
    }
    const segment = row.segment
    if (source) {
      if (source.source_revision < row.sourceRevision || segment.isFinal
          || (source.source_revision === row.sourceRevision && kind !== 'source_committed')) return
      row.sourceRevision = source.source_revision
      segment.sourceText = source.text
      segment.sourceStableEnd = source.stable_end_offset
      segment.sourceLanguage = source.language
      const speaker = this.speakerChanges.get(segmentId)
      if (speaker) this.applySpeaker(segment, speaker.speakerId, speaker.revision)
      if (source.speaker_id) this.applySpeaker(segment, source.speaker_id, source.speaker_metadata_revision ?? 0)
      segment.isFinal = kind === 'source_committed'
      this.timing?.source(segmentId, source.audio_span?.start_sample, segment.isFinal)
      if (source.audio_span) {
        segment.captureTimed = source.timing_quality !== 'unknown'
        segment.startedAtMs = this.epochOffsetMs + source.audio_span.start_sample / 16
        segment.endedAtMs = this.epochOffsetMs + source.audio_span.end_sample / 16
        this.captionEndMs = Math.max(this.captionEndMs, segment.endedAtMs)
      }
    } else if (target) {
      const previous = row.targets.get(target.target_language)
      const final = kind === 'translation_committed' || target.state === 'committed'
      if (previous && (previous.value.state === 'complete' || previous.revision > target.target_revision
          || (previous.revision === target.target_revision && !final))) return
      if (target.text.trim()) this.timing?.target(segmentId, final)
      if (final && target.origin === 's2s' && row.sourceRevision < 0) segment.isFinal = true
      row.targets.set(target.target_language, { revision: target.target_revision, value: {
        targetLanguage: target.target_language, text: target.text, provider: this.provider,
        state: final ? 'complete' : 'pending', ...(final ? { stableText: target.text } : {}),
      } })
    }
    segment.revision += 1
    const timeline = this.browserTimeline
    this.emit({ ...envelope, type: 'caption', sessionId,
      ...(timeline ? {
        streamEpoch: timeline.epoch,
        videoStartedAtMs: timeline.videoTimeMs + (segment.startedAtMs - this.epochOffsetMs) * timeline.playbackRate,
        ...(segment.endedAtMs !== undefined ? {
          videoEndedAtMs: timeline.videoTimeMs + (segment.endedAtMs - this.epochOffsetMs) * timeline.playbackRate,
        } : {}),
      } : {}), segment: {
      ...segment, translations: [...row.targets.values()].map(target => target.value),
    } })
  }

  private advanceEpoch(epoch: number) {
    this.epoch = epoch
    this.epochOffsetMs = Math.max(this.captionEndMs, this.epochOffsetMs + (this.timing?.elapsedMs ?? 0))
    this.timing?.resetEpoch()
    this.rows.clear()
    this.speakerChanges.clear()
  }

  private applySpeaker(segment: CaptionSegment, speakerId: string, revision: number): boolean {
    if (segment.speakerMetadataRevision !== undefined && revision <= segment.speakerMetadataRevision) return false
    let number = this.speakerNumbers.get(speakerId)
    if (number === undefined) {
      number = this.speakerNumbers.size + 1
      this.speakerNumbers.set(speakerId, number)
    }
    segment.speakerId = speakerId
    segment.speakerNumber = number
    segment.speakerMetadataRevision = revision
    return true
  }
}
