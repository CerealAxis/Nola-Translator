import { translate, useI18n, type TranslationVars } from '@/i18n'
import type { DesktopDictionary } from '../../../../shared/i18n/desktop'
import { resolveUiLanguage } from '@/i18n'

export type AssistantLabelKey = keyof DesktopDictionary['workbench']

/** Pure formatting helpers also need labels outside a React component. */
export function assistantText(key: AssistantLabelKey, values?: TranslationVars): string {
  return translate(`workbench.${key}`, resolveUiLanguage('auto', typeof document === 'undefined' ? 'en' : document.documentElement.lang), values)
}

export function useAssistantText() {
  const { t } = useI18n()
  return (key: AssistantLabelKey, values?: TranslationVars) => t(`workbench.${key}`, values)
}
