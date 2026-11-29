import { useI18n } from '@/i18n'
import type { DesktopDictionary, DesktopTranslationKey } from '../../../../shared/i18n/desktop'

export type ToolLabel = keyof DesktopDictionary['gameTools']

export function useToolLabels() {
  const { language, t } = useI18n()
  const column = { 'zh-CN': 0, 'zh-TW': 1, 'zh-HK': 1, en: 2, ja: 3, ko: 4 }[language]
  const translate = (value: string) => value.startsWith('gameToolActions.')
    || value.startsWith('gameToolShortcuts.')
    || value.startsWith('gameProcessingRules.')
    ? t(value as DesktopTranslationKey)
    : value.split('|')[column]
  return {
    label: (key: ToolLabel) => t(`gameTools.${key}` as DesktopTranslationKey),
    translate,
  }
}
