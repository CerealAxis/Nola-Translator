import type { UiLanguage } from './languages'
import { desktopText, type DesktopTranslationKey } from './i18n/desktop'

export function appNameForLanguage(language: UiLanguage): string {
  return desktopText(language, 'windows.appName')
}

/** Shared by native windows and renderer documents, including taskbar / Alt-Tab labels. */
export function windowTitleForUrl(raw: string, language: UiLanguage): string {
  let key: DesktopTranslationKey = 'windows.appName'
  try {
    const url = new URL(raw)
    const entry = url.pathname.split('/').at(-1)
    if (entry === 'performance-monitor.html') key = 'windows.performanceMonitor'
    else if (entry === 'screen.html') key = url.searchParams.get('role') === 'game-overlay' ? 'windows.gameCaptions' : 'windows.screenTranslation'
    else if (entry === 'onboarding-card.html') key = 'windows.onboarding'
    else if (url.searchParams.has('migration')) key = 'windows.dataMigration'
    else if (url.searchParams.has('overlayMenu')) key = 'windows.captionMenu'
    else if (url.searchParams.has('workspace')) key = 'windows.liveInterpretation'
    else if (url.searchParams.has('overlay') || url.searchParams.has('overlayToast')) key = 'windows.floatingCaptions'
  } catch { /* A document loading without a URL retains the product name. */ }
  return desktopText(language, key)
}

