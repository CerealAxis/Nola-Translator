import { z } from 'zod'
import { videoRequestSchema, type VideoCue, type VideoProgress } from './video-translation'
import { missing, subtitleFormats } from './video-subtitles'

const id = z.string().uuid()
const lang = z.string().regex(/^[a-zA-Z][a-zA-Z0-9-]{0,31}$/)
const rows = videoRequestSchema.shape.cues
export const videoProjectSchema = videoRequestSchema.omit({ action: true }).extend({
  id, source: lang, target: lang, version: z.number().int().nonnegative(),
  name: z.string().min(1).max(512), origin: z.string().max(1024).optional(),
  encoding: z.string().max(32).optional(), raw: z.string().max(32 * 1024 * 1024).optional(),
  tracks: z.record(lang, rows), previous: z.record(lang, rows),
  hiddenRows: z.record(lang, rows).optional(), media: z.string().max(512).optional(),
})

export type VideoProject = z.infer<typeof videoProjectSchema>
export type TaskState = 'ready' | 'running' | 'paused' | 'failed' | 'partial' | 'completed' | 'cancelled'
export type VideoOutput = { language: string; mode: string; file: string }
export type JobSummary = {
  id: string; name: string; media?: string; state: TaskState; languages: string[]
  outputs: VideoOutput[]; counts: Record<string, number>; failed: string[]; current?: string; total: number
  pending?: boolean; error?: string; progress?: VideoProgress
}
export type SavedVideoProject = Pick<JobSummary, 'id' | 'name'>
export type VideoMemory = { source: string; target: string; original: string; translation: string; project: string; signature: string }
export type VideoUpdate = {
  summary: JobSummary; language?: string; changes?: VideoCue[]; replace?: boolean; previous?: VideoCue[]
}
export const videoCommandSchema = z.object({
  action: z.enum(['current', 'open', 'list', 'save', 'folder', 'run', 'pause', 'cancel',
    'export', 'render', 'preview', 'wave', 'compare', 'remember', 'forget', 'terms', 'copy', 'clean']),
  id: id.optional(), project: videoProjectSchema.optional(),
  modes: z.array(z.enum(['source', 'target', 'both'])).max(3).optional(),
  format: z.enum([...subtitleFormats, 'txt']).optional(), fallback: z.boolean().optional(), utf8: z.boolean().optional(),
  folder: z.string().max(8192).optional(), selected: z.array(z.string().max(96)).max(100000).optional(),
  model: z.string().max(512).optional(), redo: z.boolean().optional(), recognize: z.boolean().optional(),
  notes: z.boolean().optional(), at: z.number().nonnegative().optional(), memory: z.object({ source: lang, target: lang, original: z.string().max(64000),
    translation: z.string().max(64000), project: id, signature: z.string().max(128) }).optional(),
})
export type VideoCommand = z.infer<typeof videoCommandSchema>
export type VideoReply = {
  project?: VideoProject; summary?: JobSummary; mediaUrl?: string; duplicate?: string; cancelled?: boolean
  projects?: SavedVideoProject[]
  path?: string; suggestions?: VideoCue[]; memory?: VideoMemory[]
  levels?: number[]; image?: string; fonts?: string[]; candidates?: Array<{ word: string; count: number; sample: string }>
}

export function switchTrack(project: VideoProject, target: string): VideoProject {
  if (target === project.target) return project
  const tracks = { ...project.tracks, [project.target]: project.cues }
  const current = new Map([...(project.hiddenRows?.[target] ?? []), ...(tracks[target] ?? [])].map(cue => [cue.id, cue]))
  delete tracks[target]
  const cues = project.cues.map(({ id, source, line, start, end, speaker, protected: locked }) => {
    const saved = current.get(id)
    return { target: '', ...saved, id, line, start, end, speaker, protected: locked,
      review: saved?.source !== undefined && saved.source !== source || saved?.review,
      revision: saved?.revision ?? 0, source }
  })
  return { ...project, tracks, target, cues }
}

export function retainRevision(project: VideoProject) {
  return { ...project.previous, [project.target]: project.cues }
}

export function outputName(name: string, lang: string, mode: string, format: string) {
  const safe = name.replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/^\.+|[. ]+$/g, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i, '_$&')
  return [Array.from(safe || 'subtitle').slice(0, 80).join(''), lang, mode, format].join('.')
}

export function summarize(project: VideoProject, state: TaskState, languages: string[], outputs: VideoOutput[], failed: string[]): JobSummary {
  const counts = Object.fromEntries(languages.map(key => [key, switchTrack(project, key).cues.filter(missing).length]))
  return { id: project.id, name: project.name, media: project.media, state, languages, outputs, counts, failed, total: project.cues.length }
}
