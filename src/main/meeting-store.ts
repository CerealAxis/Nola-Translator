import type { Dirent } from 'node:fs'
import { appendFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

import type { CaptionSegment, MeetingMeta } from '../shared/contracts'
import { recordEdit, recordInput, type RecordEdit, type RecordHit, type RecordInput } from '../shared/meeting-record'

const META_FILE = 'meeting.json'
const SEGMENTS_FILE = 'segments.jsonl'
const AUDIO_FILE = 'audio.mp3'
const LEGACY_AUDIO_FILE = 'audio.wav'
const MIGRATION_MARKER = 'migrated-history-v1'
const WAV_HEADER_BYTES = 44

function hasMpegAudioFrame(bytes: Buffer): boolean {
  for (let index = 0; index + 3 < bytes.length; index += 1) {
    if (bytes[index] !== 0xff || (bytes[index + 1] & 0xe0) !== 0xe0) continue
    const version = (bytes[index + 1] >> 3) & 0x03
    const layer = (bytes[index + 1] >> 1) & 0x03
    const bitrateIndex = (bytes[index + 2] >> 4) & 0x0f
    const sampleRateIndex = (bytes[index + 2] >> 2) & 0x03
    if (version !== 0x01 && layer !== 0 && bitrateIndex !== 0 && bitrateIndex !== 0x0f && sampleRateIndex !== 0x03) {
      return true
    }
  }
  return false
}

function timestamp(milliseconds: number, decimal: ',' | '.'): string {
  const total = Math.max(0, Math.round(milliseconds))
  const hours = Math.floor(total / 3_600_000)
  const minutes = Math.floor((total % 3_600_000) / 60_000)
  const seconds = Math.floor((total % 60_000) / 1000)
  const millis = total % 1000
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}${decimal}${millis.toString().padStart(3, '0')}`
}

function endTime(segments: CaptionSegment[], index: number): number {
  const segment = segments[index]
  if (segment.endedAtMs !== undefined) return segment.endedAtMs
  const next = segments[index + 1]
  return next ? Math.max(segment.startedAtMs, next.startedAtMs - 1) : segment.startedAtMs + 2000
}

function lines(segment: CaptionSegment): string[] {
  return [
    segment.sourceText,
    ...segment.translations.filter((item) => item.state === 'complete' && item.text).map((item) => item.text as string),
  ]
}

export function exportText(segments: CaptionSegment[]): string {
  return segments.map((segment) => lines(segment).join('\n')).join('\n\n')
}

export function exportMarkdown(segments: CaptionSegment[], untimed = false): string {
  return segments.map(row => (untimed ? '' : `**[${timestamp(row.startedAtMs, '.')}]**  \n`)
    + lines(row).join('\n').replace(/\n/g, '  \n')).join('\n\n')
}

export function exportSrt(segments: CaptionSegment[]): string {
  return segments.map((segment, index) => [
    index + 1,
    `${timestamp(segment.startedAtMs, ',')} --> ${timestamp(endTime(segments, index), ',')}`,
    ...lines(segment),
  ].join('\n')).join('\n\n')
}

export function exportWebVtt(segments: CaptionSegment[]): string {
  const cues = segments.map((segment, index) => [
    `${timestamp(segment.startedAtMs, '.')} --> ${timestamp(endTime(segments, index), '.')}`,
    ...lines(segment),
  ].join('\n')).join('\n\n')
  return `WEBVTT\n\n${cues}`
}

function pad(value: number): string {
  return value.toString().padStart(2, '0')
}

function meetingIdFor(at: Date): string {
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  return `${stamp}-${randomUUID().slice(0, 8)}`
}

function localDayKey(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

function parseSegment(line: string): CaptionSegment | null {
  try {
    const value = JSON.parse(line) as Partial<CaptionSegment>
    if (typeof value?.segmentId !== 'string' || !value.segmentId) return null
    if (typeof value.startedAtMs !== 'number' || !Number.isFinite(value.startedAtMs)) return null
    if (typeof value.sourceText !== 'string') return null
    return {
      ...value,
      revision: typeof value.revision === 'number' ? value.revision : 0,
      isFinal: value.isFinal === true,
      translations: Array.isArray(value.translations) ? value.translations : [],
    } as CaptionSegment
  } catch {
    // A crash mid-append leaves one truncated line; skipping it keeps the rest of the meeting.
    return null
  }
}

function parseSegments(raw: string): CaptionSegment[] {
  const byId = new Map<string, CaptionSegment>()
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue
    const segment = parseSegment(line)
    if (!segment) continue
    const existing = byId.get(segment.segmentId)
    if (existing && existing.revision > segment.revision) continue
    byId.set(segment.segmentId, segment)
  }
  return [...byId.values()].sort((left, right) => left.startedAtMs - right.startedAtMs)
}

async function writeMeta(directory: string, meta: MeetingMeta): Promise<void> {
  const target = join(directory, META_FILE)
  const temporary = `${target}.tmp`
  await writeFile(temporary, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  await rename(temporary, target)
}

function applyEdits(rows: CaptionSegment[], edits: RecordEdit[]) {
  const byId = new Map(rows.map(row => [row.segmentId, row]))
  for (const edit of edits) {
    if (edit.kind === 'undo') continue
    for (const id of edit.ids) {
      const row = byId.get(id)
      if (!row) continue
      if (edit.kind === 'flag') row.review = edit.value
      if (edit.kind === 'speaker') {
        row.speakerName = edit.name
        if (edit.speaker) {
          row.speakerId = edit.speaker
          row.speakerNumber = edit.number
        }
      }
      if (edit.kind === 'correct') {
        if (edit.find && row.corrected) continue
        const target = row.translations.find(t => t.targetLanguage === edit.language)
        const original = edit.inSource ? row.sourceText : target?.text ?? ''
        if (edit.find && !original.includes(edit.find)) continue
        const text = edit.find ? original.split(edit.find).join(edit.value) : edit.value
        if (edit.source !== undefined) row.sourceText = edit.source
        if (edit.inSource) row.sourceText = text
        else if (edit.language) row.translations = [...row.translations.filter(t => t !== target),
          { targetLanguage: edit.language, text, state: 'complete', provider: 'manual' }]
        if (!edit.find) row.corrected = true
        row.revision++
      }
    }
  }
  return rows
}

export class MeetingStore {
  private readonly index = new Map<string, { meta: MeetingMeta; speaker: string; lines: Omit<RecordHit, 'meetingId'>[] }>()
  private readonly cache = new Map<string, MeetingMeta>()
  private readonly queues = new Map<string, Promise<unknown>>()
  /** sessionId -> meetingId, for meetings still recording. */
  private readonly open = new Map<string, string>()
  private readonly recorded = new Map<string, Map<string, { revision: number; signature: string }>>()

  constructor(private readonly root: string) {}

  async flush(): Promise<void> { await Promise.all(this.queues.values()) }

  private directory(meetingId: string): string {
    return join(this.root, meetingId)
  }

  /** One writer per meeting: caption finals arrive several per second and must not interleave. */
  private serialize<T>(meetingId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(meetingId) ?? Promise.resolve()
    const next = previous.then(task, task)
    this.queues.set(meetingId, next.catch(() => undefined))
    return next
  }

  async initialize(legacyHistoryPath?: string): Promise<void> {
    await mkdir(this.root, { recursive: true })
    await this.loadAll()
    if (legacyHistoryPath) await this.migrateLegacyHistory(legacyHistoryPath)
  }

  private async loadAll(): Promise<void> {
    let entries: Dirent[]
    try {
      entries = await readdir(this.root, { withFileTypes: true })
    } catch {
      return
    }
    const metas = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map(async (entry) => {
          try {
            const raw = await readFile(join(this.root, String(entry.name), META_FILE), 'utf8')
            const meta = JSON.parse(raw) as MeetingMeta
            return meta?.meetingId === entry.name ? meta : null
          } catch {
            return null
          }
        }),
    )
    const validatedMetas = await Promise.all(metas.map(async (meta) => {
      if (!meta) return null
      const audio = await this.resolveAudio(meta)
      return { ...meta, ...audio }
    }))
    this.cache.clear()
    for (const meta of validatedMetas) if (meta) this.cache.set(meta.meetingId, meta)
    await this.reconcileInterrupted()
  }

  /**
   * `loadAll` runs once per process at startup, so a meta still reading `running` belongs to a
   * session the previous process died with: left alone it keeps no `endedAtMs` and the list shows
   * it in progress forever, and `open` is in-memory only, so no later `finish` can repair it.
   * Only running -> interrupted is written; completed records stay untouched on disk.
   */
  private async reconcileInterrupted(): Promise<void> {
    for (const meta of [...this.cache.values()]) {
      const state = meta.state ?? (meta.endedAtMs === undefined ? 'running' : 'completed')
      if (state !== 'running') continue
      const next: MeetingMeta = { ...meta, state: 'interrupted' }
      const segments = await this.segments(meta.meetingId)
      next.segmentCount = segments.length
      if (segments.length) {
        next.contentStartedAtMs = segments[0].startedAtMs
        next.contentEndedAtMs = segments.reduce((end, item) => Math.max(end, item.endedAtMs ?? item.startedAtMs), 0)
        next.durationMs = Math.max(0, next.contentEndedAtMs - next.contentStartedAtMs)
        next.endedAtMs = next.startedAtMs + next.contentEndedAtMs
      }
      this.cache.set(meta.meetingId, next)
      try {
        await this.serialize(meta.meetingId, () => writeMeta(this.directory(meta.meetingId), next))
      } catch (error) {
        // The in-memory entry is already correct, so a read-only directory only costs a stale file.
        console.error('meeting interrupted rewrite failed', error)
      }
    }
  }

  private async migrateLegacyHistory(legacyPath: string): Promise<void> {
    if (this.cache.size > 0) return
    const marker = join(this.root, MIGRATION_MARKER)
    try {
      await stat(marker)
      return
    } catch {
      // No marker yet, so the flat legacy history may still be waiting to be imported.
    }
    let raw: string
    try {
      raw = await readFile(legacyPath, 'utf8')
    } catch {
      return
    }
    const segments = parseSegments(raw).filter(segment => segment.isFinal)
    await writeFile(marker, new Date().toISOString(), 'utf8')
    if (segments.length === 0) return
    const startedAtMs = Date.now()
    const meetingId = `legacy-${meetingIdFor(new Date(startedAtMs))}`
    const first = segments[0]
    const last = segments[segments.length - 1]
    const contentStartedAtMs = first.startedAtMs
    const contentEndedAtMs = last.endedAtMs ?? last.startedAtMs
    const meta: MeetingMeta = {
      meetingId,
      title: '',
      titleIsCustom: false,
      startedAtMs,
      endedAtMs: startedAtMs + contentEndedAtMs,
      durationMs: Math.max(0, contentEndedAtMs - contentStartedAtMs),
      daySequence: 0,
      segmentCount: segments.length,
      sourceLanguage: segments.find(segment => segment.sourceLanguage)?.sourceLanguage ?? 'auto',
      targetLanguage: segments[0].translations[0]?.targetLanguage ?? 'zh',
      contentStartedAtMs,
      contentEndedAtMs,
    }
    const directory = this.directory(meetingId)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, SEGMENTS_FILE), segments.map(segment => JSON.stringify(segment)).join('\n') + '\n', 'utf8')
    await writeMeta(directory, meta)
    this.cache.set(meetingId, meta)
  }

  private nextDaySequence(at: number): number {
    const day = localDayKey(at)
    return [...this.cache.values()].filter((meta) => localDayKey(meta.startedAtMs) === day).length
  }

  recordingPathFor(meetingId: string): string {
    return join(this.directory(meetingId), AUDIO_FILE)
  }

  /** Resolves a meeting id that arrived from a renderer-controlled URL; traversal is rejected here. */
  audioPathFor(meetingId: string): string | null {
    if (!/^[0-9A-Za-z-]{1,64}$/.test(meetingId)) return null
    const meta = this.cache.get(meetingId)
    if (!meta?.audioFile) return null
    return join(this.directory(meetingId), meta.audioFile)
  }

  async begin(input: {
    sourceLanguage: string
    targetLanguage: string
    recordAudio: boolean
    sourceKind?: 'conversation' | 'browser'
    game?: { id: string; name: string }
  }): Promise<MeetingMeta> {
    const startedAtMs = Date.now()
    const meetingId = meetingIdFor(new Date(startedAtMs))
    const meta: MeetingMeta = {
      meetingId,
      title: input.game?.name ?? '',
      titleIsCustom: !!input.game,
      ...(input.game && { sourceKind: 'game' as const, gameId: input.game.id }),
      ...(input.sourceKind && { sourceKind: input.sourceKind }),
      ...(input.recordAudio && { audioClock: 'capture' as const }),
      startedAtMs,
      state: 'running',
      durationMs: 0,
      daySequence: this.nextDaySequence(startedAtMs),
      segmentCount: 0,
      sourceLanguage: input.sourceLanguage,
      targetLanguage: input.targetLanguage,
      ...(input.recordAudio ? { audioFile: AUDIO_FILE } : {}),
    }
    await this.serialize(meetingId, async () => {
      await mkdir(this.directory(meetingId), { recursive: true })
      await writeMeta(this.directory(meetingId), meta)
    })
    this.cache.set(meetingId, meta)
    return meta
  }

  /** The engine names the session, so a meeting only becomes "recording" once the start succeeded. */
  attach(meetingId: string, sessionId: string): void {
    this.open.set(sessionId, meetingId)
  }

  async append(sessionId: string, segment: CaptionSegment): Promise<void> {
    if (!segment.isFinal) return
    const meetingId = this.open.get(sessionId)
    if (!meetingId) return
    await this.serialize(meetingId, async () => {
      // A meeting whose record is already final takes no more segments.
      if (this.cache.get(meetingId)?.state === 'completed') return
      const ledger = this.recorded.get(meetingId) ?? new Map<string, { revision: number; signature: string }>()
      this.recorded.set(meetingId, ledger)
      const previous = ledger.get(segment.segmentId)
      if (previous && previous.revision > segment.revision) return
      // Preserve confirmed speech immediately, but keep token-by-token updates out of the transcript log.
      const stored: CaptionSegment = { ...segment, translations: segment.translations.map(item =>
        item.state === 'pending' ? { ...item, text: undefined } : item,
      ) }
      const signature = createHash('sha256').update(JSON.stringify({ ...stored, revision: 0 })).digest('hex')
      if (previous?.signature === signature) {
        ledger.set(segment.segmentId, { revision: segment.revision, signature })
        return
      }
      await appendFile(join(this.directory(meetingId), SEGMENTS_FILE), `${JSON.stringify(stored)}\n`, 'utf8')
      ledger.set(segment.segmentId, { revision: segment.revision, signature })
      const meta = this.cache.get(meetingId)
      if (!meta) return
      /*
       * The content interval covers confirmed segments only, the same batch written to
       * `segments.jsonl`, so duration and captions describe one span. Audio t=0 is when capture
       * produced its first frame; the player aligns captions through `contentStartedAtMs`.
       */
      const end = segment.endedAtMs ?? segment.startedAtMs
      this.cache.set(meetingId, {
        ...meta,
        segmentCount: meta.segmentCount + (previous ? 0 : 1),
        contentStartedAtMs: meta.contentStartedAtMs === undefined
          ? segment.startedAtMs
          : Math.min(meta.contentStartedAtMs, segment.startedAtMs),
        contentEndedAtMs: meta.contentEndedAtMs === undefined
          ? end
          : Math.max(meta.contentEndedAtMs, end),
      })
    })
  }

  async finish(sessionId: string, interrupted = false): Promise<MeetingMeta | null> {
    const meetingId = this.open.get(sessionId)
    if (!meetingId) return null
    return this.serialize(meetingId, async () => {
      const meta = this.cache.get(meetingId)
      if (!meta) {
        this.open.delete(sessionId)
        return null
      }
      // A second finalize for the same session reuses the record that is already written.
      if (meta.state === 'completed') {
        this.open.delete(sessionId)
        return meta
      }
      const audio = await this.resolveAudio(meta)
      /*
       * Both the end instant and the duration come from the content span, never from the wall
       * clock at finalize time. Pausing stops the capture and shifts the engine's caption clock
       * forward, so neither the audio nor the content span contains the paused time: four minutes
       * paused and then ninety minutes of speech is a ninety-minute meeting.
       *
       * With no segments at all: the audio length if there is audio, the wall clock otherwise —
       * a slightly long number beats showing 00:00 as if the recording were broken.
       */
      const started = meta.contentStartedAtMs
      const ended = meta.contentEndedAtMs
      const endedAtMs = ended === undefined ? Date.now() : meta.startedAtMs + ended
      const durationMs = started !== undefined && ended !== undefined
        ? ended - started
        : audio.audioDurationMs ?? Math.max(0, Date.now() - meta.startedAtMs)
      const next: MeetingMeta = {
        ...meta,
        endedAtMs,
        state: interrupted ? 'interrupted' : 'completed',
        durationMs: Math.max(0, durationMs),
        ...audio,
      }
      await writeMeta(this.directory(meetingId), next)
      this.cache.set(meetingId, next)
      this.recorded.delete(meetingId)
      // The session stays attached to its meeting until the record is on disk, so a failed write
      // leaves the meeting open for another finalize instead of stranding it in the running state.
      this.open.delete(sessionId)
      return next
    })
  }

  /** Called when the engine never started the session: `begin()` already wrote the meeting, so remove it rather than list an empty one. */
  async abandon(meetingId: string): Promise<void> {
    for (const [sessionId, value] of [...this.open]) if (value === meetingId) this.open.delete(sessionId)
    await this.serialize(meetingId, async () => {
      this.cache.delete(meetingId)
      this.recorded.delete(meetingId)
      await rm(this.directory(meetingId), { recursive: true, force: true })
    })
  }

  /** Validate the encoded stream before exposing it to the media player. */
  private async resolveAudio(
    meta: MeetingMeta,
  ): Promise<{ audioFile?: string; audioDurationMs?: number }> {
    if (meta.audioFile !== AUDIO_FILE && meta.audioFile !== LEGACY_AUDIO_FILE) {
      return { audioFile: undefined, audioDurationMs: undefined }
    }
    const path = join(this.directory(meta.meetingId), meta.audioFile)
    try {
      const handle = await open(path, 'r')
      try {
        const file = await handle.stat()
        if (meta.audioFile === AUDIO_FILE) {
          if (file.size < 4) return { audioFile: undefined, audioDurationMs: undefined }
          const prefix = Buffer.alloc(Math.min(file.size, 64 * 1024))
          const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0)
          const hasFrame = hasMpegAudioFrame(prefix.subarray(0, bytesRead))
          return hasFrame
            ? { audioFile: meta.audioFile }
            : { audioFile: undefined, audioDurationMs: undefined }
        }
        const header = Buffer.alloc(WAV_HEADER_BYTES)
        const { bytesRead } = await handle.read(header, 0, WAV_HEADER_BYTES, 0)
        const channels = header.readUInt16LE(22)
        const sampleRate = header.readUInt32LE(24)
        const byteRate = header.readUInt32LE(28)
        const blockAlign = header.readUInt16LE(32)
        const bytesPerSecond = sampleRate * blockAlign
        if (bytesRead !== WAV_HEADER_BYTES
          || header.toString('ascii', 0, 4) !== 'RIFF'
          || header.toString('ascii', 8, 12) !== 'WAVE'
          || header.toString('ascii', 12, 16) !== 'fmt '
          || header.readUInt32LE(16) !== 16
          || header.readUInt16LE(20) !== 1
          || channels < 1
          || sampleRate < 1
          || byteRate !== bytesPerSecond
          || blockAlign !== channels * 2
          || header.readUInt16LE(34) !== 16
          || header.toString('ascii', 36, 40) !== 'data') {
          return { audioFile: undefined, audioDurationMs: undefined }
        }
        const dataBytes = header.readUInt32LE(40)
        if (dataBytes === 0 || dataBytes % blockAlign !== 0 || file.size < WAV_HEADER_BYTES + dataBytes) {
          return { audioFile: undefined, audioDurationMs: undefined }
        }
        return { audioFile: meta.audioFile, audioDurationMs: Math.round((dataBytes / bytesPerSecond) * 1000) }
      } finally {
        await handle.close()
      }
    } catch {
      return { audioFile: undefined, audioDurationMs: undefined }
    }
  }

  list(): MeetingMeta[] {
    return [...this.cache.values()].sort((left, right) => right.startedAtMs - left.startedAtMs)
  }

  get(meetingId: string): MeetingMeta | null {
    return this.cache.get(meetingId) ?? null
  }

  private async edits(meetingId: string): Promise<RecordEdit[]> {
    try {
      return recordEdit.array().parse(JSON.parse(await readFile(join(this.directory(meetingId), 'edits.json'), 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  async segments(meetingId: string): Promise<CaptionSegment[]> {
    if (!this.cache.has(meetingId)) return []
    try {
      const rows = parseSegments(await readFile(join(this.directory(meetingId), SEGMENTS_FILE), 'utf8'))
      return applyEdits(rows, await this.edits(meetingId))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  async edit(meetingId: string, edit: RecordEdit) {
    return this.serialize(meetingId, async () => {
      const meta = this.get(meetingId)
      if (!meta) throw new Error('MEETING_NOT_FOUND')
      const history = await this.edits(meetingId)
      if (edit.kind === 'undo') history.pop()
      else history.push(edit)
      const file = join(this.directory(meetingId), 'edits.json')
      await writeFile(file + '.tmp', JSON.stringify(history), 'utf8')
      await rename(file + '.tmp', file)
      const next = { ...meta, editVersion: history.length }
      this.cache.set(meetingId, next)
      await writeMeta(this.directory(meetingId), next)
      return next
    })
  }

  async search(query: string, speaker = 'Speaker {number}', unknown = 'Unknown speaker') {
    const needle = query.trim().toLowerCase()
    const hits: RecordHit[] = []
    if (!needle) return hits
    for (const meta of this.list()) {
      const meetingId = meta.meetingId
      let entry = this.index.get(meetingId)
      if (entry?.meta !== meta || entry.speaker !== speaker) {
        const lines: Omit<RecordHit, 'meetingId'>[] = []
        if (meta.notes) lines.push({ fragment: meta.notes })
        for (const row of await this.segments(meetingId)) {
          const id = row.segmentId
          lines.push({ id, fragment: row.sourceText })
          lines.push({ id, fragment: row.speakerName || (row.speakerNumber
            ? speaker.replace('{number}', String(row.speakerNumber)) : unknown) })
          for (const target of row.translations) {
            if (target.text) lines.push({ id, fragment: target.text, language: target.targetLanguage })
          }
        }
        entry = { meta, speaker, lines }
        if (this.cache.get(meetingId) === meta) this.index.set(meetingId, entry)
      }
      for (const line of entry.lines) {
        const pos = line.fragment.toLowerCase().indexOf(needle)
        if (pos < 0) continue
        hits.push({ meetingId, ...line, fragment: line.fragment.slice(Math.max(0, pos - 30), pos + needle.length + 40) })
        break
      }
    }
    return hits
  }

  async importCaptions(input: RecordInput): Promise<MeetingMeta> {
    const { title, sourceLanguage, targetLanguage, cues } = recordInput.parse(input)
    const meta = await this.begin({ sourceLanguage, targetLanguage, recordAudio: false,
      sourceKind: cues.some(row => row.direction) ? 'conversation' : 'browser' })
    try {
      const rows: CaptionSegment[] = cues.map((cue, i) => ({
        segmentId: String(i), revision: 1, isFinal: true, direction: cue.direction,
        startedAtMs: Math.round(cue.start * 1000), endedAtMs: Math.round(cue.end * 1000),
        sourceText: cue.source, sourceLanguage: cue.sourceLanguage ?? (cue.direction === 'downlink' ? targetLanguage : sourceLanguage),
        translations: cue.target ? [{ text: cue.target, provider: 'caption', state: 'complete',
          targetLanguage: cue.targetLanguage ?? (cue.direction === 'downlink' ? sourceLanguage : targetLanguage) }] : [],
      }))
      const first = rows.reduce((t, row) => Math.min(t, row.startedAtMs), Infinity)
      const last = rows.reduce((t, row) => Math.max(t, row.endedAtMs ?? row.startedAtMs), 0)
      const next: MeetingMeta = { ...meta, title: title.trim().slice(0, 120), titleIsCustom: !!title.trim(),
        ...(last === 0 && { untimed: true }),
        segmentCount: rows.length, contentStartedAtMs: first, contentEndedAtMs: last, durationMs: last - first,
        endedAtMs: Date.now(), state: 'completed' }
      const dir = this.directory(meta.meetingId)
      await writeFile(join(dir, SEGMENTS_FILE), rows.map(row => JSON.stringify(row)).join('\n') + '\n', 'utf8')
      await writeMeta(dir, next)
      this.cache.set(meta.meetingId, next)
      return next
    } catch (error) {
      await this.abandon(meta.meetingId)
      throw error
    }
  }

  async rename(meetingId: string, title: string): Promise<MeetingMeta | null> {
    const trimmed = title.trim()
    if (!trimmed) throw new Error('MEETING_NAME_EMPTY')
    return this.serialize(meetingId, async () => {
      const meta = this.cache.get(meetingId)
      if (!meta) return null
      const next: MeetingMeta = { ...meta, title: trimmed.slice(0, 120), titleIsCustom: true }
      await writeMeta(this.directory(meetingId), next)
      this.cache.set(meetingId, next)
      return next
    })
  }

  async setNotes(meetingId: string, notes: string): Promise<MeetingMeta | null> {
    const value = notes.trim() ? notes : undefined
    return this.serialize(meetingId, async () => {
      const meta = this.cache.get(meetingId)
      if (!meta) return null
      const next: MeetingMeta = { ...meta, notes: value }
      await writeMeta(this.directory(meetingId), next)
      this.cache.set(meetingId, next)
      return next
    })
  }

  async remove(meetingId: string): Promise<void> {
    const meta = this.cache.get(meetingId)
    if (meta?.sourceKind === 'conversation' && meta.state === 'running') throw new Error('MEETING_IN_PROGRESS')
    this.open.delete([...this.open.entries()].find(([, value]) => value === meetingId)?.[0] ?? '')
    await this.serialize(meetingId, async () => {
      this.cache.delete(meetingId)
      this.index.delete(meetingId)
      await rm(this.directory(meetingId), { recursive: true, force: true })
    })
  }
}

export const MEETING_AUDIO_FILE = AUDIO_FILE
export const MEETING_SEGMENTS_FILE = SEGMENTS_FILE
