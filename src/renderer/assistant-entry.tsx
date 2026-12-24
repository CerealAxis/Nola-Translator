import './index.css'
import './features/voice-assistant/surface.css'
import { createRoot } from 'react-dom/client'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { SYSTEM_TEXT_SCALE_CHANGED } from '../shared/bridge'
import { desktopAppearanceData, desktopAppearanceVariables } from '../shared/desktop-appearance'
import type { VoiceView } from '../shared/voice-surface'
import { AssistantSurface } from './features/voice-assistant/AssistantSurface'

const root = createRoot(document.getElementById('root')!)
const html = document.documentElement
const system = matchMedia('(prefers-color-scheme: dark)')
let latest: VoiceView | undefined
let appearanceKey = ''
let previousVariables = (html.dataset.appearanceVariables ?? '').split(' ').filter(Boolean)

function theme(view: VoiceView) {
  const dark = view.theme === 'dark' || (view.theme === 'system' && system.matches)
  const systemTextScale = Number(html.dataset.systemTextScale) || 100
  const key = JSON.stringify([dark, view.appearance, systemTextScale])
  if (key === appearanceKey) return
  appearanceKey = key
  html.dataset.theme = dark ? 'dark' : 'light'
  html.classList.toggle('dark', dark)
  html.classList.toggle('light', !dark)
  if (view.appearance) Object.assign(html.dataset, desktopAppearanceData(view.appearance))
  const vars = view.appearance
    ? desktopAppearanceVariables(view.appearance, systemTextScale, dark ? 'dark' : 'light')
    : { '--nola-text-scale': String(systemTextScale / 100) }
  for (const name of previousVariables) if (!(name in vars)) html.style.removeProperty(name)
  for (const [name, value] of Object.entries(vars)) html.style.setProperty(name, value)
  previousVariables = Object.keys(vars)
}

function render(view: VoiceView | null) {
  if (!view || !view.shape || (latest && view.seq <= latest.seq)) return
  latest = view
  theme(view)
  html.lang = view.locale
  root.render(view.shape === 'hidden' ? null : <AssistantSurface view={view} />)
}

system.addEventListener('change', () => { if (latest) theme(latest) })
void listen<[number]>(SYSTEM_TEXT_SCALE_CHANGED, ({ payload: [scale] }) => {
  html.dataset.systemTextScale = String(scale)
  if (latest) theme(latest)
}).catch(console.error)
void listen<VoiceView>('assistant:view', event => render(event.payload))
  .then(() => invoke<VoiceView>('desktop', { channel: 'assistant:ready', args: [] }))
  .then(render).catch(console.error)
