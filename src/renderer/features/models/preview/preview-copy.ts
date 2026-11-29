import { desktopText, type DesktopDictionary } from '../../../../shared/i18n/desktop'
import type { UiLanguage } from '../../../../shared/languages'

type ModelWorkspaceKey = keyof DesktopDictionary['modelWorkspace']

export function modelWorkspaceText(language: UiLanguage, key: ModelWorkspaceKey) {
  return desktopText(language, `modelWorkspace.${key}`)
}
export function localSeriesName(language: UiLanguage, name: string) {
  return desktopText(language, 'modelWorkspace.localSeries', { name })
}
