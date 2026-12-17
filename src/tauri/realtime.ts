import { track } from './activity'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { z } from 'zod'
import type { WebSocket } from 'ws'
import { BackendSession, type BackendConnection } from './backend-session-core'
import { byteBuffer } from './tts/adapters/sound'
import type { PlaybackAck } from '../renderer/bridge/realtime-playback'
import type { EngineEvent, SessionConfig } from '../shared/contracts'
import type { GlossaryDocument } from '../shared/glossary'
import { realtimeGlossarySnapshot } from '../shared/realtime-glossary'
import { realtimeWordRulesSnapshot, type WordRulesDocument } from '../shared/word-rules'
import { mapSessionConfig, mapBrowserSessionConfig, type BackendSessionConfig } from '../shared/session-mapping'
import { REALTIME_S2S_MODELS, type AppSettings } from '../shared/settings'
import { defaultDesktopS2s } from '../shared/live-translation'
import { resolveSessionModelBindings, normalizeModelBinding } from '../shared/model-gateway'
import { recognitionFieldsOf, translationOptionsFor, fallbackTranslationFieldsOf } from '../shared/cloud-config'
import { migrateLegacyVoice } from '../shared/tts/migration'
import { synthesisVoiceRef } from '../shared/tts/settings-migration'
import type { ResolvedTtsRequest } from '../shared/tts/synthesis'
import { storeInvoke } from './stores/adapter'
import { voiceRuntime } from './voices'
import { workspaceSpeechConnection, workspaceSpeechModel } from '../shared/model-workspace'
import { synthesize, type Invoke } from './voices/transport'

type Listener = (event: unknown, ...args: unknown[]) => void
const playback = new Map<string, Listener>()
const browserListeners = new Set<(event: EngineEvent) => void>()
export function onPlayback(channel: string, fn: Listener) { playback.set(channel, fn) }
export function onBrowserEvent(listener: (event: EngineEvent) => void) {
  browserListeners.add(listener)
  return () => { browserListeners.delete(listener) }
}

type Packet = [string, 'text' | 'binary' | 'close', string]
const sockets = new Map<string, SessionSocket>()
class SessionSocket {
  readonly token = crypto.randomUUID()
  private listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  private writes = Promise.resolve()
  private buffered: Packet[] = []
  readyState = 0
  constructor(private invoke: Invoke, private lease: string, url: URL) {
    sockets.set(this.token, this)
    void invoke('realtime:socket-open', [lease, this.token, url.pathname]).then(() => {
      if (this.readyState !== 0) { this.release(); return }
      this.readyState = 1
      this.emit('open')
      for (const packet of this.buffered.splice(0)) this.receive(packet)
    }).catch(error => this.fail(error))
  }
  on(name: string, fn: (...args: unknown[]) => void) {
    const handlers = this.listeners.get(name) ?? new Set()
    handlers.add(fn)
    this.listeners.set(name, handlers)
  }
  once(name: string, fn: (...args: unknown[]) => void) {
    const run = (...args: unknown[]) => { this.listeners.get(name)?.delete(run); fn(...args) }
    this.on(name, run)
  }
  private emit(name: string, ...args: unknown[]) {
    for (const fn of this.listeners.get(name) ?? []) fn(...args)
  }
  private fail(error: unknown) {
    if (this.readyState === 3) return
    this.emit('error', error)
    this.terminate()
  }
  receive(packet: Packet) {
    if (this.readyState === 0) { this.buffered.push(packet); return }
    if (this.readyState !== 1) return
    const [, type, body] = packet
    if (type === 'close') { this.terminate(); return }
    this.emit('message', type === 'binary' ? byteBuffer.from(body, 'base64') : body, type === 'binary')
  }
  send(data: string | Uint8Array, callback?: (error?: unknown) => void) {
    this.writes = this.writes.then(async () => {
      const binary = typeof data !== 'string'
      await this.invoke('realtime:socket-send', [this.lease, this.token, binary ? byteBuffer.from(data).toString('base64') : data, binary])
      callback?.()
    }).catch(error => { callback?.(error); this.fail(error) })
  }
  close() { void this.writes.then(() => this.terminate()) }
  private release() { void this.invoke('realtime:socket-close', [this.lease, this.token]).catch(console.error) }
  terminate() {
    if (this.readyState === 3) return
    this.readyState = 3
    sockets.delete(this.token)
    this.release()
    queueMicrotask(() => { this.emit('close'); this.listeners.clear() })
  }
}

type Running = {
  lease: string
  client: BackendSession
  sessionId?: string
  browser: boolean
  config: BackendSessionConfig
  settings: AppSettings
  ready?: (value: unknown) => void
  finished?: Promise<void>
  events: Promise<void>
}
let desktop: Running | undefined
let browser: Running | undefined
export function workspaceClock(session?: string) {
  return desktop?.sessionId === session ? desktop?.client.captureClockMs : undefined
}
let listening: Promise<unknown> | undefined
type SpeechSession = Pick<Running, 'config' | 'settings'>
const meetingVoices = new Map<string, Map<string, SpeechSession>>()

export async function syncGlossary(invoke: Invoke) {
  const document = await storeInvoke('glossary:snapshot', [], invoke) as GlossaryDocument
  const rules = await storeInvoke('word-rules:snapshot', [], invoke) as WordRulesDocument
  const { libraries } = realtimeGlossarySnapshot(document)
  await invoke('realtime:glossary', [[...libraries, ...realtimeWordRulesSnapshot(rules)]])
}

async function speechSnapshot(config: BackendSessionConfig, settings: AppSettings, invoke: Invoke, language: string) {
  const binding = normalizeModelBinding('tts', config.speechModelId || settings.synthesis.modelId)
  const voiceRef = config.speechVoiceRef ?? (config.speechVoice ? migrateLegacyVoice(config.speechVoice, binding).voiceRef : synthesisVoiceRef(settings))
  return (await voiceRuntime(invoke)).orchestrator.resolve({
    schemaVersion: 1, requestId: crypto.randomUUID(), modelBinding: binding, voiceRef, text: ' ', targetLanguage: language,
  }, 'realtime')
}

export async function prepareSpeech(config: BackendSessionConfig, settings: AppSettings, invoke: Invoke) {
  config.speechSnapshot = await speechSnapshot(config, settings, invoke, config.speechTargetLanguage ?? config.targetLanguages[0])
  if (config.speechSnapshot.modelBinding.startsWith('cloud:') && config.speechSnapshot.providerId !== 'mimo') {
    config.speechRelay = { url: 'managed', token: 'managed' }
  }
}

export async function meetingRelay(invoke: Invoke, settings: AppSettings, routes: BackendSessionConfig[]) {
  await setup(invoke)
  const lease = crypto.randomUUID()
  const voices = new Map<string, SpeechSession>()
  for (const config of routes) {
    if (config.speechRelay && config.speechSnapshot) {
      voices.set(config.targetLanguages[0], { config, settings })
    }
  }
  if (!voices.size) throw new Error('ttsRelayScopeMismatch')
  meetingVoices.set(lease, voices)
  return { lease, release: () => meetingVoices.delete(lease) }
}

async function relay(invoke: Invoke, session: SpeechSession | Map<string, SpeechSession>, payload: unknown) {
  const { language, text } = z.object({ language: z.string().min(1).max(32), text: z.string().min(1).max(64000) }).parse(payload)
  const route = session instanceof Map ? session.get(language) : session
  if (!route) throw new Error('ttsRelayScopeMismatch')
  const { config, settings } = route
  if (!config.speechSnapshot || !config.targetLanguages.includes(language)) throw new Error('ttsRelayScopeMismatch')
  const voice: ResolvedTtsRequest = session instanceof Map || config.speechSnapshot.targetLanguage === language
    ? config.speechSnapshot : await speechSnapshot(config, settings, invoke, language)
  const source = workspaceSpeechConnection(settings.modelWorkspace, 'tts', voice.modelBinding)
  const model = source && workspaceSpeechModel(source, voice.modelBinding)
  if (!source || !model) throw new Error('voiceModelMissing')
  const { conditioning } = voice
  const audio = conditioning.kind === 'reference-audio' ? await invoke('voices:audio', [conditioning.assetId]) as string : undefined
  const result = await synthesize(invoke, source, model, {
    id: crypto.randomUUID(), kind: 'tts', model: voice.modelBinding, text, target: language,
    voice: conditioning.kind === 'preset' || conditioning.kind === 'provider-voice' ? conditioning.voiceId : '',
    voiceRef: voice.voiceRef, conditioning, controls: voice.controls, output: voice.output, audio,
  })
  return result.audio
}

function setup(invoke: Invoke) {
  const refresh = () => {
    if (desktop || browser || meetingVoices.size) void syncGlossary(invoke).catch(console.error)
  }
  return listening ??= Promise.all([
    listen<Packet>('realtime:socket', ({ payload }) => sockets.get(payload[0])?.receive(payload)),
    listen<string>('realtime:meeting-release', ({ payload }) => { meetingVoices.delete(payload) }),
    listen<[string, string, string, unknown[]]>('realtime:request', async ({ payload: [id, lease, channel, args] }) => {
      try {
        const current = [desktop, browser].find(s => s?.lease === lease)
          ?? (channel === 'synthesize' ? meetingVoices.get(lease) : undefined)
        if (!current) throw new Error('sessionNotRunning')
        const value = channel === 'synthesize' ? await relay(invoke, current, args[0]) : await realtimeInvoke(channel, args, invoke)
        await invoke('realtime:reply', [id, value])
      } catch (error) {
        await invoke('realtime:reply', [id, null, error instanceof Error ? error.message : 'engineTransportUnavailable'])
      }
    }),
    listen('glossary:changed', refresh),
    listen('word-rules:changed', refresh),
  ])
}

async function mapping(client: BackendSession, config: BackendSessionConfig, settings: AppSettings, invoke: Invoke, browser: boolean) {
  const speech = config.outputMode === 'speech' && !browser
  if (speech && config.audioSource.kind === 'systemOutput') throw new Error('systemAudioSpeechUnavailable')
  const native = config.translationProvider === 'recognition' && config.recognitionProvider === 'aliyun' && config.targetLanguages.length
    ? REALTIME_S2S_MODELS.find(item => item === settings.recognition.aliyunModel) : undefined
  const s2sModel = config.outputMode === 'source' ? undefined
    : (config.s2sModel === undefined && !browser ? defaultDesktopS2s(settings) : config.s2sModel) ?? native
  const provider = s2sModel ? 'aliyun' : config.recognitionProvider
  if (provider && provider !== 'local') {
    const fields = recognitionFieldsOf({ ...settings.recognition, provider })
    config.recognitionOptions = { ...fields.recognitionOptions, apiKey: 'managed' }
  }
  if (config.translationProvider) {
    config.translationOptions = translationOptionsFor(settings.translation, config.translationProvider,
      config.translationBinding?.replace(/^mt-custom:/, ''), settings.modelWorkspace)
  }
  if (config.targetLanguages.length && !config.fallbackTranslationProvider) Object.assign(config, fallbackTranslationFieldsOf(settings.translation))
  if (speech && !s2sModel) await prepareSpeech(config, settings, invoke)
  const enabled = await client.models()
  const synthesis = { ...settings.synthesis, modelId: config.speechModelId?.replace(/^resource:/, '') || settings.synthesis.modelId,
    voice: config.speechVoice ?? settings.synthesis.voice }
  const mapped = browser ? mapBrowserSessionConfig(config, settings, enabled, { s2sModel })
    : mapSessionConfig(config, { ...settings, synthesis }, enabled,
      { output: config.outputMode, outputDeviceId: config.speechOutputDeviceId, s2sModel, ttsApiKey: 'managed' })
  if (!mapped) throw new Error('invalidConfiguration')
  if (!s2sModel && config.targetLanguages.length && config.outputMode !== 'source') await syncGlossary(invoke)
  return mapped
}

async function start(invoke: Invoke, config: BackendSessionConfig, isBrowser: boolean) {
  if (isBrowser ? browser : desktop) throw new Error('sessionAlreadyRunning')
  await setup(invoke)
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const lease = crypto.randomUUID()
  const instance = await invoke('realtime:instance', []) as { pid: number; instanceId: string }
  const connection: BackendConnection = {
    ...instance, baseUrl: 'http://localhost', authorizationHeader: () => ({}),
    open: url => new SessionSocket(invoke, lease, url) as unknown as WebSocket,
    async request(path, body) {
      const { status, data } = await invoke('realtime:http', [lease, path, body, path === '/sessions'
        ? { sourceLanguage: config.sourceLanguage, targetLanguages: config.targetLanguages, translationBinding: config.translationBinding } : null]) as { status: number; data: unknown }
      return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
    },
  }
  const play = (type: string, value?: unknown) => playback.get('realtime:playback-' + type)?.(undefined, lease, value)
  const finish = (force: boolean) => {
    if (current.finished) return current.finished
    current.finished = (async () => {
      current.ready?.('audioPlaybackUnavailable')
      play('close')
      await current.events
      await invoke('realtime:close', [lease, force])
    })().finally(() => {
      track(lease, isBrowser ? 'browser-captions' : 'interpretation')
      if (desktop === current) desktop = undefined
      if (browser === current) browser = undefined
      client.close()
    })
    return current.finished
  }
  const client = new BackendSession(connection, {
    onEvent: event => {
      if (isBrowser) {
        for (const listener of browserListeners) listener(event)
      } else if (event.type !== 'sessionStopped') {
        current.events = current.events.then(async () => { await invoke('realtime:event', [lease, event]) }).catch(console.error)
      }
      if (event.type === 'sessionStopped') void finish(false).catch(console.error)
    },
    preparePlayback: inputCable => new Promise((resolve, reject) => {
      const timer = setTimeout(() => current.ready?.('audioPlaybackUnavailable'), 5000)
      current.ready = result => {
        clearTimeout(timer)
        current.ready = undefined
        if (result === true) resolve()
        else reject(new Error(String(result)))
      }
      play('configure', { device: config.speechOutputDeviceId, inputCable })
    }),
    onChunk: chunk => play('chunk', chunk),
    onFence: generation => play('fence', generation),
    onLoss: () => { void finish(true).catch(console.error) },
    onClose: () => { void finish(true).catch(console.error) },
  })
  const current: Running = { lease, client, browser: isBrowser, settings, config, events: Promise.resolve() }
  if (isBrowser) {
    if (browser) throw new Error('sessionAlreadyRunning')
    browser = current
  } else {
    if (desktop) throw new Error('sessionAlreadyRunning')
    desktop = current
  }
  try {
    const mapped = await mapping(client, config, settings, invoke, isBrowser)
    current.sessionId = await client.start(mapped)
    const result = await invoke('realtime:activate', [lease])
    track(lease, isBrowser ? 'browser-captions' : 'interpretation', async () => {
      await client.stop()
      await current.finished
    })
    client.activate()
    return result
  } catch (error) {
    await finish(true).catch(console.error)
    throw error
  }
}

export async function realtimeInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  if (getCurrentWindow().label !== 'main') return invoke(channel, args)
  const [a, b, c] = args
  if (channel === 'engine:start-session') {
    const config = await storeInvoke(channel, args, async (name, data) => name === channel ? data[0] : invoke(name, data))
    return start(invoke, config as BackendSessionConfig, false)
  }
  if (channel === 'browser:start') return start(invoke, resolveSessionModelBindings(a as SessionConfig), true)
  const current = channel.startsWith('browser:') || (channel === 'engine:set-session-paused' && browser?.sessionId === a) ? browser : desktop
  if (channel.startsWith('realtime:playback-')) {
    if (!current || current.lease !== a) return
    switch (channel) {
      case 'realtime:playback-ready': return current.ready?.(b)
      case 'realtime:playback-ack': return current.client.acknowledge(b as PlaybackAck)
      case 'realtime:playback-device-lost': return current.client.stop()
    }
  }
  if (!current) {
    if (channel.startsWith('engine:')) return invoke(channel, args)
    throw new Error('sessionNotRunning')
  }
  if (channel.startsWith('engine:') && current.sessionId !== a) throw new Error('sessionNotRunning')
  switch (channel) {
    case 'browser:audio': return current.client.pushBrowserAudio(a as Parameters<BackendSession['pushBrowserAudio']>[0])
    case 'browser:reset': {
      const timeline = a as NonNullable<SessionConfig['browserTimeline']>
      await current.client.resetBrowser(timeline)
      current.config.browserTimeline = timeline
      return
    }
    case 'browser:end': return current.client.finishBrowser(typeof a === 'number' ? a : current.config.browserTimeline!.epoch)
    case 'browser:stop':
    case 'engine:stop-session':
      await current.client.stop()
      return current.finished
    case 'engine:set-session-paused': return current.client.pause(z.boolean().parse(b))
    case 'engine:control-speech': return current.client.controlSpeech(z.enum(['language', 'mute', 'live']).parse(b), z.string().nullish().parse(c) ?? undefined)
    case 'engine:resolve-playback': return current.client.resolvePlayback(z.string().parse(b), z.enum(['retry', 'skip']).parse(c))
    default: throw new Error('invalidConfiguration')
  }
}
