import { desktopText } from '../../shared/i18n/desktop'
import type { DesktopDictionary } from '../../shared/i18n/desktop'
import type { UiLanguagePreference } from '../../shared/languages'

export type TtsTranslationKey = keyof DesktopDictionary['tts']

/** Compatibility helper for non-context TTS call sites. Copy lives in the desktop catalog. */
export function ttsText(language: UiLanguagePreference, key: TtsTranslationKey): string {
  return desktopText(language === 'auto' ? 'zh-CN' : language, `tts.${key}`)
}
