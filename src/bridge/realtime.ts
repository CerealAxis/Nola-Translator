import { track } from './activity'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { z } from 'zod'
import { BackendSession, type BackendConnection } from './backend-session-core'
import { byteBuffer } from './tts/adapters/sound'
import type { PlaybackAck } from './realtime-playback'
import type { EngineEvent, SessionConfig } from '../shared/contracts'
import { sessionConfigSchema } from '../shared/schemas'
import { isModelEnabled, quickGatewayBinding, sceneModelBinding } from '../shared/model-policy'
import type { GlossaryDocument } from '../shared/glossary'
import { activeRules, type TextProcessingConfig } from '../shared/text-processing'
import { realtimeGlossarySnapshot } from '../shared/realtime-glossary'
import { realtimeWordRulesSnapshot, type WordRulesDocument } from '../shared/word-rules'
import { mapSessionConfig, mapBrowserSessionConfig, type BackendSessionConfig } from '../shared/session-mapping'
import { NO_TRANSLATION_LANGUAGE, REALTIME_S2S_MODELS, type AppSettings } from '../shared/settings'
import { defaultDesktopS2s } from '../shared/live-translation'
import { resolveSessionModelBindings, normalizeModelBinding } from '../shared/model-gateway'
import { translationOptionsFor, fallbackTranslationFieldsOf } from '../shared/cloud-config'
import { migrateLegacyVoice } from '../shared/tts/migration'
import { synthesisVoiceRef } from '../shared/tts/settings-migration'
import type { ResolvedTtsRequest } from '../shared/tts/synthesis'
import { storeInvoke } from './stores/adapter'
import { voiceRuntime } from './voices'
import { gatewaySpeech } from './gateway'
import type { Invoke } from './voices/transport'

type Listener = (...args: unknown[]) => void
const playback = new Map<string, Listener>()
const browserListeners = new Set<(event: EngineEvent) => void>()
export function onPlayback(channel: string, fn: Listener) {
  playback.set(channel, fn)
  return () => { if (playback.get(channel) === fn) playback.delete(channel) }
}
export function onBrowserEvent(listener: (event: EngineEvent) => void) {
  browserListeners.add(listener)
  return () => { browserListeners.delete(listener) }
}

type Packet = [string, 'text' | 'binary' | 'close', string]
const sockets = new Map<string, SessionSocket>()
export class SessionSocket {
  readonly token = crypto.randomUUID()
  private writes: Promise<void>
  closed = false
  onMessage?: (data: string | Buffer) => void
  onClose?: () => void

  constructor(private invoke: Invoke, private lease: string, kind: 'events' | 'audio', hello: object) {
    sockets.set(this.token, this)
    this.writes = invoke('realtime:socket-open', [lease, this.token, kind]).then(() => {
      if (this.closed) this.release()
    }).catch(() => this.close())
    this.send(hello)
  }

  receive([, type, body]: Packet) {
    if (type === 'close') this.close()
    else this.onMessage?.(type === 'binary' ? byteBuffer.from(body, 'base64') : body)
  }

  send(frame: object) {
    this.writes = this.writes.then(async () => {
      if (!this.closed) await this.invoke('realtime:socket-send', [this.lease, this.token, JSON.stringify(frame)])
    }).catch(() => this.close())
  }

  private release() {
    void this.invoke('realtime:socket-close', [this.lease, this.token]).catch(console.error)
  }

  close() {
    if (this.closed) return
    this.closed = true
    sockets.delete(this.token)
    this.release()
    queueMicrotask(() => this.onClose?.())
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
  finish: (force: boolean) => Promise<void>
  finished?: Promise<void>
  events: Promise<void>
}
let desktop: Running | undefined
let browser: Running | undefined
let desktopStart: { lease: string; abort: AbortController } | undefined

function cancelDesktopStart(lease: string) {
  if (desktopStart?.lease === lease) desktopStart.abort.abort(new Error('sessionStartCancelled'))
}
export function workspaceClock(session?: string) {
  return desktop?.sessionId === session ? desktop?.client.captureClockMs : undefined
}
let listening: Promise<unknown> | undefined
type SpeechSession = Pick<Running, 'config' | 'settings'>
const meetingVoices = new Map<string, Map<string, SpeechSession>>()

export async function syncGlossary(invoke: Invoke) {
  const { values } = await storeInvoke('text-processing:snapshot', [], invoke) as TextProcessingConfig
  const scenes = ['quick-interpret', 'meeting', 'game:voice'].map(scene => activeRules(values, scene))
  const terms = new Set(scenes.flatMap(scene => scene.glossary))
  const protect = new Set(scenes.flatMap(scene => scene.protect))
  const document = await storeInvoke('glossary:snapshot', [], invoke) as GlossaryDocument
  const rules = await storeInvoke('word-rules:snapshot', [], invoke) as WordRulesDocument
  const { libraries } = realtimeGlossarySnapshot(document, terms)
  await invoke('realtime:glossary', [[...libraries, ...realtimeWordRulesSnapshot(rules, protect)]])
}

async function speechSnapshot(config: BackendSessionConfig, settings: AppSettings, invoke: Invoke, language: string) {
  const binding = normalizeModelBinding('tts', config.speechModelId || settings.synthesis.modelId)
  const voiceRef = config.speechVoiceRef ?? (config.speechVoice ? migrateLegacyVoice(config.speechVoice, binding).voiceRef : synthesisVoiceRef(settings, binding))
  return (await voiceRuntime(invoke)).orchestrator.resolve({
    schemaVersion: 1, requestId: crypto.randomUUID(), modelBinding: binding, voiceRef, text: ' ', targetLanguage: language,
  }, 'realtime')
}

export async function prepareSpeech(config: BackendSessionConfig, settings: AppSettings, invoke: Invoke) {
  config.speechSnapshot = await speechSnapshot(config, settings, invoke, config.speechTargetLanguage ?? config.targetLanguages[0])
  if (config.speechSnapshot.modelBinding.startsWith('cloud:') && config.speechSnapshot.providerId !== 'mimo') {
    config.speechRelay = true
  }
}

export async function meetingRelay(invoke: Invoke, settings: AppSettings, routes: BackendSessionConfig[]) {
  await bootRealtime(invoke)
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
  const { language, text, permit } = z.object({
    language: z.string().min(1).max(32), text: z.string().min(1).max(64000), permit: z.string().uuid(),
  }).parse(payload)
  const route = session instanceof Map ? session.get(language) : session
  if (!route) throw new Error('ttsRelayScopeMismatch')
  const { config, settings } = route
  if (!config.speechSnapshot || !config.targetLanguages.includes(language)) throw new Error('ttsRelayScopeMismatch')
  const voice: ResolvedTtsRequest = session instanceof Map || config.speechSnapshot.targetLanguage === language
    ? config.speechSnapshot : await speechSnapshot(config, settings, invoke, language)
  const { conditioning } = voice
  const audio = conditioning.kind === 'reference-audio' ? await invoke('voices:audio', [conditioning.assetId]) as string : undefined
  const result = await gatewaySpeech(invoke, settings, {
    id: crypto.randomUUID(), kind: 'tts', model: voice.modelBinding, text, target: language,
    voice: conditioning.kind === 'preset' || conditioning.kind === 'provider-voice' ? conditioning.voiceId : '',
    voiceRef: voice.voiceRef, conditioning, controls: voice.controls, output: voice.output, audio,
  }, { kind: 'realtime', permit })
  return result.audio
}

const overlayIntent = sessionConfigSchema.pick({
  audioSource: true, sourceLanguage: true, targetLanguages: true,
  recognitionBinding: true, translationBinding: true, speechModelId: true,
  allowIntermediateTranslation: true, intermediateTranslationIntervalMs: true,
})

async function overlayConfig(invoke: Invoke, input: unknown): Promise<SessionConfig> {
  const intent = overlayIntent.parse(input)
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const outputMode = settings.translation.targetLanguage === NO_TRANSLATION_LANGUAGE
    ? 'source' : settings.realtime?.outputMode === 'speech' ? 'speech' : 'translation'
  const s2sModel = outputMode === 'source' ? null : settings.realtime?.quickS2sModel === undefined
    ? defaultDesktopS2s(settings) : settings.realtime.quickS2sModel
  const binding = (kind: 'asr' | 'mt' | 'tts', requested?: string) => {
    const selected = normalizeModelBinding(kind, requested)
    const inherited = quickGatewayBinding(settings, kind)
    const localFallback = inherited === undefined && selected.startsWith('resource:') && isModelEnabled(settings, kind, selected)
    if (!selected || (selected !== (inherited ?? sceneModelBinding(settings, kind)) && !localFallback)) throw new Error('modelNotReady')
    return selected
  }
  const speech = outputMode === 'speech'
  const voice = speech && !s2sModel ? binding('tts', intent.speechModelId) : undefined
  return {
    ...intent, outputMode, captionsEnabled: !speech || settings.realtime?.captionsEnabled !== false, s2sModel, recognitionMode: 'realtime',
    recognitionBinding: s2sModel ? undefined : binding('asr', intent.recognitionBinding),
    translationBinding: s2sModel || outputMode === 'source' ? undefined : binding('mt', intent.translationBinding),
    speechModelId: voice, speechVoiceRef: voice ? synthesisVoiceRef(settings, voice) : undefined,
    speechOutputDeviceId: speech ? settings.realtime?.speechOutputDeviceId : undefined,
    speechTargetLanguage: speech && intent.targetLanguages.includes(settings.realtime?.speechTargetLanguage ?? '')
      ? settings.realtime?.speechTargetLanguage : undefined,
  }
}

export function bootRealtime(invoke: Invoke, prepareOverlay?: (config: SessionConfig) => void) {
  const refresh = () => {
    if (desktop || browser || meetingVoices.size) void syncGlossary(invoke).catch(console.error)
  }
  return listening ??= Promise.all([
    listen<Packet>('realtime:socket', ({ payload }) => sockets.get(payload[0])?.receive(payload)),
    listen<string>('realtime:meeting-release', ({ payload }) => { meetingVoices.delete(payload) }),
    listen<string>('realtime:cancel-start', ({ payload }) => cancelDesktopStart(payload)),
    listen<[string, string, string, unknown[]]>('realtime:request', async ({ payload: [id, lease, channel, args] }) => {
      try {
        if (channel === 'overlay:start-session') {
          const result = await startDesktop(invoke, lease, async signal => {
            if (!await invoke('realtime:overlay-start-pending', [lease])) throw new Error('sessionStartCancelled')
            signal.throwIfAborted()
            const config = await overlayConfig(invoke, args[0])
            signal.throwIfAborted()
            prepareOverlay?.(config)
            return config
          })
          let delivered = false
          try {
            delivered = Boolean(await invoke('realtime:reply', [id, result]))
          } finally {
            const current = desktop
            if (!delivered && current?.lease === lease) {
              await current.client.stop().then(() => current.finish(false), () => current.finish(true))
            }
          }
          return
        }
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
    listen('text-processing:changed', refresh),
  ])
}

async function mapping(client: BackendSession, config: BackendSessionConfig, settings: AppSettings, invoke: Invoke, browser: boolean) {
  const speech = config.outputMode === 'speech' && !browser
  if (speech && config.audioSource.kind === 'systemOutput') throw new Error('systemAudioSpeechUnavailable')
  const native = config.translationProvider === 'recognition' && config.recognitionProvider === 'aliyun' && config.targetLanguages.length
    ? REALTIME_S2S_MODELS.find(item => item === settings.recognition.aliyunModel) : undefined
  const s2sModel = config.outputMode === 'source' ? undefined
    : (config.s2sModel === undefined && !browser ? defaultDesktopS2s(settings) : config.s2sModel) ?? native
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
      { output: config.outputMode, outputDeviceId: config.speechOutputDeviceId, s2sModel })
  if (!mapped) throw new Error('invalidConfiguration')
  if (!s2sModel && config.targetLanguages.length && config.outputMode !== 'source') await syncGlossary(invoke)
  return mapped
}

async function startDesktop(invoke: Invoke, lease: string, configure: (signal: AbortSignal) => unknown) {
  if (desktopStart || desktop) throw new Error('sessionAlreadyRunning')
  const attempt = { lease, abort: new AbortController() }
  desktopStart = attempt
  const { signal } = attempt.abort
  try {
    const config = await configure(signal)
    signal.throwIfAborted()
    const prepared = await storeInvoke('engine:start-session', [config], async (name, data) =>
      name === 'engine:start-session' ? data[0] : invoke(name, data))
    signal.throwIfAborted()
    return await start(invoke, prepared as BackendSessionConfig, false, lease, signal)
  } catch (error) {
    signal.throwIfAborted()
    throw error
  } finally {
    desktopStart = undefined
  }
}

async function start(invoke: Invoke, config: BackendSessionConfig, isBrowser: boolean, lease: string = crypto.randomUUID(), signal?: AbortSignal) {
  if (isBrowser ? browser : desktop) throw new Error('sessionAlreadyRunning')
  await bootRealtime(invoke)
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  signal?.throwIfAborted()
  const instance = await invoke('realtime:instance', [lease]) as { pid: number; instanceId: string }
  signal?.throwIfAborted()
  const connection: BackendConnection = {
    ...instance,
    open: (kind, hello) => new SessionSocket(invoke, lease, kind, hello),
    async input(epoch, frame) {
      await invoke('realtime:input', [lease, epoch, frame])
    },
    async request(path, body) {
      const { status, data } = await invoke('realtime:http', [lease, path, body, path === '/sessions'
        ? { sourceLanguage: config.sourceLanguage, targetLanguages: config.targetLanguages, translationBinding: config.translationBinding } : null]) as { status: number; data: unknown }
      return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
    },
  }
  const play = (type: string, value?: unknown) => playback.get('realtime:playback-' + type)?.(lease, value)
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
  const current: Running = { lease, client, browser: isBrowser, settings, config, finish, events: Promise.resolve() }
  if (isBrowser) {
    if (browser) throw new Error('sessionAlreadyRunning')
    browser = current
  } else {
    if (desktop) throw new Error('sessionAlreadyRunning')
    desktop = current
  }
  const cancelPlaybackPreparation = () => { current.ready?.('sessionStartCancelled') }
  signal?.addEventListener('abort', cancelPlaybackPreparation, { once: true })
  try {
    const mapped = await mapping(client, config, settings, invoke, isBrowser)
    current.sessionId = await client.start(mapped, signal)
    signal?.throwIfAborted()
    const result = await invoke('realtime:activate', [lease, config.captionsEnabled !== false])
    signal?.throwIfAborted()
    track(lease, isBrowser ? 'browser-captions' : 'interpretation', async () => {
      await client.stop()
      await current.finished
    })
    client.activate()
    return result
  } catch (error) {
    if (signal?.aborted && current.sessionId) await client.stop().catch(() => {})
    await finish(true).catch(console.error)
    throw error
  } finally {
    signal?.removeEventListener('abort', cancelPlaybackPreparation)
  }
}

export async function realtimeInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  const label = getCurrentWindow().label
  if (channel === 'engine:cancel-session-start') {
    const lease = z.uuid().parse(args[0])
    if (label === 'overlay') return invoke('overlay:cancel-start', [lease])
    if (label === 'main') cancelDesktopStart(lease)
    return
  }
  if (label === 'overlay' && channel === 'engine:start-session') {
    return invoke('overlay:start-session', [overlayIntent.parse(args[0]), z.uuid().nullish().parse(args[1]) ?? crypto.randomUUID()])
  }
  if (label !== 'main') return invoke(channel, args)
  const [a, b, c] = args
  if (channel === 'engine:start-session') {
    return startDesktop(invoke, z.uuid().nullish().parse(b) ?? crypto.randomUUID(), () => a)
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
