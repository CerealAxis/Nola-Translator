import { desktopTypographyVariables } from '../../src/shared/desktop-appearance'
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

function contrastInk(hex: string): string {
  const rgb = [1, 3, 5].map(start => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 0.179 ? '#000000' : '#ffffff'
}

function desktopVariables(appearance: BrowserAppearance): Record<string, string> {
  const { accentColor, backgroundColor, foregroundColor, typography, systemTextScale } = appearance
  const variables = desktopTypographyVariables(typography, systemTextScale)
  if (accentColor) Object.assign(variables, {
    '--primary': accentColor,
    '--primary-foreground': contrastInk(accentColor),
    '--ring': accentColor,
    '--sidebar-primary': 'var(--primary)',
    '--sidebar-primary-foreground': 'var(--primary-foreground)',
    '--sidebar-ring': 'var(--ring)',
    '--accent': 'color-mix(in srgb, var(--primary) 16%, var(--background))',
    '--accent-foreground': 'var(--foreground)',
    '--sidebar-accent': 'var(--accent)',
    '--sidebar-accent-foreground': 'var(--accent-foreground)',
  })
  if (backgroundColor) Object.assign(variables, {
    '--background': backgroundColor,
    '--card': 'color-mix(in srgb, var(--background) 95%, var(--foreground))',
    '--popover': 'color-mix(in srgb, var(--background) 92%, var(--foreground))',
    '--muted': 'color-mix(in srgb, var(--background) 94%, var(--foreground))',
    '--secondary': 'color-mix(in srgb, var(--background) 90%, var(--foreground))',
    '--sidebar': 'var(--muted)',
    '--border': 'color-mix(in srgb, var(--background) 80%, var(--foreground))',
    '--sidebar-border': 'var(--border)',
  })
  if (foregroundColor) Object.assign(variables, {
    '--text-primary': foregroundColor,
    '--text-secondary': 'color-mix(in srgb, var(--foreground) 73%, var(--background))',
    '--secondary-foreground': 'var(--foreground)',
  })
  return variables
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
  const variables = appearance ? desktopVariables(appearance) : {}
  for (const [key, value] of Object.entries(variables)) target.style.setProperty(key, value)
  applied.set(target, { appearance, theme, keys: Object.keys(variables) })
  return theme
}
