import { useI18n } from '@/i18n'
import type { DesktopDictionary, DesktopTranslationKey } from '../../../../shared/i18n/desktop'

type GameLabel = keyof DesktopDictionary['gameLibrary']

export function useGameLabels() {
  const { t } = useI18n()
  return (key: GameLabel) => t(`gameLibrary.${key}` as DesktopTranslationKey)
}
