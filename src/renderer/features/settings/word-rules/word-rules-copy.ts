import { useI18n } from '@/i18n'
import type { DesktopDictionary, DesktopTranslationKey } from '../../../../shared/i18n/desktop'

type WordRuleTextKey = keyof DesktopDictionary['wordRules']

export function useWordRuleText() {
  const { t } = useI18n()
  return (key: WordRuleTextKey) => t(`wordRules.${key}` as DesktopTranslationKey)
}
