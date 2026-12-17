import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { feedbackUpload, feedbackMediaType, feedbackMediaLimit, feedbackPost } from '../shared/nola-account'
import { activity, bootActivity } from './activity'
import { storeInvoke } from './stores/adapter'
import { voiceInvoke } from './voices'
import { screenInvoke } from './screen'
import { recognizeRecording, videoInvoke } from './video'
import { bootCaptions, prepareCaptions, broadcastInvoke } from './broadcast'
import { gameInvoke } from './game'
import { bootBrowser, browserInvoke } from './browser'
import { realtimeInvoke, onPlayback } from './realtime'
import { meetingInvoke } from './meeting'
import { comicInvoke } from './comic'
import { gatewayInvoke } from './gateway'
import { workbenchInvoke } from './workbench'
import { desktopAppearanceData, desktopAppearanceVariables, type DesktopAppearanceBoot } from '../shared/desktop-appearance'
import { normalizeSettings } from '../shared/settings-normalization'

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

type Listener = (event: unknown, ...args: unknown[]) => void
function appearanceBoot(): DesktopAppearanceBoot {
  const { preferences, theme: saved, systemTextScale } = window.nolaHost
  const { theme, appearance } = normalizeSettings({ theme: saved, appearance: preferences }, () => false)
  const mode = theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' : theme
  return { theme, systemTextScale, variables: desktopAppearanceVariables(appearance, systemTextScale, mode), data: desktopAppearanceData(appearance) }
}
const subscriptions = new Map<string, { handlers: Set<Listener>; stop: Promise<UnlistenFn> }>()

function on(channel: string, fn: Listener) {
  if (channel.startsWith('realtime:playback-')) return onPlayback(channel, fn)
  let entry = subscriptions.get(channel)
  if (!entry) {
    const handlers = new Set<Listener>()
    const stop = listen<unknown[]>(channel, event => {
      for (const handler of [...handlers]) handler(undefined, ...event.payload)
    })
    entry = { handlers, stop }
    subscriptions.set(channel, entry)
  }
  entry.handlers.add(fn)
  if (channel === 'app:main-error-notification' && getCurrentWindow().label === 'overlay-toast') {
    void entry.stop.then(() => call('app:overlay-toast-ready', [])).then(values => {
      if (Array.isArray(values) && entry?.handlers.has(fn)) for (const value of values) fn(undefined, value)
    })
  }
  if (channel === 'overlay:menu-changed' && getCurrentWindow().label === 'overlay-menu') {
    void entry.stop.then(() => call('overlay:menu-ready', [])).then(value => {
      if (value && entry?.handlers.has(fn)) fn(undefined, value)
    })
  }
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
  if (channel.startsWith('voices:') || (channel === 'app:direct-model' && (args[0] as { kind?: string })?.kind === 'tts')) {
    return voiceInvoke(channel, args, rawInvoke)
  }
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

async function request(channel: string, ...args: unknown[]) {
  if (getCurrentWindow().label === 'main') {
    if (channel === 'feature-activity:snapshot') return activity.snapshot()
    if (channel === 'feature-activity:stop') return activity.stop()
    if (channel === 'app:confirm-quit') await activity.stop()
  }
  if (channel === 'share:command' || channel === 'obs:configure') return broadcastInvoke(channel, args, call)
  prepareCaptions(channel, args)
  if (channel === 'browser:connection' || channel === 'browser:caption-service') return browserInvoke(channel, args, call)
  if (channel.startsWith('realtime:') || ['engine:start-session', 'engine:set-session-paused', 'engine:stop-session',
    'engine:control-speech', 'engine:resolve-playback'].includes(channel)) return realtimeInvoke(channel, args, call)
  if (channel.startsWith('meeting-mode:')) return meetingInvoke(channel, args, call)
  if (['cloud-model:list', 'cloud-model:probe', 'cloud-model:chatgpt-plan', 'hub:model-card',
    'app:agent-workspace', 'language-model:comics', 'document:print-text', 'app:direct-model',
    'app:language-model:stream', 'app:language-model:cancel', 'app:language-model:audio-result'].includes(channel)) {
    return workbenchInvoke(channel, args, call)
  }
  if (channel === 'meeting:recognize-recording') {
    return recognizeRecording(call, args[0] as string, args[1] as import('../shared/contracts').MeetingRecognition)
  }
  if (channel.startsWith('video:')) return videoInvoke(channel, args, call)
  if (channel.startsWith('comic:') && !channel.startsWith('comic:flush-')) return comicInvoke(channel, args, call)
  return storeInvoke(channel, args, call)
}

export const ipcRenderer = {
  on, off, removeListener: off, invoke: request,
  send: (channel: string, ...args: unknown[]) => { void request(channel, ...args).catch(console.error) },
  sendSync: (channel: string) => channel === 'platform:macos-major' ? window.nolaHost.macOSMajor : appearanceBoot(),
} as DesktopIpc

export interface DesktopIpc {
  on<T extends unknown[]>(channel: string, handler: (event: unknown, ...args: T) => void): void
  off: DesktopIpc['on']
  removeListener: DesktopIpc['on']
  invoke<T>(channel: string, ...args: unknown[]): Promise<T>
  send(channel: string, ...args: unknown[]): void
  sendSync<T>(channel: string): T
}

if (getCurrentWindow().label === 'main') {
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
