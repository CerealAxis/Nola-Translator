import { z } from 'zod'
import {
  desktopThemeBaseId, desktopThemePalette, PALETTE_COLORS, TYPOGRAPHY_SIZE, TYPOGRAPHY_STYLES,
  type AppearancePrefs, type DesktopColorMode, type PalettePreferences, type TypographyPreferences,
} from './settings'

export const desktopPaletteSchema = z.partialRecord(z.enum(PALETTE_COLORS), z.string().regex(/^#[0-9a-f]{6}$/i).nullable())

export const desktopTypographySchema = z.partialRecord(z.enum(TYPOGRAPHY_STYLES), z.object({
  font: z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]+$/),
  size: z.number().int().min(TYPOGRAPHY_SIZE.min).max(TYPOGRAPHY_SIZE.max).nullable(),
}).partial())

export function fontFamilyCss(font: string): string {
  return '"' + font.replace(/["\\]/g, '\\$&') + '"'
}

export function desktopPalette(palette: PalettePreferences): Record<string, string> {
  const variables: Record<string, string> = {}
  for (const color of PALETTE_COLORS) {
    const hex = palette[color]
    if (!hex) continue
    const [red, green, blue] = [1, 3, 5].map(offset => {
      const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    }) as [number, number, number]

    // Convert linear sRGB to OKLab, then supply the channels used by the theme formulas.
    const lmsL = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
    const lmsM = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
    const lmsS = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
    const lightness = 0.2104542553 * lmsL + 0.7936177850 * lmsM - 0.0040720468 * lmsS
    const a = 1.9779984951 * lmsL - 2.4285922050 * lmsM + 0.4505937099 * lmsS
    const b = 0.0259040371 * lmsL + 0.7827717662 * lmsM - 0.8086757660 * lmsS
    const chroma = Math.hypot(a, b)
    const hue = chroma < 1e-6 ? 0 : (Math.atan2(b, a) * 180 / Math.PI + 360) % 360
    const prefix = '--palette-' + color
    variables[prefix + '-l'] = String(lightness)
    if (color === 'chart-3' || color === 'chart-4' || color === 'chart-5') {
      variables[prefix + '-ch'] = chroma + ' ' + hue
    } else {
      variables[prefix + '-c'] = String(chroma)
      variables[prefix + '-h'] = String(hue)
    }
    if (color === 'blue') {
      const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
      variables['--primary-foreground'] = luminance > 0.179 ? '#000000' : '#FFFFFF'
    }
  }
  return variables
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

export function desktopAppearanceVariables(appearance: AppearancePrefs, systemTextScale: number, mode: DesktopColorMode): Record<string, string> {
  const palette = desktopThemePalette(desktopThemeBaseId(appearance), mode, appearance.palette)
  return { ...desktopPalette(palette), ...desktopTypographyVariables(appearance.typography, systemTextScale) }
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
