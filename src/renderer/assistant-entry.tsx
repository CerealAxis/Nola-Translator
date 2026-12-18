import './index.css'
import './features/voice-assistant/surface.css'
import { createRoot } from 'react-dom/client'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { desktopAppearanceData, desktopAppearanceVariables } from '../shared/desktop-appearance'
import type { VoiceView } from '../shared/voice-surface'
import { AssistantSurface } from './features/voice-assistant/AssistantSurface'

const root = createRoot(document.getElementById('root')!)
const html = document.documentElement
const system = matchMedia('(prefers-color-scheme: dark)')
let latest: VoiceView | undefined
let appearanceKey = ''

function theme(view: VoiceView) {
  const dark = view.theme === 'dark' || (view.theme === 'system' && system.matches)
  const key = JSON.stringify([dark, view.appearance])
  if (key === appearanceKey) return
  appearanceKey = key
  html.dataset.theme = dark ? 'dark' : 'light'
  html.classList.toggle('dark', dark)
  html.classList.toggle('light', !dark)
  if (view.appearance) {
    Object.assign(html.dataset, desktopAppearanceData(view.appearance))
    const vars = desktopAppearanceVariables(view.appearance, Number(html.dataset.systemTextScale) || 100, dark ? 'dark' : 'light')
    for (const [name, value] of Object.entries(vars)) html.style.setProperty(name, value)
  }
}

function render(view: VoiceView | null) {
  if (!view || !view.shape || (latest && view.seq <= latest.seq)) return
  latest = view
  theme(view)
  html.lang = view.locale
  root.render(view.shape === 'hidden' ? null : <AssistantSurface view={view} />)
}

system.addEventListener('change', () => { if (latest) theme(latest) })
void listen<VoiceView>('assistant:view', event => render(event.payload))
  .then(() => invoke<VoiceView>('desktop', { channel: 'assistant:ready', args: [] }))
  .then(render).catch(console.error)
