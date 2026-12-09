import { z } from 'zod'
import { desktopThemeDocumentSchema } from '../../../../shared/desktop-appearance'
import {
  desktopThemeBaseId, desktopThemePalette, type AppearancePrefs, type DesktopColorMode,
  type DesktopThemeDocument, type PalettePreferences,
} from '../../../../shared/settings'

const NOLA_THEME_PREFIX = 'nola-theme-v1:'
const MAX_THEME_TEXT = 128 * 1024

const registryThemeSchema = z.object({
  title: z.string().optional(),
  name: z.string().optional(),
  cssVars: z.object({
    light: z.record(z.string(), z.string()).optional(),
    dark: z.record(z.string(), z.string()).optional(),
  }),
})

export function colorToHex(canvas: CanvasRenderingContext2D, color: string): string {
  canvas.clearRect(0, 0, 1, 1)
  canvas.fillStyle = color
  canvas.fillRect(0, 0, 1, 1)
  const rgb = canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)
  return '#' + Array.from(rgb, channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase()
}

function registryPalette(
  vars: Record<string, string> = {}, mode: DesktopColorMode, canvas: CanvasRenderingContext2D,
): PalettePreferences {
  const slots = {
    white: mode === 'dark' ? 'foreground' : 'card',
    blue: 'primary',
    gray: 'muted-foreground',
    red: 'destructive',
    'chart-1': 'chart-1',
    'chart-2': 'chart-2',
    'chart-3': 'chart-3',
    'chart-4': 'chart-4',
    'chart-5': 'chart-5',
    surface: 'background',
    ink: 'foreground',
    card: 'card',
  }
  return Object.fromEntries(Object.entries(slots).flatMap(([slot, token]) => {
    const raw = vars[token]?.trim()
    if (!raw) return []
    const color = /^[-\d.]+\s+[-\d.]+%\s+[-\d.]+%$/.test(raw) ? 'hsl(' + raw + ')' : raw
    // Only literal, opaque colors can be stored in the desktop palette.
    if (!/^(?:#[\da-f]{3}(?:[\da-f]{3})?|(?:oklch|oklab|hsl|rgb)a?\([\d.%,\s+-]+\))$/i.test(color) ||
        !CSS.supports('color', color)) return []
    const hex = colorToHex(canvas, color)
    return canvas.getImageData(0, 0, 1, 1).data[3] === 255 ? [[slot, hex]] : []
  }))
}

function readCssTheme(text: string) {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const light: Record<string, string> = {}
  const dark: Record<string, string> = {}
  for (const [, selector, rule] of css.matchAll(/(:root|\.dark)\s*\{([^{}]*)\}/g)) {
    const vars = selector === '.dark' ? dark : light
    for (const [, key, value] of rule.matchAll(/--([\w-]+)\s*:\s*([^;]+)(?:;|$)/g)) vars[key!] = value!
  }
  return { light, dark }
}

export function importDesktopTheme(input: string, fallbackLabel: string): DesktopThemeDocument {
  if (input.length > MAX_THEME_TEXT) throw new Error('Theme text is too large')
  const text = input.trim()
  if (text.startsWith(NOLA_THEME_PREFIX)) {
    return desktopThemeDocumentSchema.parse(JSON.parse(text.slice(NOLA_THEME_PREFIX.length)))
  }

  const registry = text.startsWith('{') ? registryThemeSchema.parse(JSON.parse(text)) : undefined
  const vars = registry?.cssVars ?? readCssTheme(text)
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!canvas) throw new Error('Cannot read theme colors')
  const light = registryPalette(vars.light, 'light', canvas)
  const dark = registryPalette(vars.dark, 'dark', canvas)
  if (!Object.keys(light).length && !Object.keys(dark).length) throw new Error('No supported theme colors')
  return desktopThemeDocumentSchema.parse({
    label: registry?.title || registry?.name || fallbackLabel, light, dark, typography: {},
  })
}

export function exportDesktopTheme(appearance: AppearancePrefs, label: string): string {
  const base = desktopThemeBaseId(appearance)
  const { palette, typography, importedThemes } = appearance
  const theme: DesktopThemeDocument = {
    label,
    light: desktopThemePalette(base, 'light', palette, importedThemes),
    dark: desktopThemePalette(base, 'dark', palette, importedThemes),
    typography,
  }
  return NOLA_THEME_PREFIX + JSON.stringify(theme)
}
