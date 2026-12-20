import { useEffect, useRef } from 'react'
import { dismissNotice, notifyError, notifyLoading, notifyRetryableFailure, notifySuccess, sessionConflictMessage } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { actions, stores } from '@/store'
import { isSessionConflictFailure } from './settingsErrorChannel'
import { pathOf, useRoute } from '@/routes'

/** Keep runtime operation feedback visible even when the user navigates away from settings. */
export function RuntimeOperationNotice() {
  const { t } = useI18n()
  const { navigate } = useRoute()
  const operationNotice = useRef<string | null>(null)
  useEffect(() => {
    let previous = stores.settings.getState()
    return stores.settings.subscribe(() => {
      const current = stores.settings.getState()
      if (current === previous) return
      const wasBusy = previous.runtimeBusy
      const previousError = previous.runtimeError
      const runtimeAction = current.runtimeAction ?? previous.runtimeAction
      previous = current
      if (wasBusy === current.runtimeBusy && previousError === current.runtimeError) return
      const action = runtimeAction?.type === 'uninstall' ? t('runtime.uninstall')
        : runtimeAction?.reinstall ? t('runtime.reinstall') : t('runtime.install')
      if (!wasBusy && current.runtimeBusy && runtimeAction) {
        if (operationNotice.current) dismissNotice(operationNotice.current)
        operationNotice.current = notifyLoading(t('runtime.operationStarted', { action }), {
          action: runtimeAction.type === 'install'
            ? { label: t('runtime.viewProgress'), onPress: () => navigate(pathOf('downloads')) }
            : undefined,
        })
        return
      }
      const cause = current.runtimeError
      if (wasBusy && !current.runtimeBusy && runtimeAction) {
        if (operationNotice.current) dismissNotice(operationNotice.current)
        operationNotice.current = null
        if (!cause) {
          notifySuccess(t('runtime.operationComplete', { action }))
          return
        }
        const retry = () => {
          if (runtimeAction.type === 'install') {
            void actions.settings.installRuntimeComponent(runtimeAction.kind, runtimeAction.id, runtimeAction.reinstall)
          } else void actions.settings.uninstallRuntimeComponent(runtimeAction.kind)
        }
        operationNotice.current = notifyRetryableFailure(t('runtime.operationFailed', { action }), {
          cause,
          description: isSessionConflictFailure(cause) ? sessionConflictMessage(t, cause) : undefined,
          action: { label: t('runtime.retryOperation'), onPress: retry },
        })
        return
      }
      if (current.runtimeChecking && !current.runtimeBusy && cause) {
        const pythonFailed = current.runtimes?.python?.reason === cause.message
        notifyError(t('runtime.operationFailed', { action: t('runtime.recheck') }), {
          cause,
          description: isSessionConflictFailure(cause) ? sessionConflictMessage(t, cause)
            : pythonFailed ? [t('runtime.builtInPython'), t('compute.notReady')].join(' · ') : undefined,
        })
      }
    })
  }, [navigate, t])
  return null
}
