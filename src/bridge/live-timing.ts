import { z } from 'zod'
import type { PlaybackAck } from '../renderer/bridge/realtime-playback'
import type { LiveMeasure } from '../shared/gateway-performance'

const observation = z.object({
  recording_offset_sample: z.number().nullish(),
  kind: z.string(), at_ms: z.number(), through_sample: z.number().optional().nullable(),
  min: z.number().nullish(), max: z.number().nullish(), duration_ms: z.number().nullish(),
  audio_stream_id: z.string().nullish(), segment_id: z.string().nullish(), audio_ms: z.number().nullish(),
})
type Stage = LiveMeasure['stage']
type Row = { start?: number; committed?: boolean } & Partial<Record<Stage, number>>

let latest: LiveTiming | undefined
export const liveMeasures = () => latest?.measures()

export class LiveTiming {
  private origin?: number
  recordingOffsetMs?: number
  elapsedMs = 0
  private lastInput = 0
  private lastUpdate = 0
  private readonly rows = new Map<string, Row>()
  private readonly pending = new Map<string, { segment?: string; duration: number }>()
  private playing?: string
  private readonly streamSchedule = new Map<string, number>()
  private queued = 0
  private lastSound = 0
  private lastSignal?: 'silent' | 'sound'
  private stopped = false

  constructor(private readonly speech: boolean, private readonly translated: boolean) {
    latest = this
  }

  get clock() {
    if (this.origin === undefined || Math.abs(Date.now() - this.lastInput) > 500) return
    return Math.ceil(Date.now() - this.origin)
  }

  get speechState() {
    let backlogMs = this.queued
    for (const [stream, audio] of this.pending) {
      if (stream !== this.playing) backlogMs += audio.duration
      else if (this.streamSchedule.has(stream)) {
        backlogMs += Math.max(0, this.streamSchedule.get(stream)! - performance.now())
      }
    }
    const segmentId = this.playing ? this.pending.get(this.playing)?.segment : undefined
    return { backlogMs: Math.round(backlogMs), segmentId }
  }

  streamChunk(id: string, duration: number) {
    const now = performance.now()
    this.streamSchedule.set(id, Math.max(now, this.streamSchedule.get(id) ?? 0) + duration)
  }

  observe(payload: unknown) {
    const event = observation.parse(payload)
    if (event.kind === 'audio_ready' && event.audio_stream_id) {
      const id = event.audio_stream_id
      const segment = event.segment_id || undefined
      if (segment) this.row(segment).packet ??= event.at_ms
      const item = this.pending.get(id) ?? { segment, duration: 0 }
      item.duration += event.audio_ms ?? 0
      item.segment ??= segment
      this.pending.set(id, item)
      return
    }
    if (event.kind !== 'input' || !event.through_sample) return
    this.queued = event.audio_ms ?? 0
    this.lastInput = event.at_ms + (event.duration_ms ?? 0)
    this.elapsedMs = event.through_sample / 16
    this.recordingOffsetMs = event.recording_offset_sample == null ? undefined : event.recording_offset_sample / 16
    this.origin = this.lastInput - this.elapsedMs
    if (Math.max(Math.abs(event.min ?? 0), Math.abs(event.max ?? 0)) > 0.006) this.lastSound = this.lastInput
    const signal = this.lastInput - this.lastSound < 400 ? 'sound' : 'silent'
    if (this.lastSignal === signal && this.lastInput - this.lastUpdate < 500) return
    this.lastSignal = signal
    this.lastUpdate = this.lastInput
    return signal
  }

  source(segment: string, sample: number | undefined, committed: boolean) {
    const row = this.row(segment)
    if (sample !== undefined && this.origin !== undefined) row.start ??= this.origin + sample / 16
    if (committed) row.committed = true
  }

  target(segment: string, final: boolean) {
    const row = this.row(segment)
    row.first ??= Date.now()
    if (final) row.final ??= Date.now()
  }

  ack(ack: PlaybackAck) {
    const id = ack.audioStreamId
    if (ack.state === 'started') {
      this.playing = id
      const segment = this.pending.get(id)?.segment
      if (segment) this.row(segment).played ??= Date.now()
    } else {
      this.pending.delete(id)
      this.streamSchedule.delete(id)
      if (id === this.playing) this.playing = undefined
    }
  }

  clearSpeech() {
    this.pending.clear()
    this.streamSchedule.clear()
    this.queued = 0
    this.playing = undefined
  }

  resetEpoch() {
    this.pause()
    this.recordingOffsetMs = undefined
    this.elapsedMs = 0
  }

  pause() {
    this.origin = undefined
    this.lastSound = this.lastUpdate = 0
    this.clearSpeech()
  }

  close() {
    this.stopped = true
    this.pause()
  }

  private row(id: string) {
    let row = this.rows.get(id)
    if (!row) {
      if (this.rows.size >= 2000) this.rows.delete(this.rows.keys().next().value!)
      this.rows.set(id, row = {})
    }
    return row
  }

  measures(): LiveMeasure[] {
    if (!this.translated) return []
    const stages = ['first', 'packet', 'played', 'final'] as const
    const rows = Array.from(this.rows.values()).filter(row => row.committed && row.start !== undefined)
    return stages.map(stage => {
      const applicable = (this.speech || stage === 'first' || stage === 'final')
        && (rows.length > 0 || this.rows.size === 0)
      const values = rows.flatMap(row => row[stage] !== undefined && row[stage] >= row.start! ? [row[stage] - row.start!] : [])
        .sort((a, b) => a - b)
      const percentile = (q: number) => values.length ? Math.round(values[Math.ceil(q * values.length) - 1]) : undefined
      const total = applicable ? rows.length : 0
      return { stage, applicable, total, count: values.length, p50: percentile(.5), p95: percentile(.95),
        failed: this.stopped && applicable ? total - values.length : undefined }
    })
  }
}
