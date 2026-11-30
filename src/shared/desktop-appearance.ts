import { z } from 'zod'
import { TYPOGRAPHY_SIZE, TYPOGRAPHY_STYLES, type AppearancePrefs, type TypographyPreferences } from './settings'

export const desktopTypographySchema = z.partialRecord(z.enum(TYPOGRAPHY_STYLES), z.object({
  font: z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]+$/),
  size: z.number().int().min(TYPOGRAPHY_SIZE.min).max(TYPOGRAPHY_SIZE.max).nullable(),
}).partial())

export function fontFamilyCss(font: string): string {
  return '"' + font.replace(/["\\]/g, '\\$&') + '"'
}

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
  const linear = channels.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

export function desktopPalette(appearance: AppearancePrefs): Record<string, string> {
  const { accentColor, backgroundColor, foregroundColor } = appearance
  const colors: Record<string, string> = {}
  if (accentColor) {
    const onAccent = relativeLuminance(accentColor) > 0.179 ? '#000000' : '#FFFFFF'
    Object.assign(colors, {
      '--primary': accentColor,
      '--ring': accentColor,
      '--primary-foreground': onAccent,
      '--accent': 'color-mix(in oklab, var(--primary) 18%, var(--background))',
      '--accent-foreground': 'color-mix(in oklab, var(--primary) 40%, var(--foreground))',
      '--sidebar-primary': accentColor,
      '--sidebar-primary-foreground': onAccent,
      '--sidebar-accent': 'var(--accent)',
      '--sidebar-accent-foreground': 'var(--accent-foreground)',
      '--sidebar-ring': accentColor,
      '--chart-1': accentColor,
    })
  }
  if (backgroundColor) {
    const surfaceTint = relativeLuminance(backgroundColor) > 0.42 ? '#FFFFFF' : '#A5ACBF'
    Object.assign(colors, {
      '--background': backgroundColor,
      '--card': `color-mix(in oklab, var(--background) 91%, ${surfaceTint})`,
      '--popover': `color-mix(in oklab, var(--background) 85%, ${surfaceTint})`,
      '--sidebar': 'color-mix(in oklab, var(--background) 94%, var(--foreground))',
      '--muted': 'color-mix(in oklab, var(--background) 96%, var(--foreground))',
      '--secondary': 'color-mix(in oklab, var(--background) 90%, var(--foreground))',
      '--border': 'color-mix(in oklab, var(--background) 86%, var(--foreground))',
      '--input': 'color-mix(in oklab, var(--background) 53%, var(--foreground))',
      '--sidebar-border': 'var(--border)',
    })
  }
  if (foregroundColor) {
    Object.assign(colors, {
      '--text-primary': foregroundColor,
      '--text-secondary': 'color-mix(in oklab, var(--text-primary) 72%, var(--background))',
      '--text-disabled': 'color-mix(in oklab, var(--text-primary) 34%, var(--background))',
      '--secondary-foreground': 'var(--text-primary)',
    })
  }
  return colors
}

export function desktopTypographyVariables(typography: TypographyPreferences, systemTextScale: number): Record<string, string> {
  const variables: Record<string, string> = { '--nola-text-scale': String(systemTextScale / 100) }
  for (const style of TYPOGRAPHY_STYLES) {
    const { font, size } = typography[style] ?? {}
    if (font && font !== 'system') {
      const fallback = style === 'code' ? 'var(--font-code-system)' : 'var(--font-system)'
      variables['--nola-' + style + '-font-family'] = fontFamilyCss(font) + ', ' + fallback
    }
    if (size != null) variables['--nola-' + style + '-font-size'] = String(size / 16)
  }
  return variables
}

export function desktopAppearanceVariables(appearance: AppearancePrefs, systemTextScale: number): Record<string, string> {
  return { ...desktopPalette(appearance), ...desktopTypographyVariables(appearance.typography, systemTextScale) }
}

export function desktopAppearanceData(appearance: AppearancePrefs) {
  return {
    density: appearance.density,
    pageTransition: appearance.pageTransition,
    glass: appearance.glass,
    bottomBar: appearance.bottomBar,
  }
}

export type DesktopAppearanceBoot = {
  theme: 'system' | 'light' | 'dark'
  systemTextScale: number
  variables: Record<string, string>
  data: ReturnType<typeof desktopAppearanceData>
}
