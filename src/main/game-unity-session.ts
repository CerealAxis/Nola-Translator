import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { z } from 'zod'

const modes = ['running', 'paused', 'original', 'stopped'] as const
export type UnitySessionMode = typeof modes[number]

export interface UnitySessionSnapshot {
  mode: UnitySessionMode
  epoch: number
  connected: boolean
  appliedMode: UnitySessionMode | null
  translated: number
  applied: number
}

interface UnitySessionOptions {
  sourceLanguage: string
  targetLanguage: string
  maxCharacters?: number
  translate(text: string, signal: AbortSignal): Promise<string>
  onChanged?(snapshot: UnitySessionSnapshot): void
  onTranslationFailure?(cause: unknown): void
}

const identity = z.object({
  epoch: z.number().int().positive().safe(),
  component: z.string().min(1).max(160),
  revision: z.number().int().nonnegative().safe(),
}).strict()
const textRequest = identity.extend({ text: z.string().min(1).max(5000) })
const appliedRequest = identity.extend({ receipt: z.string().length(32) })
const modeApplied = z.object({ epoch: z.number().int().positive().safe(), mode: z.enum(modes) }).strict()
const greeting = z.object({ protocol: z.literal(1) }).strict()
const heartbeatMs = 20_000
const maxComponents = 512

class HttpError extends Error {
  constructor(readonly status: number) { super() }
}

async function jsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 32_768) throw new HttpError(413)
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function secretMatches(value: string | undefined, secret: string): boolean {
  if (!value || !secret || value.length !== secret.length) return false
  const bytes = Buffer.from(value)
  const expected = Buffer.from(secret)
  return bytes.length === expected.length && timingSafeEqual(bytes, expected)
}

interface ComponentRequest {
  revision: number
  original: string
  result?: { text: string; receipt: string }
  pending: boolean
  applied: boolean
}

export async function openUnityTranslationSession(options: UnitySessionOptions) {
  const maxCharacters = z.number().int().min(1).max(2500).parse(options.maxCharacters ?? 200)
  const token = randomBytes(32).toString('hex')
  let host = ''
  let connection = ''
  let closed = false
  let pending = 0
  let epochSignal = new AbortController()
  let heartbeat: NodeJS.Timeout | undefined
  const components = new Map<string, ComponentRequest>()
  const state: UnitySessionSnapshot = { mode: 'stopped', epoch: 1, connected: false, appliedMode: null, translated: 0, applied: 0 }
  const snapshot = () => ({ ...state })
  const publish = () => options.onChanged?.(snapshot())
  const control = () => ({ epoch: state.epoch, mode: state.mode })

  function invalidate() {
    epochSignal.abort()
    epochSignal = new AbortController()
    state.epoch++
    state.appliedMode = null
    components.clear()
  }

  function touch() {
    clearTimeout(heartbeat)
    heartbeat = setTimeout(() => {
      connection = ''
      state.connected = false
      invalidate()
      publish()
    }, heartbeatMs)
    heartbeat.unref()
  }

  function setMode(mode: UnitySessionMode) {
    if (closed) throw new Error('unitySessionClosed')
    if (mode !== state.mode) {
      invalidate()
      state.mode = mode
      publish()
    }
    return snapshot()
  }

  function checkText(text: string) {
    if (state.mode !== 'running') throw new HttpError(409)
    if (!text.trim() || Array.from(text).length > maxCharacters) throw new HttpError(422)
  }

  async function infer(text: string, response: ServerResponse) {
    if (pending >= 4) throw new HttpError(429)
    const disconnect = new AbortController()
    const abort = () => disconnect.abort()
    response.once('close', abort)
    const deadline = AbortSignal.timeout(30_000)
    const epoch = epochSignal.signal
    const signal = AbortSignal.any([disconnect.signal, epoch, deadline])
    let cancel: () => void
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => reject(new HttpError(deadline.aborted ? 504 : 409))
      signal.addEventListener('abort', cancel, { once: true })
    })
    pending++
    try {
      const inference = Promise.resolve().then(() => {
        signal.throwIfAborted()
        return options.translate(text, signal)
      }).finally(() => { pending-- })
      const output = await Promise.race([inference, cancelled])
      if (signal.aborted || closed) throw new HttpError(409)
      if (typeof output !== 'string' || !output.trim() || output.length > 32_768) throw new Error('translationInvalidResponse')
      return output
    } catch (error) {
      if (deadline.aborted && !disconnect.signal.aborted && !epoch.aborted && !closed) {
        options.onTranslationFailure?.(new Error('translationTimeout'))
      } else if (!signal.aborted && !closed) options.onTranslationFailure?.(error)
      throw error
    } finally {
      signal.removeEventListener('abort', cancel!)
      response.removeListener('close', abort)
    }
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (closed || request.headers.host !== host || request.headers.origin !== undefined) throw new HttpError(403)
    const url = new URL(request.url ?? '/', 'http://' + host)
    const [, credential, route, ...rest] = url.pathname.split('/')
    if (!secretMatches(credential, token) || rest.length) throw new HttpError(403)
    const json = (value: unknown) => {
      response.setHeader('Content-Type', 'application/json; charset=utf-8')
      response.end(JSON.stringify(value))
    }
    if (route === 'translate' && request.method === 'GET') {
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      if (!from || !to || (options.sourceLanguage !== 'auto' && from.toLowerCase() !== options.sourceLanguage.toLowerCase()) ||
          to.toLowerCase() !== options.targetLanguage.toLowerCase()) throw new HttpError(422)
      const text = url.searchParams.get('text') ?? ''
      checkText(text)
      const translated = await infer(text, response)
      state.translated++
      publish()
      response.setHeader('Content-Type', 'text/plain; charset=utf-8')
      response.end(translated)
      return
    }
    if (route === 'hello' && request.method === 'POST') {
      greeting.parse(await jsonBody(request))
      if (connection || closed) throw new HttpError(409)
      connection = randomBytes(16).toString('hex')
      state.connected = true
      touch()
      publish()
      json({ connection, ...control() })
      return
    }
    const ticket = request.headers['x-nola-connection']
    if (typeof ticket !== 'string' || !secretMatches(ticket, connection)) throw new HttpError(403)
    if (route === 'control' && request.method === 'GET') {
      touch()
      json(control())
      return
    }
    if (request.method !== 'POST' || !['mode-applied', 'applied', 'text'].includes(route)) throw new HttpError(404)
    const body = await jsonBody(request)
    if (closed || connection !== ticket) throw new HttpError(409)
    touch()
    if (route === 'mode-applied') {
      const ack = modeApplied.parse(body)
      if (ack.epoch !== state.epoch || ack.mode !== state.mode) throw new HttpError(409)
      state.appliedMode = ack.mode
      publish()
      json(control())
      return
    }
    if (route === 'applied') {
      const ack = appliedRequest.parse(body)
      const row = components.get(ack.component)
      if (ack.epoch !== state.epoch || row?.revision !== ack.revision || row.result?.receipt !== ack.receipt) throw new HttpError(409)
      if (!row.applied) {
        row.applied = true
        state.applied++
        publish()
      }
      json(control())
      return
    }
    const input = textRequest.parse(body)
    if (input.epoch !== state.epoch) throw new HttpError(409)
    checkText(input.text)
    const previous = components.get(input.component)
    if (previous && input.revision <= previous.revision) {
      if (input.revision !== previous.revision || input.text !== previous.original || previous.pending) throw new HttpError(409)
      if (previous.result) { json({ ...input, ...previous.result }); return }
    }
    if (!previous && components.size >= maxComponents) components.delete(components.keys().next().value!)
    const row: ComponentRequest = { original: input.text, revision: input.revision, pending: true, applied: false }
    components.delete(input.component)
    components.set(input.component, row)
    try {
      const text = await infer(input.text, response)
      if (components.get(input.component) !== row) throw new HttpError(409)
      row.result = { text, receipt: randomBytes(16).toString('hex') }
      state.translated++
      publish()
      json({ ...input, ...row.result })
    } finally {
      row.pending = false
    }
  }

  const server = createServer({ maxHeaderSize: 40_960, requestTimeout: 10_000, headersTimeout: 10_000 }, (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    void handle(request, response).catch(error => {
      if (response.destroyed || response.writableEnded) return
      response.statusCode = error instanceof HttpError ? error.status : error instanceof SyntaxError || error instanceof z.ZodError ? 400 : 502
      response.end()
    })
  })
  server.maxConnections = 16
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const address = server.address()
  if (!address || typeof address === 'string') { server.close(); throw new Error('unitySessionUnavailable') }
  host = '127.0.0.1:' + address.port
  const baseUrl = 'http://' + host + '/' + token
  let closing: Promise<void> | undefined
  function close(): Promise<void> {
    if (closing) return closing
    closed = true
    connection = ''
    clearTimeout(heartbeat)
    invalidate()
    state.mode = 'stopped'
    state.connected = false
    closing = new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
    publish()
    return closing
  }
  return { baseUrl, customTranslateUrl: baseUrl + '/translate', snapshot, setMode, close }
}
