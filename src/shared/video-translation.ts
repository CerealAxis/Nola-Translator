import { maskSubtitle, type WordRulesDocument } from './word-rules'
import { z } from 'zod'
import { ttsVoiceRefSchema } from './tts/voice-ref'

export function supportsVideoContext(binding: string) {
  return binding.startsWith('structured:') || binding.startsWith('mt-custom:') || binding.startsWith('resource:qwen35-')
    || binding.startsWith('resource:hy-mt') || binding === 'cloud:index-translate'
}

const color = z.string().regex(/^#[0-9a-f]{6}$/i)
export const cue = z.object({
  id: z.string().max(96).optional(), line: z.number().int().nonnegative().optional(),
  protected: z.boolean().optional(), locked: z.boolean().optional(), keepEmpty: z.boolean().optional(),
  review: z.boolean().optional(), ignored: z.boolean().optional(), failed: z.boolean().optional(),
  cacheKey: z.string().max(128).optional(), old: z.string().max(64000).optional(),
  revision: z.number().int().nonnegative().optional(),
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
    targetFirst: z.boolean().optional(), speakerVoices: z.record(z.string().regex(/^\d+$/), ttsVoiceRefSchema).optional(),
    targetColor: color.optional(), targetSize: z.number().min(12).max(48).optional(),
    targetFont: z.string().min(1).max(128).regex(/^[\p{L}\p{M}\p{N} ._()-]+$/u).optional(),
    display: z.enum(['both', 'source', 'target']), position: z.enum(['top', 'bottom', 'custom']),
    align: z.enum(['left', 'center', 'right']), x: z.number().min(0).max(100), y: z.number().min(0).max(100),
    font: z.string().min(1).max(128).regex(/^[\p{L}\p{M}\p{N} ._()-]+$/u),
    foreground: color, background: color, opacity: z.number().min(0).max(100),
    size: z.number().min(12).max(48), container: z.enum(['MP4', 'MKV', 'MOV']), embed: z.enum(['hard', 'soft', 'none']),
  }),
})

export type VideoRequest = z.infer<typeof videoRequestSchema>
export type VideoOptions = VideoRequest['options']
export const defaultVideoOptions: VideoOptions = {
  asr: '', mt: '', tts: '', speaker: true, punct: 'rules', splitModel: '', glossary: true, context: true,
  dub: false, rate: 1, speed: true, slow: false, noise: false, music: true, volume: 100,
  font: 'Microsoft YaHei', foreground: '#FFFFFF', background: '#202020', opacity: 0,
  display: 'both', position: 'bottom', align: 'center', x: 50, y: 80, size: 24, container: 'MP4', embed: 'hard',
}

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
  job(request: import('./video-jobs').VideoCommand, file?: File): Promise<import('./video-jobs').VideoReply>
  onJobs(listener: (event: import('./video-jobs').VideoUpdate) => void): () => void
  processVideo(request: VideoRequest, file: File | null): Promise<VideoResult>
  onVideoProgress(listener: (event: VideoProgress) => void): () => void
}
