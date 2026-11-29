import { desktopText, type DesktopDictionary } from '../../../../shared/i18n/desktop'
import type { UiLanguage } from '../../../../shared/languages'

type SceneTextKey = keyof DesktopDictionary['gameScene']

export function sceneText(language: UiLanguage) {
  return (key: SceneTextKey) => desktopText(language, `gameScene.${key}`)
}
