import { stopRouteTransition } from '../route-motion'
import { prefersReducedMotion, REDUCED_MOTION_QUERY } from './motion-preferences'
import { stopThemeTransition } from './theme-transition'
import { settingsStore } from '@/store/settingsStore'
import { desktopAppearanceData, desktopAppearanceVariables } from '../../shared/desktop-appearance'
import { DEFAULT_APPEARANCE } from '../../shared/settings'

const root = document.documentElement
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
const reducedMotion = window.matchMedia(REDUCED_MOTION_QUERY)
let systemTextScale = Number(root.dataset.systemTextScale) || 100
let previousVariables = (root.dataset.appearanceVariables ?? '').split(' ').filter(Boolean)

function applyAppearancePreferences(): void {
  const settings = settingsStore.getState().settings
  syncReducedMotion()
  if (!settings) return
  const { theme } = settings
  const appearance = { ...DEFAULT_APPEARANCE, ...settings.appearance }
  const dark = theme === 'dark' || (theme === 'system' && systemTheme.matches)
  root.dataset.theme = dark ? 'dark' : 'light'
  root.classList.toggle('dark', dark)
  root.classList.toggle('light', !dark)
  Object.assign(root.dataset, desktopAppearanceData(appearance))
  const variables = desktopAppearanceVariables(appearance, systemTextScale, dark ? 'dark' : 'light')
  for (const name of previousVariables) {
    if (!(name in variables)) root.style.removeProperty(name)
  }
  for (const [name, value] of Object.entries(variables)) {
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value)
  }
  previousVariables = Object.keys(variables)
}

function syncReducedMotion(): void {
  if (prefersReducedMotion()) {
    if (root.dataset.reduceMotion !== 'true') {
      root.dataset.reduceMotion = 'true'
      stopRouteTransition()
      stopThemeTransition()
    }
  } else {
    delete root.dataset.reduceMotion
  }
}

applyAppearancePreferences()
const unsubscribe = settingsStore.subscribe(applyAppearancePreferences)
const unsubscribeScale = window.nolaTranslator?.onSystemTextScaleChanged?.(scale => {
  systemTextScale = scale
  root.dataset.systemTextScale = String(scale)
  applyAppearancePreferences()
})
systemTheme.addEventListener('change', applyAppearancePreferences)
reducedMotion.addEventListener('change', syncReducedMotion)
import.meta.hot?.dispose(() => {
  unsubscribe()
  unsubscribeScale?.()
  systemTheme.removeEventListener('change', applyAppearancePreferences)
  reducedMotion.removeEventListener('change', syncReducedMotion)
})
