import { hashSecMsGecV2 } from 'msedge-tts/dist/SecMsGec'
import { astrBotSpeechPreset } from '../../shared/astrbot-speech-presets'
import type { WorkspaceConnection } from '../../shared/model-workspace'
import type { DirectModelRequest } from '../../shared/agent-workspace'
import { audio, byteBuffer, xml } from '../tts/adapters/sound'
import { synthesize as deepseek } from '../tts/adapters/deepseek-tts-synthesis'
import { synthesize as openai } from '../tts/adapters/openai-tts-api-synthesis'
import { synthesize as mimo } from '../tts/adapters/mimo-synthesis'
import { synthesize as fish } from '../tts/adapters/fishaudio-tts-synthesis'
import { synthesize as dashscope } from '../tts/adapters/dashscope-tts-synthesis'
import { synthesize as azure } from '../tts/adapters/azure-tts-synthesis'
import { synthesize as minimax } from '../tts/adapters/minimax-tts-synthesis'
import { synthesize as volcengine } from '../tts/adapters/volcengine-tts-synthesis'
import { synthesize as gemini } from '../tts/adapters/gemini-tts-synthesis'
import { synthesize as eleven } from '../tts/adapters/elevenlabs-tts-synthesis'
import { TtsCapabilityRegistry } from '../tts/tts-capability-registry'

export type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
const adapters = { 'deepseek-tts': deepseek, 'openai-tts-api': openai, mimo, 'fishaudio-tts': fish, 'dashscope-tts': dashscope,
  'azure-tts': azure, 'minimax-tts': minimax, 'volcengine-tts': volcengine, 'gemini-tts': gemini, 'elevenlabs-tts': eleven }

async function payload(body: BodyInit | null | undefined) {
  if (body instanceof FormData) {
    const form = await Promise.all(Array.from(body, async ([name, item]) => {
      if (typeof item === 'string') return { name, value: item }
      return { name, filename: item.name, mime: item.type, file: byteBuffer.from(await item.arrayBuffer()).toString('base64') }
    }))
    return { form }
  }
  if (body instanceof Uint8Array) return { binary: byteBuffer.from(body).toString('base64') }
  if (body && typeof body !== 'string') throw new Error('invalidFile')
  return { body }
}

// The Rust transport selects the endpoint's saved account and supplies authorization.
export function transport(invoke: Invoke, connection: WorkspaceConnection, permit?: string): typeof fetch {
  return async (input, init = {}) => {
    const url = String(input)
    const headers = new Headers(init.headers)
    init.signal?.throwIfAborted()
    const request = { url, method: init.method ?? 'GET', ...await payload(init.body),
      headers: Object.fromEntries([...headers].filter(([key]) => ['content-type', 'model', 'x-microsoft-outputformat'].includes(key))) }
    const response = permit
      ? await invoke('model-gateway:speech-provider', [connection.id, request, permit])
      : await invoke('model-gateway:voice-library', [connection.id, request])
    const { status, data } = response as { status: number; data: string }
    init.signal?.throwIfAborted()
    return new Response(data ? new Uint8Array(byteBuffer.from(data, 'base64')) : null, { status })
  }
}

// Public read-aloud client identifier from the installed msedge-tts protocol.
const client = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
export function capabilityRegistry(invoke: Invoke) {
  return new TtsCapabilityRegistry(async connection => {
    const url = 'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=' + client
    const result = await transport(invoke, connection)(url)
    if (!result.ok) throw new Error('voiceInventoryUnavailable')
    return result.json()
  }, connection => transport(invoke, connection))
}

export async function synthesize(invoke: Invoke, connection: WorkspaceConnection, model: WorkspaceConnection['models'][number],
  request: DirectModelRequest, permit: string) {
  const preset = astrBotSpeechPreset(connection.service)
  if (!preset || !model.enabled) throw new Error('voiceModelMissing')
  const base = (connection.endpoint || preset.endpoint || preset.fallback || '').replace(/\/+$/, '')
  const option = (key: string) => connection.options?.[key] ?? preset.fields?.[key] ?? ''
  const text = request.text ?? ''
  const voice = request.voice ?? ''
  const condition = request.conditioning
  const signal = AbortSignal.timeout(20000)
  const socket = (data: object) => invoke('model-gateway:speech-provider',
    [connection.id, { ...data, socket: true }, permit]) as Promise<string>
  if (connection.service === 'edge-tts') {
    const ticks = Math.floor(Date.now() / 1000) + 11644473600
    const signature = await hashSecMsGecV2(String((ticks - ticks % 300) * 10000000) + client)
    const controls = request.controls
    const rate = controls?.speed === undefined ? option('rate') : String((controls.speed - 1) * 100) + '%'
    const volume = controls?.volume === undefined ? option('volume') : String((controls.volume - 1) * 100) + '%'
    const pitch = controls?.pitch === undefined ? option('pitch') : String((2 ** (controls.pitch / 12) - 1) * 100) + '%'
    const ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="' + xml(voice.split('-').slice(0, 2).join('-')) +
      '"><voice name="' + xml(voice) + '"><prosody pitch="' + xml(pitch) + '" rate="' + xml(rate) + '" volume="' + xml(volume) + '">' +
      xml(text) + '</prosody></voice></speak>'
    return audio(await socket({ client, signature, ssml }), 'audio/mpeg')
  }
  const adapter = adapters[connection.service as keyof typeof adapters]
  if (!adapter) throw new Error('ttsAdapterMissing')
  const send = transport(invoke, connection, permit)
  const http = async (url: string, init: RequestInit) => {
    const result = await send(url, { ...init, signal })
    if (!result.ok) throw new Error('Provider returned HTTP ' + result.status)
    return result
  }
  const post = (url: string, body: unknown, headers?: Record<string, string>) => http(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  })
  return adapter({ request, model, voice, targetLanguage: request.target || 'zh-CN', text, base, option,
    http, post, condition, wav: async response => audio(byteBuffer.from(await response.arrayBuffer())),
    cosyVoice: async (model, voice, text) => byteBuffer.from(await socket({ model, voice, text }), 'base64'),
  })
}
