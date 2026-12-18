import { z } from 'zod'

export function captionLanguages(targets: readonly string[]) {
  return [...new Set(['source', ...targets.filter(code => code && code !== 'none' && code !== 'auto')])]
}

export function selectedCaptions(available: string[], selection?: string[]) {
  const selected = selection && available.filter(code => selection.includes(code))
  return selected?.length ? selected : available
}

export const shareAction = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['status', 'stop', 'rotate', 'options']) }),
  z.object({ action: z.literal('faceBegin'), session: z.string().uuid(), languages: z.array(z.string().max(32)).length(2) }),
  z.object({ action: z.literal('faceEnd'), session: z.string().uuid() }),
  z.object({ action: z.literal('facePause'), session: z.string().uuid(), paused: z.boolean() }),
  z.object({ action: z.literal('faceCaption'), session: z.string().uuid(), id: z.string().uuid(),
    started: z.number().finite(), source: z.string().max(32768), sourceLanguage: z.string().max(32),
    language: z.string().max(32), text: z.string().max(32768) }),
  z.object({
    action: z.literal('start'),
    title: z.string().trim().min(1).max(120),
    scene: z.enum(['meeting', 'workspace', 'face']),
    session: z.string().min(1).max(256),
    address: z.string().max(64),
    languages: z.array(z.string().min(1).max(32)).min(1).max(5),
    minutes: z.union([z.literal(0), z.literal(30), z.literal(60)]),
  }),
])

export interface ShareState {
  title?: string
  scene?: 'meeting' | 'workspace' | 'face'
  session?: string
  available: string[]
  paused: boolean
  url?: string
  connections: number
  languages: string[]
  expires?: number
  networks?: { name: string; address: string }[]
}
export type ShareAction = z.infer<typeof shareAction>
export type CaptionSharing = (request: ShareAction) => Promise<ShareState>

