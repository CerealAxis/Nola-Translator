import { useEffect } from 'react'
import { dismissNotice, notifyError } from '@/components/primitives/notify'
import { useI18n, type I18nContextValue } from '@/i18n'
import { openLogs } from '@/store'

export function notifyStartupFailure(t: I18nContextValue['t'], timedOut: boolean) {
  return notifyError(t('startup.failedTitle'), {
    description: t(timedOut ? 'startup.timedOut' : 'startup.engineFailed'),
    action: { label: t('errors.pageCrashedAction'), onPress: () => window.location.reload() },
    secondaryAction: { label: t('startup.logs'), onPress: () => { void openLogs().catch(() => undefined) } },
  })
}

export function StartupFailureNotice({ timedOut }: { timedOut: boolean }) {
  const { t } = useI18n()
  useEffect(() => {
    const id = notifyStartupFailure(t, timedOut)
    return () => dismissNotice(id)
  }, [t, timedOut])
  return null
}
