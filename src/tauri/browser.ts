import { listen } from '@tauri-apps/api/event'
import { browserRequestSchema, BROWSER_EXTENSION_VERSION, BROWSER_PROTOCOL_VERSION, type BrowserConnectionStatus, type BrowserRequest } from '../shared/browser'
import { browserSessionConfig, browserCaptionConfig, browserTextModel, publicErrorCode } from '../shared/browser-session'
import { desktopThemePalette, desktopThemeBaseId, PALETTE_COLORS, type AppSettings } from '../shared/settings'
import type { ModelGatewaySnapshot } from '../shared/model-gateway'
import type { AudioDevice } from '../shared/contracts'
import { storeInvoke } from './stores/adapter'
import { integrate, disconnectBrowser } from './browser-integrations'
import { realtimeInvoke, onBrowserEvent } from './realtime'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
interface Client {
  browser: string
  version?: string
  protocol: number
  subscribe?: boolean
  pending: number
  epoch?: number
  audio: Promise<void>
  lastAppearance?: string
}
const clients = new Map<string, Client>()
let active: { id: string; sessionId?: string } | undefined
let captions = false
let ready: Promise<void> | undefined
const settings = (invoke: Invoke) => storeInvoke('app:get-settings', [], invoke) as Promise<AppSettings>
const reply = (invoke: Invoke, id: string, message: unknown) => invoke('browser:reply', [id, message])
async function appearance(invoke: Invoke) {
  const current = await settings(invoke)
  const { appearance: prefs } = current
  const theme = current.theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' : current.theme
  const palette = desktopThemePalette(desktopThemeBaseId(prefs), theme, prefs.palette, prefs.importedThemes)
  const value = { theme, palette: Object.fromEntries(PALETTE_COLORS.map(color => [color, palette[color]])),
    typography: prefs.typography, density: prefs.density, systemTextScale: 100 }
  const revision = JSON.stringify(value)
  for (const [id, client] of clients) {
    if (!client.subscribe || client.lastAppearance === revision) continue
    client.lastAppearance = revision
    await reply(invoke, id, { type: 'appearanceChanged', appearance: value })
  }
}

async function dispatch(id: string, client: Client, request: BrowserRequest, invoke: Invoke): Promise<unknown> {
  if (request.type === 'hello') {
    const config = await settings(invoke)
    const gateway = await invoke('model-gateway:status', []) as ModelGatewaySnapshot
    const version = client.protocol
    const compatible = version >= 2 && version <= BROWSER_PROTOCOL_VERSION
    const mt = !!browserTextModel(config, gateway)
    const devices = await invoke('engine:list-devices', []).catch(() => []) as AudioDevice[]
    return {
      protocolVersion: compatible ? version : 1, extensionVersion: BROWSER_EXTENSION_VERSION, extensionCompatible: compatible,
      features: { captionDraftV1: compatible && version === 4, matchedGlossaryV1: compatible && version >= 4, desktopAppearanceV1: compatible && version >= 4 },
      capabilities: { mt, asr: true, tts: true, llm: true, s2s: true }, textTranslation: mt,
      textTranslationConcurrency: config.modelGateway.concurrency?.mt ?? 1,
      ...(mt ? {} : { textTranslationError: gateway.state === 'running' ? 'browserTextModelUnavailable' : 'gatewayNotRunning' }),
      realtimeTranslation: true, uiLanguage: config.uiLanguage, sourceLanguage: config.recognition.sourceLanguage,
      targetLanguage: config.translation.targetLanguage, devices: devices.filter(d => d.kind === 'systemOutput'),
      browserAudio: true, captionServiceActive: true, config: browserCaptionConfig(config),
    }
  }
  if (client.protocol < 2 || client.protocol > BROWSER_PROTOCOL_VERSION) throw new Error('browserProtocolMismatch')
  if (request.type === 'debug') return
  if (request.type === 'runtimeSettings') return invoke('runtime:settings', [request.component])
  if (request.type === 'subscribeAppearance') {
    if (client.protocol < 4) throw new Error('browserProtocolMismatch')
    client.subscribe = true
    return appearance(invoke)
  }
  if (request.type === 'start') {
    if (active) throw new Error('sessionAlreadyRunning')
    active = { id }
    client.epoch = request.epoch
    try {
      const config = browserSessionConfig(await settings(invoke), request)
      const result = await realtimeInvoke('browser:start', [config], invoke) as { sessionId: string }
      if (!clients.has(id) || active?.id !== id) {
        await realtimeInvoke('browser:stop', [], invoke)
        throw new Error('browserConnectionLost')
      }
      active.sessionId = result.sessionId
      return { sessionId: result.sessionId }
    } catch (error) { if (active?.id === id) active = undefined; throw error }
  }
  if ('sessionId' in request) {
    if (active?.id !== id || active.sessionId !== request.sessionId) throw new Error('sessionNotRunning')
    if (request.type === 'stop') {
      await realtimeInvoke('browser:stop', [], invoke)
      active = undefined
      return
    }
    if (request.type === 'pause') return realtimeInvoke('engine:set-session-paused', [request.sessionId, request.paused], invoke)
    if (request.type === 'reset') {
      const { epoch, videoTimeMs, playbackRate } = request
      client.epoch = epoch
      return realtimeInvoke('browser:reset', [{ epoch, videoTimeMs, playbackRate }], invoke)
    }
    if (request.type === 'finish') return realtimeInvoke('browser:end', [request.epoch], invoke)
    if (request.type === 'audio') {
      const { type, id: requestId, ...frame } = request
      if (client.epoch === frame.epoch) return realtimeInvoke('browser:audio', [frame], invoke)
      return
    }
  }
  if (client.protocol < 4 && (request.type === 'captionDraft' || (request.type === 'translate' && request.glossary?.length))) throw new Error('browserProtocolMismatch')
  const output = await integrate(request, invoke, id)
  if (output && typeof output === 'object' && 'audio' in output && typeof output.audio === 'string') {
    const match = /^data:([^;,]+);base64,(.*)$/.exec(output.audio)
    if (!match || match[2].length > 32 * 1024 * 1024) throw new Error('invalidMessage')
    const audioChunks = Math.ceil(match[2].length / 64000)
    for (let index = 0; index < audioChunks; index++) {
      await reply(invoke, id, { type: 'capabilityEvent', id: request.id, event: { type: 'audio', index, data: match[2].slice(index * 64000, (index + 1) * 64000) } })
    }
    return { audioChunks, format: match[1] }
  }
  return output
}

async function initialize(invoke: Invoke) {
  await listen<{ connection: string; browser: string; request: unknown }>('browser:request', ({ payload }) => {
    const { connection: id, browser } = payload
    const parsed = browserRequestSchema.safeParse(payload.request)
    if (!parsed.success) { void invoke('browser:drop', [id]); return }
    const request = parsed.data
    if (request.type === 'hello' && !clients.has(id)) clients.set(id, { browser, version: request.extensionVersion, protocol: request.protocolVersion ?? 2, pending: 0, audio: Promise.resolve() })
    const client = clients.get(id)
    if (!client || ++client.pending > 64) { void invoke('browser:drop', [id]); return }
    const run = async () => {
      try {
        const value = await dispatch(id, client, request, invoke)
        await reply(invoke, id, { type: 'result', id: request.id, value })
      } catch (error) {
        const code = publicErrorCode(error)
        await reply(invoke, id, { type: 'error', id: request.id, code, message: code })
      } finally { client.pending-- }
    }
    if (['audio', 'finish', 'reset', 'streamAudio', 'streamFinish'].includes(request.type)) client.audio = client.audio.then(run, run)
    else void run()
  })
  await listen<string>('browser:disconnect', ({ payload: id }) => {
    clients.delete(id)
    disconnectBrowser(id)
    if (active?.id === id) {
      active = undefined
      void realtimeInvoke('browser:stop', [], invoke).catch(console.error)
    }
  })
  onBrowserEvent(event => {
    if (!active?.sessionId || !['caption', 'sessionStopped', 'error'].includes(event.type)) return
    if ('sessionId' in event && event.sessionId !== active.sessionId) return
    void reply(invoke, active.id, { type: 'event', event: event.type === 'error' ? { ...event, details: undefined } : event })
    if (event.type === 'sessionStopped') active = undefined
  })
  await listen('settings:changed', () => { if (clients.size) void appearance(invoke) })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (clients.size) void appearance(invoke) })
  await invoke('browser:connection', ['initialize'])
}
export function bootBrowser(invoke: Invoke) {
  ready ??= initialize(invoke)
  return ready
}

export async function browserInvoke(channel: string, args: unknown[], invoke: Invoke) {
  await bootBrowser(invoke).catch(console.error)
  if (channel === 'browser:caption-service') {
    captions = args[0] === true
    if (!captions && active) await realtimeInvoke('browser:stop', [], invoke)
    args = ['status']
  }
  const result = await invoke('browser:connection', args) as BrowserConnectionStatus
  if (args[0] === 'enable') await storeInvoke('browser:preference', [args[1]], invoke)
  for (const row of result.browsers ?? []) {
    const live = Array.from(clients.values()).find(c => c.browser === row.browser)
    if (live) Object.assign(row, { connected: true, available: true, extensionStatus: 'installed', extensionVersion: live.version,
      extensionCompatible: live.protocol >= 2 && live.protocol <= BROWSER_PROTOCOL_VERSION })
  }
  return { ...result, captionServiceActive: captions, sessionActive: !!active?.sessionId, sessionId: active?.sessionId,
    sessionStarting: !!active && !active.sessionId, overlayActive: false }
}
