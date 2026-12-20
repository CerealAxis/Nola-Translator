import { browserRequestSchema, type BrowserRequest } from '../shared/browser'
import { bindingIsLocal, gatewayConcurrency, needsPreloadedModel, type ModelGatewaySnapshot } from '../shared/model-gateway'
import { followGatewayBinding, isModelEnabled } from '../shared/model-policy'
import { recordInput } from '../shared/meeting-record'
import type { AppSettings } from '../shared/settings'
import type { DirectModelRequest, DirectModelResult } from '../shared/agent-workspace'
import { storeInvoke } from './stores/adapter'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
type Draft = { id: string; parts: Uint8Array[]; digest: string; count: number; expires: number }
type Client = {
  requests: Map<string, AbortController>
  stream?: { id: string; token: string; close(): void }
  draft?: Draft
}
const connections = new Map<string, Client>()
const seen = new Map<string, number>()

export function disconnectBrowser(connectionId: string) {
  const client = connections.get(connectionId)
  connections.delete(connectionId)
  if (client) {
    client.stream?.close()
    for (const controller of client.requests.values()) controller.abort()
  }
}

async function draft(client: Client, request: Extract<BrowserRequest, { type: 'captionDraft' }>, invoke: Invoke) {
  const { transfer, index, count, digest, base64 } = request
  const now = Date.now()
  for (const [id, expiry] of seen) if (expiry <= now) seen.delete(id)
  if (seen.has(transfer)) return
  if (index === 0 && (client.draft?.id !== transfer || client.draft.expires <= now)) {
    client.draft = { id: transfer, parts: [], digest, count, expires: now + 60_000 }
  }
  const part = client.draft
  if (!part || part.id !== transfer || part.expires <= now || part.digest !== digest || part.count !== count
    || index >= count || index > part.parts.length) throw new Error('invalidMessage')
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
  const previous = part.parts[index]
  if (previous && (previous.length !== bytes.length || previous.some((v, i) => bytes[i] !== v))) throw new Error('invalidMessage')
  part.parts[index] = bytes
  if (part.parts.length !== count) return
  client.draft = undefined
  const data = new Uint8Array(part.parts.reduce((size, item) => size + item.length, 0))
  let offset = 0
  for (const item of part.parts) { data.set(item, offset); offset += item.length }
  const actual = await crypto.subtle.digest('SHA-256', data)
  if (Array.from(new Uint8Array(actual), byte => byte.toString(16).padStart(2, '0')).join('') !== digest) throw new Error('invalidMessage')
  const value = recordInput.parse(JSON.parse(new TextDecoder().decode(data)))
  if (value.cues.some(row => row.direction || row.end > 36_000_000)
      || ![value.sourceLanguage, value.targetLanguage].every(code => /^[a-z0-9-]+$/i.test(code))) throw new Error('invalidMessage')
  if (seen.has(transfer)) return
  seen.set(transfer, now + 120_000)
  try {
    await invoke('browser:subtitles', [value])
  } catch (error) {
    seen.delete(transfer)
    throw error
  }
}

async function direct(invoke: Invoke, signal: AbortSignal, request: DirectModelRequest, inspect = false) {
  signal.throwIfAborted()
  const cancel = () => { void invoke('app:language-model:cancel', [request.id]).catch(console.error) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await invoke('model-gateway:infer', [request, inspect]) as DirectModelResult
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export async function integrate(raw: BrowserRequest, invoke: Invoke, connectionId = 'default'): Promise<unknown> {
  const parsed = browserRequestSchema.safeParse(raw)
  if (!parsed.success) throw new Error('invalidMessage')
  const request = parsed.data
  const client: Client = connections.get(connectionId) ?? { requests: new Map() }
  connections.set(connectionId, client)
  if (request.type === 'captionDraft') return draft(client, request, invoke)
  if (request.type === 'cancel' || request.type === 'cancelTranslation') {
    client.requests.get(request.requestId)?.abort()
    if (client.stream?.id === request.requestId) client.stream.close()
    return
  }
  if (request.type === 'streamAudio' || request.type === 'streamFinish' || request.type === 'streamStop') {
    const stream = client.stream
    if (!stream || stream.id !== request.streamId) throw new Error('sessionNotRunning')
    if (request.type === 'streamAudio' && atob(request.pcmBase64).length % 2) throw new Error('invalidMessage')
    try {
      const op = request.type === 'streamAudio' ? { op: 'session.append', audio: request.pcmBase64 }
        : { op: request.type === 'streamFinish' ? 'session.finish' : 'session.stop' }
      await invoke('browser:asr', [connectionId, stream.id, stream.token, op, ''])
    } finally {
      if (request.type !== 'streamAudio') client.stream = undefined
    }
    return
  }
  if (!['translate', 'generate', 'synthesize', 'voices', 'transcribe', 'streamStart'].includes(request.type)) {
    throw new Error('invalidMessage')
  }
  if (client.requests.has(request.id) || client.stream?.id === request.id || request.type === 'streamStart' && client.stream) {
    throw new Error('resourceBusy')
  }
  const controller = new AbortController()
  client.requests.set(request.id, controller)
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
    signal.throwIfAborted()
    const kind = request.type === 'generate' ? 'llm' : request.type === 'translate' ? 'mt'
      : request.type === 'transcribe' || request.type === 'streamStart' ? 'asr' : 'tts'
    const model = ('model' in request && request.model) || followGatewayBinding(settings, kind)
    const limit = kind === 'mt' ? gatewayConcurrency(model, settings.modelGateway.concurrency?.mt) : 4
    if (client.requests.size > limit) throw new Error('resourceBusy')
    if (!model || model === 'cloud:recognition' || !isModelEnabled(settings, kind, model)) {
      throw new Error(kind === 'mt' ? 'browserTextModelUnavailable' : 'modelDisabled')
    }
    if (needsPreloadedModel(settings.modelGateway, model)) {
      const status = await invoke('model-gateway:status', []) as ModelGatewaySnapshot
      if (status.state !== 'running') throw new Error('gatewayNotRunning')
      if (status.services[kind].state !== 'ready' || status.services[kind].model !== model) throw new Error('modelNotLoaded')
    }
    signal.throwIfAborted()
    if (request.type === 'streamStart') {
      if (client.stream) throw new Error('resourceBusy')
      const token = crypto.randomUUID()
      const close = () => {
        if (client.stream?.token !== token) return
        client.stream = undefined
        void invoke('browser:asr', [connectionId, request.id, token, { op: 'session.stop' }, '']).catch(console.error)
      }
      client.stream = { id: request.id, token, close }
      try {
        await invoke('browser:asr', [connectionId, request.id, token, {
          op: 'session.open', language: request.sourceLanguage ?? 'auto', silenceMs: 800, maxSegmentMs: 10000, manual: false,
        }, model])
        signal.throwIfAborted()
        return { streamId: request.id }
      } catch (error) {
        close()
        throw error
      }
    }
    if (kind !== 'mt' || !bindingIsLocal(model)) {
      timer = setTimeout(() => controller.abort(new Error(kind === 'mt' ? 'browserTranslationTimeout' : 'connectionLost')),
        kind === 'mt' ? 28_000 : 120_000)
    }
    const id = crypto.randomUUID()
    if (request.type === 'generate') {
      const { gatewayGenerate } = await import('./gateway')
      return { text: await gatewayGenerate(invoke, settings, model, request.messages, signal) }
    }
    if (request.type === 'translate') {
      const result = await direct(invoke, signal, { id, model, kind: 'mt', text: request.text,
        source: request.sourceLanguage, target: request.targetLanguage, glossary: request.glossary })
      return { text: result.text }
    }
    if (request.type === 'transcribe') {
      return await direct(invoke, signal, { id, model, kind: 'asr', audio: request.audio, source: request.sourceLanguage ?? 'auto' })
    }
    if (request.type === 'synthesize' || request.type === 'voices') {
      return await direct(invoke, signal, { id, model, kind: 'tts',
        ...(request.type === 'synthesize' ? { text: request.text, voice: request.voice } : {}) }, request.type === 'voices')
    }
    throw new Error('invalidMessage')
  } finally {
    clearTimeout(timer)
    client.requests.delete(request.id)
  }
}
