import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { NolaAccountAction, NolaAccountMembership, NolaAccountProfile, NolaAccountSnapshot } from '../shared/nola-account'
import { feedbackMediaLimit, feedbackMediaType, feedbackPost, feedbackPostResult, feedbackUpload, feedbackUploadResult } from '../shared/nola-account'
import { StaleCredentialError, type SecureCredentialStore } from './secure-store'

const API_ORIGIN = 'https://api.nolax.org'
const AUTH_HANDLER = 'https://auth.nolax.org/account/handler/'
const PROJECT_ID = 'bae2912f-8b3b-4d8f-a7df-caff800a1c96'
const FEEDBACK_ENDPOINT = 'https://community.nolax.org/api/portal/nola-feedback'
const AUTH_TIMEOUT = 5 * 60_000
const CREDENTIAL_KEY = 'session'
const PLUS_PRODUCT = 'nola-plus'
const PLUS_APPEARANCE_ITEM = 'nola-plus-appearance'
const ENTITLEMENT_CACHE_MS = 30_000

const code = z.string().min(1)
const startResult = z.object({ login_code: code, polling_code: code })
const pollResult = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['waiting', 'expired', 'used']) }),
  z.object({ status: z.literal('success'), refresh_token: code }),
])
const accessTokenResult = z.object({ access_token: code })
const accountProductsResult = z.object({
  items: z.array(z.object({ id: z.string().nullable(), subscription: z.object({}).nullish() })),
  pagination: z.object({ next_cursor: code.nullable() }),
})
const userResult = z.object({
  id: code,
  display_name: z.string().nullish(),
  primary_email: z.string().nullish(),
  profile_image_url: z.string().nullish(),
})
const storedSession = z.object({
  refreshToken: code,
  profile: z.object({ name: z.string(), email: z.string(), avatarUrl: z.string() }),
})
type Session = z.infer<typeof storedSession>

class AccountRequestError extends Error {
  constructor(readonly status: number) { super('NOLA_ACCOUNT_REQUEST_FAILED') }
}

class FeedbackRequestError extends Error {
  constructor(readonly code: string, readonly status?: number) { super(code) }
}

export class NolaAccount {
  private session?: Promise<Session | null>
  private appearanceAccess?: { session: Session; until: number; allowed: Promise<boolean> }
  private pending?: { controller: AbortController; committing: boolean }

  constructor(
    private readonly store: Pick<SecureCredentialStore, 'get' | 'set' | 'remove'>,
    private readonly openBrowser: (url: string) => Promise<void>,
    private readonly onChanged: (snapshot: NolaAccountSnapshot) => void,
    private readonly requestFetch: typeof fetch = fetch,
  ) {}

  private async request(path: string, options: RequestInit = {}): Promise<unknown> {
    const timeout = AbortSignal.timeout(12_000)
    const response = await this.requestFetch(API_ORIGIN + '/api/v1' + path, {
      ...options,
      headers: {
        'x-hexclave-project-id': PROJECT_ID,
        'x-hexclave-access-type': 'client',
        ...options.headers,
      },
      redirect: 'error',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    })
    if (!response.ok) throw new AccountRequestError(response.status)
    return response.json()
  }

  private async getProfile(refreshToken: string, signal?: AbortSignal): Promise<NolaAccountProfile> {
    const accessToken = await this.refreshAccessToken(refreshToken, signal)
    const user = userResult.parse(await this.request('/users/me', {
      signal, headers: { 'x-hexclave-access-token': accessToken },
    }))
    const avatar = user.profile_image_url
    return {
      name: user.display_name?.trim() ?? '',
      email: user.primary_email ?? '',
      avatarUrl: avatar && URL.canParse(avatar) && new URL(avatar).protocol === 'https:' ? avatar : '',
    }
  }

  private async refreshAccessToken(refreshToken: string, signal?: AbortSignal): Promise<string> {
    const refreshed = accessTokenResult.parse(await this.request('/auth/sessions/current/refresh', {
      method: 'POST', signal, headers: { 'x-hexclave-refresh-token': refreshToken },
    }))
    return refreshed.access_token
  }

  private async requestFeedback(url: URL, body: BodyInit | undefined, contentType: string, timeout: number): Promise<unknown> {
    const session = await this.getSession()
    if (!session) throw new FeedbackRequestError('FEEDBACK_SIGN_IN_REQUIRED')
    let accessToken: string
    try {
      accessToken = await this.refreshAccessToken(session.refreshToken)
    } catch (error) {
      if (error instanceof AccountRequestError && error.status === 401) {
        if (await this.getSession() === session) await this.command('sign-out')
        throw new FeedbackRequestError('FEEDBACK_SIGN_IN_REQUIRED')
      }
      throw error
    }
    if (await this.getSession() !== session) throw new FeedbackRequestError('FEEDBACK_SIGN_IN_REQUIRED')
    const response = await this.requestFetch(url, {
      method: body === undefined ? 'GET' : 'POST', body, redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': contentType },
    })
    const result: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const code = z.object({ code: z.enum([
        'SIGN_IN_REQUIRED', 'VERIFY_EMAIL', 'ACCOUNT_CONFLICT', 'RATE_LIMITED', 'POST_TOO_LARGE',
        'MEDIA_TOO_LARGE', 'INVALID_MEDIA', 'BOARD_UNAVAILABLE', 'PORTAL_ACCESS_REQUIRED',
      ]) }).safeParse(result)
      throw new FeedbackRequestError(code.success ? `FEEDBACK_${code.data.code}` : 'FEEDBACK_REQUEST_FAILED', response.status)
    }
    return result
  }

  async uploadFeedbackMedia(input: unknown) {
    const { name, bytes } = feedbackUpload.parse(input)
    const mimeType = feedbackMediaType(name)
    if (!mimeType || bytes.byteLength === 0) throw new FeedbackRequestError('FEEDBACK_INVALID_MEDIA')
    if (bytes.byteLength > feedbackMediaLimit(mimeType)) throw new FeedbackRequestError('FEEDBACK_MEDIA_TOO_LARGE')
    const url = new URL(FEEDBACK_ENDPOINT)
    url.searchParams.set('filename', name)
    const result = feedbackUploadResult.parse(await this.requestFeedback(url, bytes, mimeType, 180_000))
    const mediaUrl = new URL(result.publicUrl, url.origin)
    if (mediaUrl.protocol !== 'https:') throw new FeedbackRequestError('FEEDBACK_INVALID_MEDIA')
    return { publicUrl: mediaUrl.href }
  }

  async submitFeedback(input: unknown) {
    const payload = JSON.stringify(feedbackPost.parse(input))
    if (Buffer.byteLength(payload) > 256 * 1024) throw new FeedbackRequestError('FEEDBACK_POST_TOO_LARGE')
    return feedbackPostResult.parse(await this.requestFeedback(new URL(FEEDBACK_ENDPOINT), payload, 'application/json', 45_000))
  }

  async searchFeedbackMentions(input: unknown) {
    const query = z.string().trim().max(80).parse(input)
    const url = new URL(FEEDBACK_ENDPOINT)
    url.searchParams.set('q', query)
    const result = z.array(z.object({ principalId: z.string(), displayName: z.string().nullable() })).parse(
      await this.requestFeedback(url, undefined, 'application/json', 10_000),
    )
    return result.flatMap(entry => entry.displayName ? [{ id: entry.principalId, label: entry.displayName }] : [])
  }

  private async fetchAppearanceAccess(session: Session): Promise<boolean> {
    const accessToken = await this.refreshAccessToken(session.refreshToken)
    const headers = { 'x-hexclave-access-token': accessToken }
    const user = userResult.parse(await this.request('/users/me', { headers }))
    const quantity = z.object({ quantity: z.number() }).parse(await this.request(
      '/payments/items/user/' + encodeURIComponent(user.id) + '/' + PLUS_APPEARANCE_ITEM,
      { headers },
    )).quantity
    return quantity > 0
  }

  private async fetchMembership(session: Session): Promise<NolaAccountMembership> {
    const accessToken = await this.refreshAccessToken(session.refreshToken)
    const headers = { 'x-hexclave-access-token': accessToken }
    const user = userResult.parse(await this.request('/users/me', { headers }))
    const path = '/payments/products/user/' + encodeURIComponent(user.id)
    let cursor: string | null = null
    do {
      const query = cursor ? '?' + new URLSearchParams({ cursor }).toString() : ''
      const page = accountProductsResult.parse(await this.request(path + query, { headers }))
      if (page.items.some(item => item.id === PLUS_PRODUCT && item.subscription)) return 'plus'
      cursor = page.pagination.next_cursor
    } while (cursor)
    return 'free'
  }

  async hasAppearanceAccess(refresh = false): Promise<boolean> {
    const session = await this.getSession()
    if (!session) return false
    if (refresh || this.appearanceAccess?.session !== session || Date.now() >= this.appearanceAccess.until) {
      const allowed = this.fetchAppearanceAccess(session).catch(() => false)
      this.appearanceAccess = { session, allowed, until: Date.now() + ENTITLEMENT_CACHE_MS }
    }
    const allowed = await this.appearanceAccess.allowed
    return allowed && await this.getSession() === session
  }

  private async restore(): Promise<Session | null> {
    const raw = await this.store.get(CREDENTIAL_KEY).catch(error => {
      if (error instanceof StaleCredentialError) return ''
      throw error
    })
    if (!raw) return null
    const stored = storedSession.parse(JSON.parse(raw))
    let profile: NolaAccountProfile
    try {
      profile = await this.getProfile(stored.refreshToken)
    } catch (error) {
      if (!(error instanceof AccountRequestError) || error.status !== 401) return stored
      await this.store.remove(CREDENTIAL_KEY)
      return null
    }
    return { ...stored, profile }
  }

  private getSession(): Promise<Session | null> {
    return this.session ??= this.restore().catch(error => {
      this.session = undefined
      throw error
    })
  }

  private snapshot(session: Session | null): NolaAccountSnapshot {
    if (session) return { status: 'signed-in', profile: session.profile }
    return { status: this.pending ? 'pending' : 'signed-out' }
  }

  private async authorize(action: 'sign-in' | 'sign-up',
    attempt: NonNullable<NolaAccount['pending']>): Promise<NolaAccountSnapshot> {
    const { controller } = attempt
    const deadline = AbortSignal.timeout(AUTH_TIMEOUT)
    const signal = AbortSignal.any([controller.signal, deadline])
    const post = (path: string, body: object) => this.request(path, {
      method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    try {
      const codes = startResult.parse(await post('/auth/cli', { expires_in_millis: AUTH_TIMEOUT }))
      const confirm = new URL('cli-auth-confirm', AUTH_HANDLER)
      confirm.searchParams.set('login_code', codes.login_code)
      const page = new URL(action, AUTH_HANDLER)
      page.searchParams.set('after_auth_return_to', confirm.href)
      signal.throwIfAborted()
      await this.openBrowser(page.href)

      while (true) {
        await delay(3_000, undefined, { signal, ref: false })
        const poll = pollResult.parse(await post('/auth/cli/poll', { polling_code: codes.polling_code }))
        if (poll.status === 'waiting') continue
        if (poll.status === 'expired') return { status: 'expired' }
        if (poll.status !== 'success') return { status: 'failed' }

        const session: Session = {
          refreshToken: poll.refresh_token,
          profile: await this.getProfile(poll.refresh_token, signal),
        }
        signal.throwIfAborted()
        attempt.committing = true
        await this.store.set(CREDENTIAL_KEY, JSON.stringify(session))
        this.session = Promise.resolve(session)
        return this.snapshot(session)
      }
    } catch {
      if (controller.signal.aborted) return { status: 'signed-out' }
      return { status: deadline.aborted ? 'expired' : 'failed' }
    }
  }

  async command(action: NolaAccountAction): Promise<NolaAccountSnapshot> {
    const session = await this.getSession()
    if (action === 'status') return this.snapshot(session)
    if (action === 'open-pricing') {
      await this.openBrowser('https://www.nolax.org/pricing/')
      return this.snapshot(session)
    }
    if (action === 'appearance-access' && session) {
      const plusAppearance = await this.hasAppearanceAccess()
      const current = await this.getSession()
      return current === session
        ? { status: 'signed-in', profile: session.profile, plusAppearance }
        : this.snapshot(current)
    }
    if (action === 'membership' && session) {
      const membership = await this.fetchMembership(session)
      const current = await this.getSession()
      return current === session
        ? { status: 'signed-in', profile: session.profile, membership }
        : this.snapshot(current)
    }
    if (action === 'cancel' && !this.pending?.committing) this.pending?.controller.abort()
    if (action === 'sign-out' && session) {
      // Hexclave's device flow shares the browser session. Remove the desktop copy only.
      const previous = this.session
      this.appearanceAccess = undefined
      this.session = this.store.remove(CREDENTIAL_KEY).then(() => null).catch(error => {
        this.session = previous
        throw error
      })
      await this.session
      const snapshot = this.snapshot(null)
      this.onChanged(snapshot)
      return snapshot
    }
    if ((action === 'sign-in' || action === 'sign-up') && !session && !this.pending) {
      const attempt = { controller: new AbortController(), committing: false }
      this.pending = attempt
      void this.authorize(action, attempt).then(result => {
        this.pending = undefined
        this.onChanged(result)
      })
      this.onChanged(this.snapshot(null))
    }
    return this.snapshot(session)
  }
}
