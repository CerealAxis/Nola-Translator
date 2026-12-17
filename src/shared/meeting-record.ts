import { z } from 'zod'
import type { CaptionSegment } from './contracts'

export const minuteSections = ['overview', 'decisions', 'tasks', 'questions'] as const
export const meetingMinutes = z.array(z.object({
  section: z.enum(minuteSections), text: z.string().trim().min(1).max(2000),
})).min(1).max(2000)
export type MeetingMinutes = z.infer<typeof meetingMinutes>

const text = z.string().max(64000)
const ids = z.array(z.string().min(1).max(512)).min(1).max(100000)
const direction = z.enum(['uplink', 'downlink'])
export const recordInput = z.object({
  title: z.string().max(240), sourceLanguage: z.string().max(32), targetLanguage: z.string().max(32),
  cues: z.array(z.object({
    start: z.number().nonnegative(), end: z.number().nonnegative(), source: text, target: text,
    direction: direction.optional(),
    sourceLanguage: z.string().min(1).max(32).optional(), targetLanguage: z.string().min(1).max(32).optional(),
  })).min(1).max(100000).refine(cues => cues.every(row => row.end > row.start)
    || cues.every(row => !row.direction && row.start === 0 && row.end === 0)),
})
export type RecordInput = z.infer<typeof recordInput>

export const recordEdit = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('flag'), ids, value: z.boolean() }),
  z.object({ kind: z.literal('assign'), ids: ids.length(1), speaker: z.string().min(1).max(512),
    number: z.number().int().positive(), name: z.string().trim().min(1).max(100).optional() }),
  z.object({ kind: z.literal('speaker'), ids, name: z.string().trim().min(1).max(100),
    speaker: z.string().max(512).optional(), number: z.number().int().positive().optional() }),
  z.object({ kind: z.literal('correct'), ids, language: z.string().max(32), source: text.optional(),
    value: text, find: text.min(1).optional(), inSource: z.boolean().optional() }),
  z.object({ kind: z.literal('undo') }),
])
export type RecordEdit = z.infer<typeof recordEdit>
export const exportOptions = z.object({
  ids: ids.optional(), language: z.string().max(32).optional(),
  direction: direction.optional(), order: z.enum(['both', 'source', 'target', 'reverse']),
  speakers: z.boolean(), labels: z.tuple([z.string().max(60), z.string().max(60), z.string().max(60), z.string().max(60)]),
})
export type RecordExport = z.infer<typeof exportOptions>

export function speakerLabel(row: CaptionSegment, labels: RecordExport['labels']) {
  const side = row.direction === 'uplink' ? labels[0] : row.direction === 'downlink' ? labels[1] : ''
  const who = row.speakerName || (row.speakerNumber ? labels[2].replace('{number}', String(row.speakerNumber)) : labels[3])
  return [side, who].filter(Boolean).join(' · ')
}

export function cueEnd(rows: CaptionSegment[], index: number) {
  const row = rows[index]
  return Math.max(row.startedAtMs + 1, row.endedAtMs ?? rows[index + 1]?.startedAtMs ?? row.startedAtMs + 2000)
}

export function projectExport(rows: CaptionSegment[], options: RecordExport) {
  const selected = options.ids && new Set(options.ids)
  return rows.flatMap((row, index) => {
    if (selected && !selected.has(row.segmentId) || options.direction && row.direction !== options.direction) return []
    const targets = row.translations.filter(item => item.state === 'complete' && item.text
      && (!options.language || options.language === item.targetLanguage))
    const source = options.order === 'target' ? [] : [row.sourceText]
    const translated = options.order === 'source' ? [] : targets.map(item => item.text)
    const text = (options.order === 'reverse' ? [...translated, ...source] : [...source, ...translated]).filter(Boolean).join('\n')
    if (!text) return []
    const speaker = options.speakers ? speakerLabel(row, options.labels) : ''
    return [{ ...row, endedAtMs: cueEnd(rows, index), sourceText: speaker ? '[' + speaker + '] ' + text : text, translations: [] }]
  })
}

export interface RecordHit { meetingId: string; id?: string; fragment: string; language?: string }
