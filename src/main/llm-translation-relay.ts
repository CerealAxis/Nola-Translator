import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { streamText } from 'ai'
import { z } from 'zod'
import type { GatewayLanguageModel } from './gateway-language-model'

type ModelLease = GatewayLanguageModel & { signal: AbortSignal; release(error?: unknown): void }
type AcquireModel = () => Promise<ModelLease>

const path = '/chat/completions'
const maxBodyBytes = 1024 * 1024
const outputLimit = z.number().int().min(1).max(10_000_000).optional()
const translationPayload = z.object({
  messages: z.tuple([
    z.object({ role: z.literal('system'), content: z.string().min(1) }).strict(),
    z.object({ role: z.literal('user'), content: z.string().min(1) }).strict(),
  ]),
  stream: z.boolean().optional(),
  max_tokens: outputLimit,
  max_completion_tokens: outputLimit,
})

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

export class LlmTranslationRelay {
  private server?: Server
  private opening?: Promise<string>
  private closing?: Promise<void>
  private readonly leases = new Map<string, { acquire: AcquireModel; controller: AbortController }>()

  private open(): Promise<string> {
    this.opening ??= new Promise<string>((resolve, reject) => {
      const server = createServer((request, response) => { void this.handle(request, response) })
      this.server = server
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') return reject(new Error('translationRelayAddressUnavailable'))
        resolve(`http://127.0.0.1:${address.port}`)
      })
    }).catch(error => {
      this.opening = undefined
      this.server = undefined
      throw error
    })
    return this.opening
  }

  async register(acquire: AcquireModel): Promise<{ endpoint: string; apiKey: string; release(): void }> {
    if (this.closing) throw new Error('translationRelayClosed')
    const endpoint = await this.open()
    if (this.closing) throw new Error('translationRelayClosed')
    const apiKey = randomBytes(32).toString('hex')
    const controller = new AbortController()
    this.leases.set(apiKey, { acquire, controller })
    return { endpoint, apiKey, release: () => {
      this.leases.delete(apiKey)
      controller.abort()
    } }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization ?? '')?.[1]
    const registration = token && this.leases.get(token)
    if (!registration || request.method !== 'POST' || request.url !== path) {
      sendJson(response, 403, { error: 'translationRelayForbidden' })
      return
    }
    const connection = new AbortController()
    const cancel = () => { if (!response.writableEnded) connection.abort() }
    response.once('close', cancel)
    let lease: ModelLease | undefined
    let failure: unknown
    try {
      let bytes = 0
      const body: Buffer[] = []
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length
        if (bytes > maxBodyBytes) {
          response.shouldKeepAlive = false
          sendJson(response, 413, { error: 'translationRelayInputTooLarge' })
          return
        }
        body.push(chunk)
      }
      const payload = translationPayload.parse(JSON.parse(Buffer.concat(body).toString('utf8')))
      const requestSignal = AbortSignal.any([connection.signal, registration.controller.signal])
      requestSignal.throwIfAborted()
      lease = await registration.acquire()
      const abortSignal = AbortSignal.any([requestSignal, lease.signal])
      abortSignal.throwIfAborted()
      const requestedLimit = payload.max_completion_tokens ?? payload.max_tokens ?? lease.profile.maxOutputTokens
      const [system, user] = payload.messages
      const result = streamText({ model: lease.model('auto', 'translation'), instructions: system.content, prompt: user.content,
        maxOutputTokens: Math.min(requestedLimit, lease.profile.maxOutputTokens), abortSignal, maxRetries: 0, onError: () => {} })
      const metadata = { id: `chatcmpl-${randomUUID()}`, created: Math.floor(Date.now() / 1000), model: lease.profile.model }
      const sendChunk = (delta: { content?: string }, reason: 'stop' | null) => {
        if (!response.headersSent) response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
        return response.write(`data: ${JSON.stringify({ ...metadata, object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason: reason }],
        })}\n\n`)
      }
      let text = ''
      let completed = false
      for await (const part of result.fullStream) {
        abortSignal.throwIfAborted()
        if (part.type === 'text-delta') {
          text += part.text
          if (payload.stream && !sendChunk({ content: part.text }, null)) await once(response, 'drain', { signal: abortSignal })
        }
        if (part.type === 'error') throw part.error
        if (part.type === 'abort') throw new Error('translationRelayInterrupted')
        if (part.type === 'finish') completed = part.finishReason === 'stop'
      }
      if (!completed || !text.trim()) throw new Error('translationRelayIncomplete')
      if (payload.stream) {
        sendChunk({}, 'stop')
        response.end('data: [DONE]\n\n')
      } else {
        sendJson(response, 200, { ...metadata, object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
        })
      }
    } catch (error) {
      failure = error
      if (response.destroyed) return
      const upstreamStatus = (error as { statusCode?: number } | null)?.statusCode
      const upstreamMessage = error instanceof Error ? error.message : ''
      if (response.headersSent) {
        response.end('data: {"error":"translationRelayFailed"}\n\n')
      } else if (!lease && (error instanceof z.ZodError || error instanceof SyntaxError)) {
        sendJson(response, 422, { error: 'translationRelayInputInvalid' })
      } else if (upstreamStatus === 401 || upstreamMessage === 'CHATGPT_SIGN_IN_REQUIRED') {
        sendJson(response, 401, { error: 'translationRelayAuthenticationFailed' })
      } else if (upstreamStatus === 403 || upstreamMessage === 'CHATGPT_PLAN_PERMISSION_REQUIRED') {
        sendJson(response, 403, { error: 'translationRelayPermissionRequired' })
      } else {
        const status = upstreamStatus === 429 ? 429 : upstreamStatus === 408 || upstreamStatus === 504 ? 504 : 502
        sendJson(response, status, { error: 'translationRelayFailed' })
      }
    } finally {
      response.removeListener('close', cancel)
      lease?.release(failure)
    }
  }

  close(): Promise<void> {
    this.closing ??= this.closeServer()
    return this.closing
  }

  private async closeServer(): Promise<void> {
    for (const { controller } of this.leases.values()) controller.abort()
    this.leases.clear()
    await this.opening?.catch(() => {})
    const server = this.server
    if (!server?.listening) return
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
  }
}
