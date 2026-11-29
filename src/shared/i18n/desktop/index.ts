import type { UiLanguage } from '../../languages'
import { en } from './locales/en'
import { ja } from './locales/ja'
import { ko } from './locales/ko'
import { zhCN } from './locales/zh-CN'
import { zhHK } from './locales/zh-HK'
import { zhTW } from './locales/zh-TW'
import type { DesktopDictionary, DesktopTranslationKey, DesktopTranslationVars } from './types'

export type { DesktopDictionary, DesktopTranslationKey, DesktopTranslationVars } from './types'

export const desktopDictionaries: Record<UiLanguage, DesktopDictionary> = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'zh-HK': zhHK,
  en,
  ja,
  ko,
}

function lookup(dictionary: DesktopDictionary, path: string): string | undefined {
  let node: unknown = dictionary
  for (const segment of path.split('.')) {
    if (!node || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[segment]
  }
  return typeof node === 'string' ? node : undefined
}

function interpolate(template: string, variables: DesktopTranslationVars): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = variables[name]
    return value === undefined ? match : String(value)
  })
}

export function hasDesktopTranslation(key: string): key is DesktopTranslationKey {
  return lookup(desktopDictionaries.en, key) !== undefined
}

export function desktopText(language: UiLanguage, key: string, variables: DesktopTranslationVars = {}): string {
  const template = lookup(desktopDictionaries[language], key)
  if (template !== undefined) return interpolate(template, variables)

  const fallback = language === 'en' ? undefined : lookup(desktopDictionaries.en, key)
  console.warn(`[i18n] missing key "${key}" for locale "${language}"`)
  return interpolate(fallback ?? key, variables)
}
