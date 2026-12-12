import { maskSubtitle, type WordRulesDocument } from './word-rules'
import { z } from 'zod'
import { ttsVoiceRefSchema } from './tts/voice-ref'

export function supportsVideoContext(binding: string) {
  return binding.startsWith('mt-custom:') || binding.startsWith('resource:qwen35-')
    || binding.startsWith('resource:hy-mt') || binding === 'cloud:index-translate'
}

const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const cue = z.object({
  start: z.number().nonnegative(), end: z.number().positive(),
  source: z.string().max(64000), target: z.string().max(64000), speaker: z.number().int().positive().optional(),
}).refine(row => row.end > row.start)

export const videoRequestSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(['recognize', 'translate', 'export']),
  source: z.string().max(32), target: z.string().max(32),
  cues: z.array(cue).max(100000),
  options: z.object({
    asr: z.string(), mt: z.string(), tts: z.string(), voice: ttsVoiceRefSchema.optional(),
    speaker: z.boolean(), punct: z.enum(['off', 'rules', 'llm']), splitModel: z.string().max(512), glossary: z.boolean(), context: z.boolean(),
    dub: z.boolean(), rate: z.number().min(0.5).max(2), speed: z.boolean(), slow: z.boolean(),
    noise: z.boolean(), music: z.boolean(), volume: z.number().min(0).max(100),
    display: z.enum(['both', 'source', 'target']), position: z.enum(['top', 'bottom', 'custom']),
    align: z.enum(['left', 'center', 'right']), x: z.number().min(0).max(100), y: z.number().min(0).max(100),
    font: z.string().min(1).max(128).regex(/^[\p{L}\p{M}\p{N} ._()-]+$/u),
    foreground: color, background: color, opacity: z.number().min(0).max(100),
    size: z.number().min(12).max(48), container: z.enum(['MP4', 'MKV', 'MOV']), embed: z.enum(['hard', 'soft', 'none']),
  }),
})

export type VideoRequest = z.infer<typeof videoRequestSchema>
export type VideoOptions = VideoRequest['options']
export function captionPlacement(options: VideoOptions) {
  const custom = options.position === 'custom'
  return {
    x: custom ? options.x : 50,
    y: custom ? options.y : options.position === 'top' ? 8 : 82,
    anchorY: custom ? 50 : options.position === 'top' ? 0 : 100,
    alignment: custom ? 5 : options.position === 'top' ? 8 : 2,
  }
}

export type VideoCue = VideoRequest['cues'][number]
export function maskVideoCue(cue: VideoCue, rules: WordRulesDocument, source: string, target: string): VideoCue {
  return {
    ...cue,
    source: maskSubtitle(rules, cue.source, source === 'auto' ? '*' : source, 'video'),
    target: maskSubtitle(rules, cue.target, target, 'video'),
  }
}
export type VideoStage = 'asr' | 'mt' | 'tts' | 'sync' | 'audio' | 'output' | 'speaker' | 'punct'
export interface VideoProgress { id: string; stage: VideoStage; done: number; total: number }
export interface VideoResult { cues: VideoCue[]; path?: string; cancelled?: boolean }
export interface VideoBridge {
  processVideo(request: VideoRequest, file: File | null): Promise<VideoResult>
  onVideoProgress(listener: (event: VideoProgress) => void): () => void
}
