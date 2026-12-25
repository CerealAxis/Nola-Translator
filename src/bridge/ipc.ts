import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { feedbackUpload, feedbackMediaType, feedbackMediaLimit, feedbackPost } from '../shared/nola-account'
import { activity, bootActivity } from './activity'
import { storeInvoke } from './stores/adapter'
import { voiceInvoke } from './voices'
import { screenInvoke } from './screen'
import { importRecording, recognizeRecording, videoInvoke } from './video'
import { bootCaptions, prepareCaptions, broadcastInvoke } from './broadcast'
import { gameInvoke } from './game'
import { bootBrowser, browserInvoke } from './browser'
import { bootRealtime, realtimeInvoke, onPlayback } from './realtime'
import { meetingInvoke } from './meeting'
import { comicInvoke } from './comic'
import { gatewayInvoke, gatewayRequest } from './gateway'
import { workbenchInvoke } from './workbench'
import { desktopAppearanceData, desktopAppearanceVariables, type DesktopAppearanceBoot } from '../shared/desktop-appearance'
import { normalizeSettings } from '../shared/settings-normalization'
import type { AssistantHost } from './voice-assistant'

declare global {
  interface Window {
    nolaHost: {
      platform: string
      arch: string
      XDG_SESSION_TYPE?: string
      WAYLAND_DISPLAY?: string
      macOSMajor: number
      systemTextScale: number
      preferences?: unknown
      theme?: string
    }
  }
}

type Listener = (...args: unknown[]) => void
export function appearanceBoot(): DesktopAppearanceBoot {
  const { preferences, theme: saved, systemTextScale } = window.nolaHost
  const { theme, appearance } = normalizeSettings({ theme: saved, appearance: preferences }, () => false)
  const mode = theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' : theme
  return { theme, systemTextScale, variables: desktopAppearanceVariables(appearance, systemTextScale, mode), data: desktopAppearanceData(appearance) }
}
const subscriptions = new Map<string, { handlers: Set<Listener>; stop: Promise<UnlistenFn> }>()

export function subscribe<T extends unknown[]>(channel: string, fn: (...args: T) => void): () => void
export function subscribe(channel: string, fn: Listener) {
  if (channel.startsWith('realtime:playback-')) return onPlayback(channel, fn)
  let entry = subscriptions.get(channel)
  if (!entry) {
    const handlers = new Set<Listener>()
    const stop = listen<unknown[]>(channel, event => {
      for (const handler of [...handlers]) handler(...event.payload)
    })
    entry = { handlers, stop }
    subscriptions.set(channel, entry)
  }
  const handler: Listener = (...args) => fn(...args)
  entry.handlers.add(handler)
  if (channel === 'app:main-error-notification' && getCurrentWindow().label === 'overlay-toast') {
    void entry.stop.then(() => call('app:overlay-toast-ready', [])).then(values => {
      if (Array.isArray(values) && entry?.handlers.has(handler)) for (const value of values) fn(value)
    })
  }
  if (channel === 'overlay:menu-changed' && getCurrentWindow().label === 'overlay-menu') {
    void entry.stop.then(() => call('overlay:menu-ready', [])).then(value => {
      if (value && entry?.handlers.has(handler)) fn(value)
    })
  }
  return () => off(channel, handler)
}

function off(channel: string, fn: Listener) {
  const entry = subscriptions.get(channel)
  if (!entry) return
  entry.handlers.delete(fn)
  if (!entry.handlers.size) {
    subscriptions.delete(channel)
    void entry.stop.then(stop => stop())
  }
}

async function call(channel: string, args: unknown[]) {
  if (channel.startsWith('game:')) return gameInvoke(channel, args, call)
  if (channel.startsWith('screen:')) return screenInvoke(channel, args, call)
  if (channel === 'app:language-model:cancel') return gatewayInvoke('model-gateway:cancel', args, rawInvoke)
  if (channel === 'voices:preview' || channel === 'voices:read') return gatewayInvoke(channel, args, rawInvoke)
  if (channel.startsWith('voices:')) return voiceInvoke(channel, args, rawInvoke)
  if (channel.startsWith('model-gateway:') && channel !== 'model-gateway:open-performance-monitor') {
    return gatewayInvoke(channel, args, rawInvoke)
  }
  return rawInvoke(channel, args)
}

async function rawInvoke(channel: string, args: unknown[]) {
  try {
    if (channel === 'nola-account:feedback-upload') {
      const { name, bytes } = feedbackUpload.parse(args[0])
      const type = feedbackMediaType(name)
      if (!type || !bytes.byteLength) throw new Error('FEEDBACK_INVALID_MEDIA')
      if (bytes.byteLength > feedbackMediaLimit(type)) throw new Error('FEEDBACK_MEDIA_TOO_LARGE')
      return await invoke('feedback_upload', bytes, { headers: { 'x-upload-name': encodeURIComponent(name) } })
    }
    if (channel === 'nola-account:feedback-submit') args = [feedbackPost.parse(args[0])]
    const result = await invoke('desktop', { channel, args })
    if (typeof result === 'string' && result.startsWith('nola-audio://')) {
      return convertFileSrc(result.slice('nola-audio://'.length), 'nola-audio')
    }
    return result
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error))
  }
}

export function request<T = unknown>(channel: string, ...args: unknown[]): Promise<T>
export async function request(channel: string, ...args: unknown[]) {
  if (getCurrentWindow().label === 'main') {
    if (channel === 'feature-activity:snapshot') return activity.snapshot()
    if (channel === 'feature-activity:stop') return activity.stop()
    if (channel === 'app:confirm-quit') await activity.stop()
  }
  if (channel === 'share:command' || channel === 'obs:configure') return broadcastInvoke(channel, args, call)
  prepareCaptions(channel, args)
  if (channel === 'browser:connection' || channel === 'browser:caption-service') return browserInvoke(channel, args, call)
  if (channel.startsWith('realtime:') || ['engine:start-session', 'engine:cancel-session-start', 'engine:set-session-paused', 'engine:stop-session',
    'engine:control-speech', 'engine:resolve-playback'].includes(channel)) return realtimeInvoke(channel, args, call)
  if (channel.startsWith('meeting-mode:')) return meetingInvoke(channel, args, call)
  if (['model-gateway:probe', 'model-gateway:request', 'model-gateway:stream',
    'app:language-model:cancel', 'app:language-model:audio-result'].includes(channel)) {
    return gatewayRequest(channel, args, call)
  }
  if (['cloud-model:list', 'cloud-model:chatgpt-plan', 'hub:model-card',
    'app:agent-workspace', 'language-model:comics', 'document:print-text'].includes(channel)) {
    return workbenchInvoke(channel, args, call)
  }
  if (channel === 'meeting:recognize-recording') {
    return recognizeRecording(call, args[0] as string, args[1] as import('../shared/contracts').MeetingRecognition)
  }
  if (channel === 'meeting:import-recording') {
    return importRecording(call, args[0] as File, args[1] as import('../shared/contracts').RecordingImport)
  }
  if (channel === 'video:job') return videoInvoke(args, call)
  if (channel.startsWith('comic:') && !channel.startsWith('comic:flush-')) return comicInvoke(channel, args, call)
  return storeInvoke(channel, args, call)
}

export async function bootAssistantForMain(host: AssistantHost) {
  if (!isTauri() || getCurrentWindow().label !== 'main') return
  const { bootAssistant } = await import('./voice-assistant')
  await bootAssistant(call, host)
}

if (getCurrentWindow().label === 'main') {
  void bootRealtime(call, config => prepareCaptions('engine:start-session', [config])).catch(console.error)
  void bootActivity(request).catch(console.error)
  void request('model-gateway:sync').catch(console.error)
  void bootCaptions(call).catch(console.error)
  void bootBrowser(call).catch(console.error)
}

document.addEventListener('mousedown', event => {
  if (event.button !== 0 || event.defaultPrevented) return
  for (const el of event.composedPath()) {
    if (!(el instanceof HTMLElement)) continue
    if (el.matches('button,input,textarea,select,a,[role="button"],[contenteditable]')) return
    const region = getComputedStyle(el).getPropertyValue('-webkit-app-region')
    if (region === 'no-drag') return
    if (region === 'drag') {
      void getCurrentWindow().startDragging()
      return
    }
  }
})
document.addEventListener('click', event => {
  const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (anchor instanceof HTMLAnchorElement && /^https?:/.test(anchor.href) && anchor.origin !== location.origin) {
    event.preventDefault()
    void request('app:open-default-browser', anchor.href)
  }
})
