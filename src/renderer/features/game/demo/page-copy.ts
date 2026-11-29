import { desktopText, type DesktopDictionary } from '../../../../shared/i18n/desktop'
import type { UiLanguage } from '../../../../shared/languages'

type PageTextKey = keyof DesktopDictionary['gameDemoPage']

export function pageText(language: UiLanguage, key: PageTextKey) {
  return desktopText(language, `gameDemoPage.${key}`)
}
