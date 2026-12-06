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

export interface NolaAccountApi {
  command(action: NolaAccountAction): Promise<NolaAccountSnapshot>
  onChanged(callback: (snapshot: NolaAccountSnapshot) => void): () => void
}
