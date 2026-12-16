import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { type MeetingModeSettings, type MeetingModeSnapshot, type MeetingSurface } from '../shared/meeting-mode'
import type { MappedBackendSession } from './backend-session'
import type { BackendSupervisor } from './backend-supervisor'
import type { FeatureActivity, FeatureLease } from './feature-activity'
import { backendError, backendFailure } from './backend-error'
import { logActivity, logDiagnostic } from './session-log'
import type { MeetingStore } from './meeting-store'

type MeetingError = NonNullable<MeetingModeSnapshot['error']>
type MeetingBackend = Pick<BackendSupervisor, 'baseUrl' | 'authorizationHeader'> & {
  readonly ready: unknown
  once(event: 'exit', listener: () => void): void
  off(event: 'exit', listener: () => void): void
}
type PreparedMeeting = {
  backend: MeetingBackend
  uplink?: MappedBackendSession
  downlink?: MappedBackendSession
  releaseTts?: () => void
}

type ActiveMeeting = PreparedMeeting & {
  id: string
  session: string
  startedAt: number
  settings: MeetingModeSettings
  history?: MeetingModeSnapshot['segments']
}

function meetingFailure(error: z.infer<typeof backendError>, meetingId: string, method: string): MeetingError {
  const failure = backendFailure(error, meetingId)
  const record = method === 'GET' ? logActivity : logDiagnostic
  record('backend.meeting.error', { meetingId, method, direction: error.safe_details?.direction, error: failure })
  return {
    key: error.message_key, code: failure.engineCode, direction: error.safe_details?.direction,
    correlationId: failure.correlationId,
  }
}
const routeTelemetry = z.object({
  input_peak: z.number().finite().min(0).max(1),
  input_age_ms: z.number().finite().nonnegative().nullable(),
  source_text: z.string().optional(),
  translated_text: z.string().optional(),
  playback: z.enum(['idle', 'playing', 'finished']),
}).transform(value => ({
  inputPeak: value.input_peak, inputAgeMs: value.input_age_ms,
  sourceText: value.source_text, translatedText: value.translated_text, playback: value.playback,
}))
const segment = z.object({
  segmentId: z.string(), direction: z.enum(['uplink', 'downlink']), revision: z.number().int().nonnegative(),
  startedAtMs: z.number().finite().nonnegative(), endedAtMs: z.number().nonnegative().optional(),
  captureTimed: z.boolean().optional(), sourceText: z.string(), sourceLanguage: z.string().optional(), isFinal: z.boolean(),
  speakerId: z.string().optional(), speakerNumber: z.number().int().positive().optional(), speakerMetadataRevision: z.number().optional(),
  translations: z.array(z.object({ targetLanguage: z.string(), text: z.string().optional(), provider: z.string(), state: z.enum(['pending', 'complete', 'failed']) })),
})
const batch = z.object({
  cursor: z.number().int().nonnegative(), missing: z.boolean(),
  entries: z.array(z.object({ seq: z.number().int().positive(), row: segment })),
}).optional()
const backendSnapshot = z.object({
  meeting_id: z.string(),
  state: z.enum(['preparing', 'running', 'failed', 'closed']),
  passthrough_active: z.boolean(),
  paused: z.boolean().optional(),
  last_error: backendError.nullish(),
  telemetry: z.object({ uplink: routeTelemetry.optional(), downlink: routeTelemetry.optional() }).optional(),
  segments: z.array(segment).optional(),
  uplinkClockMs: z.number().nonnegative().optional(),
  downlinkClockMs: z.number().nonnegative().optional(),
  archive: z.object({ uplink: batch, downlink: batch }).optional(),
})
export class MeetingModeError extends Error {
  constructor(readonly detail: MeetingError) {
    super(detail.key)
  }
}

export class MeetingMode {
  private current: MeetingModeSnapshot = { state: 'idle', passthroughActive: false }
  private lease?: FeatureLease
  private active?: ActiveMeeting
  private updating?: Promise<MeetingModeSnapshot>
  private pausing?: Promise<MeetingModeSnapshot>
  private starting?: Promise<MeetingModeSnapshot>
  private abortStart?: AbortController
  private stopping?: Promise<MeetingModeSnapshot>
  private poll?: NodeJS.Timeout
  private archive?: { id: string; session: string; uplink: number; downlink: number; missing: boolean; writes: Promise<void> }

  constructor(
    private readonly activity: FeatureActivity,
    private readonly prepare: (settings: MeetingModeSettings, surface: MeetingSurface) => Promise<PreparedMeeting>,
    private readonly changed: (snapshot: MeetingModeSnapshot, targets: string[]) => void,
    private readonly records?: MeetingStore,
  ) {}

  snapshot(): MeetingModeSnapshot { return this.current }
  usesResource(id: string): boolean {
    return [this.active?.uplink, this.active?.downlink].some(lane => {
      const pipeline = lane?.config.pipeline
      return pipeline?.kind === 'cascade' &&
        [pipeline.asr_model, pipeline.translation_model, pipeline.fallback_translation_model, pipeline.tts_model].includes(id)
    })
  }

  start(settings: MeetingModeSettings, surface: MeetingSurface = 'meeting'): Promise<MeetingModeSnapshot> {
    if (this.starting || this.active || this.stopping) return Promise.resolve(this.current)
    this.lease = this.activity.acquire('meeting', async () => {
      const result = await this.stop()
      if (this.active) throw new MeetingModeError(result.error ?? { key: 'meeting.stopFailed' })
    })
    this.publish({ state: 'starting', passthroughActive: false, surface,
      captionScope: surface === 'game' ? settings.captionScope : undefined })
    const operation = this.startGroup(settings, surface).finally(() => { this.starting = undefined })
    this.starting = operation
    return operation
  }

  stop(meetingId?: string): Promise<MeetingModeSnapshot> {
    if (meetingId && meetingId !== this.active?.session) return Promise.resolve(this.current)
    if (this.stopping) return this.stopping
    const operation = this.stopGroup().finally(() => { this.stopping = undefined })
    this.stopping = operation
    return operation
  }

  setPaused(paused: boolean, meetingId?: string): Promise<MeetingModeSnapshot> {
    if (meetingId && meetingId !== this.active?.session) return Promise.resolve(this.current)
    if (this.pausing) return this.pausing
    this.pausing = this.changePaused(paused).finally(() => { this.pausing = undefined })
    return this.pausing
  }

  private async changePaused(paused: boolean): Promise<MeetingModeSnapshot> {
    if (this.updating) await this.updating
    if (!this.active || this.current.state !== 'running') return this.current
    try {
      const result = await this.request('PATCH', { paused })
      if (this.stopping || this.active?.session !== result.meeting_id) return this.current
      return this.publish({ ...this.current, paused: result.paused, uplinkClockMs: result.uplinkClockMs, downlinkClockMs: result.downlinkClockMs, telemetry: result.telemetry, segments: result.segments, error: result.last_error ?? undefined })
    } catch (error) {
      return this.publish({ ...this.current, error: this.detail(error, 'meeting.pipelineFailed') })
    }
  }

  private async connect(active: ActiveMeeting, surface: MeetingSurface, paused: boolean) {
    const { id, session, settings, uplink, downlink } = active
    const offline = surface === 'meeting' && !!settings.offline
    if (surface === 'meeting' && settings.saveTranscript && this.records && !this.archive) {
      const meta = await this.records.begin({
        sourceLanguage: offline ? settings.remoteLanguage : settings.localLanguage,
        targetLanguage: offline ? settings.localLanguage : settings.remoteLanguage,
        sourceKind: 'conversation', recordAudio: false,
      })
      this.records.attach(meta.meetingId, session)
      this.archive = { id: meta.meetingId, session, uplink: 0, downlink: 0, missing: false, writes: Promise.resolve() }
    }
    if (this.archive) this.archive.uplink = this.archive.downlink = 0
    this.abortStart = new AbortController()
    if (this.stopping) throw new MeetingModeError({ key: 'meeting.stopFailed' })
    const result = await this.request('POST', {
      command_id: id, uplink: uplink?.config, downlink: downlink?.config, offline, paused,
      started_at_ms: active.startedAt,
      uplink_output_id: uplink?.config.required_outputs.includes('audio')
        ? offline ? settings.headphonesId : settings.uplinkOutputId : '',
      downlink_output_id: downlink?.config.required_outputs.includes('audio') ? settings.headphonesId : '',
      passthrough_key: !offline && uplink?.config.required_outputs.includes('audio') && process.platform === 'win32' ? settings.passthroughKey : '',
    }, { ...(uplink?.headers ?? downlink?.headers), 'x-nola-meeting-surface': surface,
      ...(settings.saveTranscript && this.archive && { 'x-nola-archive': '1' }) })
    if (this.active !== active) throw new MeetingModeError({ key: 'meeting.backendUnavailable' })
    if (result.state !== 'running') throw new MeetingModeError(result.last_error ?? { key: 'meeting.startFailed' })
    return result
  }

  private running(result: Awaited<ReturnType<MeetingMode['request']>>, error?: MeetingError) {
    return this.publish({
      state: 'running', meetingId: result.meeting_id, recordId: this.archive?.id,
      captionScope: this.current.surface === 'game' ? this.active?.settings.captionScope : undefined,
      paused: result.paused, passthroughActive: result.passthrough_active,
      uplinkClockMs: result.uplinkClockMs, downlinkClockMs: result.downlinkClockMs,
      telemetry: result.telemetry, segments: result.segments, error: error ?? result.last_error ?? undefined,
    })
  }

  update(settings: MeetingModeSettings, surface: MeetingSurface, meetingId: string): Promise<MeetingModeSnapshot> {
    if (!this.active || this.current.surface !== surface || this.active.session !== meetingId
        || this.current.state !== 'running' || this.updating || this.pausing || this.stopping) {
      return Promise.resolve({ ...this.current, error: { key: 'meeting.busy' } })
    }
    const { captionScope, showSpeaker } = settings
    if (isDeepStrictEqual({ ...this.active.settings, captionScope, showSpeaker }, settings)) {
      this.active.settings = settings
      return Promise.resolve(this.publish({ ...this.current, captionScope: surface === 'game' ? captionScope : undefined, error: undefined }))
    }
    clearTimeout(this.poll)
    this.updating = this.replaceRoutes(this.active, settings, surface).finally(() => {
      this.updating = undefined
      this.abortStart = undefined
      if (this.active && !this.stopping) this.schedulePoll()
    })
    return this.updating
  }

  private async replaceRoutes(previous: ActiveMeeting, settings: MeetingModeSettings, surface: MeetingSurface): Promise<MeetingModeSnapshot> {
    let prepared: PreparedMeeting | undefined
    const paused = !!this.current.paused
    try {
      prepared = await this.prepare(settings, surface)
      if (this.active !== previous || this.stopping) return this.current
      // Native capture owns one backend slot. Drain its final archive batch before changing routes.
      const closed = await this.request('DELETE')
      if (this.active !== previous || this.stopping) return this.current
      const history = (closed.segments ?? this.current.segments)?.filter(row => row.isFinal)
      const session = { session: previous.session, startedAt: previous.startedAt, history }
      this.active = { ...prepared, ...session, settings, id: randomUUID() }
      prepared = undefined
      let result
      try {
        result = await this.connect(this.active, surface, paused)
      } catch (error) {
        if (this.stopping || !this.active) {
          previous.releaseTts?.()
          return this.current
        }
        const failed = this.active
        try {
          await this.request('DELETE').catch(cause => {
            if (!(cause instanceof MeetingModeError && cause.detail.key === 'meeting.notFound')) throw cause
          })
          if (!previous.settings.saveTranscript) await this.finalize(true)
          if (this.active !== failed || this.stopping) {
            previous.releaseTts?.()
            return this.current
          }
          failed.releaseTts?.()
          this.active = { ...previous, ...session, id: randomUUID() }
          const restored = await this.connect(this.active, surface, paused)
          return this.stopping ? this.current : this.running(restored, this.detail(error, 'meeting.pipelineFailed'))
        } catch (restoreError) {
          if (this.active === failed) previous.releaseTts?.()
          if (this.stopping || !this.active) return this.current
          return this.publish({ ...this.current, state: 'unknown', error: this.detail(restoreError, 'meeting.startFailed') })
        }
      }
      previous.releaseTts?.()
      if (!settings.saveTranscript) await this.finalize(false)
      return this.stopping ? this.current : this.running(result)
    } catch (error) {
      if (this.stopping || !this.active) return this.current
      return this.publish({ ...this.current, error: this.detail(error, 'meeting.pipelineFailed') })
    } finally {
      prepared?.releaseTts?.()
    }
  }

  private async startGroup(settings: MeetingModeSettings, surface: MeetingSurface): Promise<MeetingModeSnapshot> {
    try {
      const prepared = await this.prepare(settings, surface)
      const { backend, releaseTts } = prepared
      if (this.stopping) {
        releaseTts?.()
        this.release()
        return this.publish({ state: 'idle', passthroughActive: false, meetingId: this.current.meetingId, segments: this.current.segments })
      }
      const id = randomUUID()
      this.active = { ...prepared, id, session: id, startedAt: Date.now(), settings }
      backend.once('exit', this.backendLost)
      const result = await this.connect(this.active, surface, false)
      if (this.stopping) return this.current
      this.lease?.running()
      this.schedulePoll()
      return this.running(result)
    } catch (error) {
      try {
        await this.deleteGroup()
      } catch (cleanupError) {
        console.error('meeting startup cleanup failed', cleanupError)
        if (this.active) {
          this.lease?.running()
          this.schedulePoll()
          return this.publish({ ...this.current, telemetry: undefined, state: 'unknown', passthroughActive: false, error: { key: 'meeting.stopFailed' } })
        }
      }
      this.release()
      if (this.stopping) return this.current
      return this.failure(error, 'meeting.startFailed')
    } finally {
      this.abortStart = undefined
    }
  }

  private async stopGroup(): Promise<MeetingModeSnapshot> {
    if (!this.starting && !this.active) return this.current
    this.publish({ ...this.current, state: 'stopping', passthroughActive: false })
    this.abortStart?.abort()
    await this.starting
    await this.updating
    try {
      await this.deleteGroup()
      this.release()
      return this.publish({ state: 'idle', passthroughActive: false, meetingId: this.current.meetingId, segments: this.current.segments })
    } catch (error) {
      if (!this.active) return this.current
      return this.publish({ ...this.current, telemetry: undefined, state: 'unknown', passthroughActive: false, error: this.detail(error, 'meeting.stopFailed') })
    }
  }

  private async deleteGroup(): Promise<void> {
    if (!this.active) return
    try {
      const result = await this.request('DELETE')
      await this.finalize(result.state !== 'closed')
      this.current = { ...this.current, segments: result.segments ?? this.current.segments }
    }
    catch (error) {
      if (!(error instanceof MeetingModeError && error.detail.key === 'meeting.notFound')) throw error
      await this.finalize(true)
    }
  }

  private schedulePoll(): void {
    clearTimeout(this.poll)
    this.poll = setTimeout(() => {
      const active = this.active
      if (!active) return
      void this.request('GET').then(async result => {
        if (this.active !== active || this.stopping || this.updating) return
        if (result.state === 'preparing') return
        if (result.state !== 'running') {
          await this.finalize(result.state !== 'closed')
          if (this.active !== active || this.stopping) return
          this.release()
          if (result.last_error) this.publish({ ...this.current, state: 'failed', passthroughActive: false, segments: result.segments ?? this.current.segments, error: result.last_error })
          else this.publish({ ...this.current, state: 'idle', error: undefined, passthroughActive: false, segments: result.segments ?? this.current.segments })
          return
        }
        if (this.current.state !== 'running' || result.passthrough_active !== this.current.passthroughActive
            || result.uplinkClockMs !== this.current.uplinkClockMs
            || result.downlinkClockMs !== this.current.downlinkClockMs
            || JSON.stringify(result.telemetry) !== JSON.stringify(this.current.telemetry)
            || result.paused !== this.current.paused
            || JSON.stringify(result.last_error ?? null) !== JSON.stringify(this.current.error ?? null)
            || JSON.stringify(result.segments) !== JSON.stringify(this.current.segments)) {
          if (this.current.state !== 'running') this.lease?.running()
          this.running(result)
        }
      }).catch(error => {
        if (this.active !== active || this.stopping || this.updating) return
        if (error instanceof MeetingModeError && error.detail.key === 'meeting.notFound') this.backendLost()
        else {
          console.error('meeting status request failed', error)
          this.publish({ ...this.current, telemetry: undefined, state: 'unknown', passthroughActive: false, error: { key: 'meeting.backendUnavailable' } })
        }
      }).finally(() => { if (this.active === active && !this.updating) this.schedulePoll() })
    }, 500)
    this.poll.unref()
  }

  private readonly backendLost = () => {
    this.release()
    this.publish({ ...this.current, state: 'failed', passthroughActive: false, error: { key: 'meeting.backendUnavailable' } })
  }

  private release(): void {
    if (this.archive) void this.finalize(true).catch(error => console.error('meeting archive interrupted', error))
    clearTimeout(this.poll)
    this.active?.backend.off('exit', this.backendLost)
    this.active?.releaseTts?.()
    this.active = undefined
    this.lease?.release()
    this.lease = undefined
  }

  private detail(error: unknown, fallback: string): MeetingError {
    if (error instanceof MeetingModeError) return error.detail
    if (error instanceof Error && error.message === 'realtimeGlossarySyncFailed') {
      return { key: 'suite.syncGlossaryFailed', code: 'realtimeGlossarySyncFailed' }
    }
    console.error(fallback, error)
    return { key: fallback }
  }

  private failure(error: unknown, fallback: string): MeetingModeSnapshot {
    return this.publish({ state: 'failed', passthroughActive: false, error: this.detail(error, fallback) })
  }

  private publish(snapshot: MeetingModeSnapshot): MeetingModeSnapshot {
    this.current = { surface: this.current.surface, captionScope: this.current.captionScope, ...snapshot }
    this.changed(this.current, [
      ...this.active?.downlink?.config.target_languages ?? [],
      ...this.active?.uplink?.config.target_languages ?? [],
    ])
    return this.current
  }

  private async finalize(interrupted: boolean) {
    const archive = this.archive
    if (!archive || !this.records) return
    this.archive = undefined
    await archive.writes.catch(() => { archive.missing = true })
    if (interrupted && !archive.uplink && !archive.downlink && !this.records.get(archive.id)?.segmentCount) {
      await this.records.abandon(archive.id)
    } else await this.records.finish(archive.session, interrupted || archive.missing)
  }

  private async request(method: 'GET' | 'POST' | 'DELETE' | 'PATCH', body?: object, headers?: Record<string, string>) {
    const active = this.active
    if (!active?.backend.ready) throw new MeetingModeError({ key: 'meeting.backendUnavailable' })
    const path = method === 'POST' ? '/api/v2/meetings' : `/api/v2/meetings/${active.id}`
    const timeout = AbortSignal.timeout(method === 'POST' ? 180_000 : method === 'DELETE' ? 60_000 : 5000)
    const url = new URL(path, active.backend.baseUrl)
    const record = active.settings.saveTranscript ? this.archive : undefined
    if (record && (method === 'GET' || method === 'DELETE')) {
      url.searchParams.set('uplink_ack', String(record.uplink))
      url.searchParams.set('downlink_ack', String(record.downlink))
    }
    const response = await fetch(url, {
      method, headers: { ...active.backend.authorizationHeader(), ...headers, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: method === 'POST' && this.abortStart ? AbortSignal.any([timeout, this.abortStart.signal]) : timeout,
    })
    const json: unknown = await response.json()
    if (!response.ok) {
      const error = z.object({ error: backendError }).safeParse(json).data?.error
      const detail = error ? meetingFailure(error, active.id, method)
        : { key: method === 'DELETE' ? 'meeting.stopFailed' : 'meeting.startFailed' }
      throw new MeetingModeError(detail)
    }
    const { last_error, archive, ...snapshot } = backendSnapshot.parse(json)
    if (snapshot.meeting_id !== active.id) throw new MeetingModeError({ key: 'meeting.notFound' })
    snapshot.meeting_id = active.session
    if (active.history?.length) snapshot.segments = [...active.history, ...(snapshot.segments ?? [])].slice(-4096)
    if (this.active === active && record && this.archive === record && this.records && record.session === snapshot.meeting_id) {
      const store = this.records
      record.writes = record.writes.catch(() => undefined).then(async () => {
        if (!archive?.uplink && !archive?.downlink) {
          record.missing = true
          if (snapshot.state === 'running') throw new Error('MEETING_ARCHIVE_UNAVAILABLE')
          return
        }
        for (const direction of ['uplink', 'downlink'] as const) {
          const changes = archive[direction]
          if (!changes) continue
          if (changes.missing) record.missing = true
          for (const { seq, row } of changes.entries) {
            if (seq <= record[direction]) continue
            if (seq !== record[direction] + 1 || row.direction !== direction || !row.isFinal) throw new Error('MEETING_ARCHIVE_GAP')
            await store.append(record.session, row)
            record[direction] = seq
          }
          if (record[direction] < changes.cursor) throw new Error('MEETING_ARCHIVE_GAP')
        }
      })
      await record.writes
    }
    return { ...snapshot, last_error: last_error ? meetingFailure(last_error, active.id, method) : last_error }
  }
}
