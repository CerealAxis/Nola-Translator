import { describe, expect, it } from 'vitest'
import { desktopDictionaries, desktopText } from '.'
import type { UiLanguage } from '../../languages'

const locales = ['zh-CN', 'zh-TW', 'zh-HK', 'en', 'ja', 'ko'] as const satisfies readonly UiLanguage[]

function flatten(value: unknown, prefix = ''): Record<string, string> {
  if (typeof value === 'string') return { [prefix]: value }
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(Object.entries(value).flatMap(([key, child]) =>
    Object.entries(flatten(child, prefix ? `${prefix}.${key}` : key))))
}

const placeholders = (value: string) => (value.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort()

describe('desktop translation catalog', () => {
  it('keeps every locale complete and nonempty', () => {
    const source = flatten(desktopDictionaries['zh-CN'])
    for (const locale of locales) {
      const dictionary = flatten(desktopDictionaries[locale])
      expect(Object.keys(dictionary).sort(), locale).toEqual(Object.keys(source).sort())
      expect(Object.entries(dictionary).filter(([, value]) => !value.trim()), locale).toEqual([])
    }
  })

  it('keeps interpolation placeholders aligned', () => {
    const source = flatten(desktopDictionaries['zh-CN'])
    for (const locale of locales) {
      const dictionary = flatten(desktopDictionaries[locale])
      for (const [key, value] of Object.entries(source)) {
        expect(placeholders(dictionary[key]), `${locale}: ${key}`).toEqual(placeholders(value))
      }
    }
  })

  it('interpolates values and preserves missing variables', () => {
    expect(desktopText('en', 'modelConfig.incompatibleBody', { name: 'Nola', source: 'en' }))
      .toContain('{target}')
    expect(desktopText('en', 'modelConfig.incompatibleBody', { name: 'Nola', source: 'en', target: 'ja' }))
      .not.toMatch(/\{\w+\}/)
  })

  it('returns the key when no locale defines it', () => {
    expect(desktopText('ja', 'not.a.real.key')).toBe('not.a.real.key')
  })
})
