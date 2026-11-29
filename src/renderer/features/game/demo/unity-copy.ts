import { desktopText, type DesktopDictionary } from '../../../../shared/i18n/desktop'
import type { UnityInstallation } from '../../../../shared/game-unity'
import type { UiLanguage } from '../../../../shared/languages'

type UnityTextKey = keyof DesktopDictionary['gameUnity']

export function unityText(language: UiLanguage, key: UnityTextKey) {
  return desktopText(language, `gameUnity.${key}`)
}

export const installationLabels: Record<UnityInstallation['status'], UnityTextKey> = {
  absent: 'needsComponents',
  installed: 'prepared',
  partial: 'installationPartial',
  conflict: 'installationConflict',
  unsupported: 'installationUnsupported',
  bundleUnavailable: 'bundleUnavailable',
}

