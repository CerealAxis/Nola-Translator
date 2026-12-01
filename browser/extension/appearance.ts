import { desktopPalette, desktopTypographyVariables } from '../../src/shared/desktop-appearance'
import { browserAppearanceSchema, type BrowserAppearance } from '../../src/shared/browser'
import { DESKTOP_APPEARANCE_KEY, type Preferences } from './preferences'

type Theme = 'light' | 'dark'
type ThemePreference = Pick<Preferences, 'theme' | 'themeSource'>

export function observeDesktopAppearance(onChange: (appearance: BrowserAppearance | undefined) => void): () => void {
  let revision = 0
  const update = (raw: unknown) => {
    const parsed = browserAppearanceSchema.safeParse(raw)
    onChange(parsed.success ? parsed.data : undefined)
  }
  const listener: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area === 'local' && changes[DESKTOP_APPEARANCE_KEY]) {
      revision++
      update(changes[DESKTOP_APPEARANCE_KEY].newValue)
    }
  }
  chrome.storage.onChanged.addListener(listener)
  void chrome.storage.local.get([DESKTOP_APPEARANCE_KEY]).then(values => {
    if (revision === 0) update(values[DESKTOP_APPEARANCE_KEY])
  }).catch(() => undefined)
  return () => {
    revision++
    chrome.storage.onChanged.removeListener(listener)
  }
}

const applied = new WeakMap<HTMLElement, { appearance?: BrowserAppearance; theme: Theme; keys: string[] }>()

export function applyBrowserAppearance(
  target: HTMLElement,
  settings: ThemePreference,
  snapshot: BrowserAppearance | undefined,
  systemDark: boolean,
): Theme {
  const appearance = settings.themeSource === 'desktop' ? snapshot : undefined
  const theme = appearance?.theme ?? (settings.theme === 'auto' ? systemDark ? 'dark' : 'light' : settings.theme)
  const previous = applied.get(target)
  if (previous?.appearance === appearance && previous?.theme === theme) return theme
  target.dataset.theme = theme
  target.dataset.density = appearance?.density ?? 'compact'
  for (const key of previous?.keys ?? []) target.style.removeProperty(key)
  const variables = appearance ? {
    ...desktopPalette(appearance.palette),
    ...desktopTypographyVariables(appearance.typography, appearance.systemTextScale),
  } : {}
  for (const [key, value] of Object.entries(variables)) target.style.setProperty(key, value)
  applied.set(target, { appearance, theme, keys: Object.keys(variables) })
  return theme
}
