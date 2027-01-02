import { z } from 'zod'

export const nolaAccountAction = z.enum(['status', 'sign-in', 'sign-up', 'cancel', 'sign-out', 'appearance-access', 'membership', 'open-pricing'])
export type NolaAccountAction = z.infer<typeof nolaAccountAction>
export type NolaAccountMembership = 'free' | 'plus'

export interface NolaAccountProfile {
  name: string
  email: string
  avatarUrl: string
}

export type NolaAccountSnapshot =
  | { status: 'signed-in'; profile: NolaAccountProfile; plusAppearance?: boolean; membership?: NolaAccountMembership }
  | { status: 'signed-out' | 'pending' | 'expired' | 'failed' }

export const feedbackMediaTypes = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm',
  mov: 'video/quicktime', m4v: 'video/x-m4v',
} as const

export function feedbackMediaType(filename: string) {
  const extension = filename.toLowerCase().split('.').at(-1) ?? ''
  return Object.hasOwn(feedbackMediaTypes, extension)
    ? feedbackMediaTypes[extension as keyof typeof feedbackMediaTypes]
    : undefined
}

export function feedbackMediaLimit(mimeType: string) {
  return (mimeType.startsWith('video/') ? 100 : 5) * 1024 * 1024
}

export const feedbackUpload = z.object({ name: z.string().min(1).max(255), bytes: z.instanceof(ArrayBuffer) })
export const feedbackPost = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(10_000),
  contentJson: z.object({ type: z.literal('doc'), content: z.array(z.unknown()).min(1) }),
})
export const feedbackUploadResult = z.object({ publicUrl: z.string() })
export const feedbackPostResult = z.object({
  id: z.string().regex(/^post_[a-z0-9]+$/),
  boardSlug: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
  pendingReview: z.boolean(),
  submissionUrl: z.url().optional(),
  publicUrl: z.url().optional(),
})

const subscriberAvatarCursor = z.string().regex(/^[0-9a-f]{32}$/)
export const subscriberAvatarPageRequest = z.object({
  cursor: subscriberAvatarCursor.optional(),
  limit: z.number().int().min(1).max(100),
})
export const subscriberAvatarPage = z.object({
  items: z.array(z.object({
    id: subscriberAvatarCursor,
    avatar_url: z.url({ protocol: /^https$/ }).nullable(),
  })),
  next_cursor: subscriberAvatarCursor.nullable(),
}).transform(({ items, next_cursor }) => ({
  items: items.map(({ id, avatar_url }) => ({ id, avatarUrl: avatar_url })),
  nextCursor: next_cursor,
}))
export type SubscriberAvatarPage = z.infer<typeof subscriberAvatarPage>

export interface NolaAccountApi {
  listSubscriberAvatars(input: z.infer<typeof subscriberAvatarPageRequest>): Promise<SubscriberAvatarPage>
  command(action: NolaAccountAction): Promise<NolaAccountSnapshot>
  onChanged(callback: (snapshot: NolaAccountSnapshot) => void): () => void
  uploadFeedbackMedia(input: z.infer<typeof feedbackUpload>): Promise<z.infer<typeof feedbackUploadResult>>
  submitFeedback(input: z.infer<typeof feedbackPost>): Promise<z.infer<typeof feedbackPostResult>>
  searchFeedbackMentions(query: string): Promise<{ id: string; label: string }[]>
}
