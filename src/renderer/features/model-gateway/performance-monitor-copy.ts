import { useI18n } from '@/i18n'
import type { DesktopDictionary, DesktopTranslationKey } from '../../../shared/i18n/desktop'

type MonitorTextKey = keyof DesktopDictionary['performanceMonitor'] | 'title'

export function useMonitorCopy() {
  const { t } = useI18n()
  return (key: MonitorTextKey) => key === 'title'
    ? t('windows.performanceMonitor')
    : t(`performanceMonitor.${key}` as DesktopTranslationKey)
}
