import { useEffect, useRef } from 'react'
import { dismissNotice, notifyError, notifyLoading, notifySuccess, sessionConflictMessage } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { stores } from '@/store'
import { isRuntimeFailureClaimed, isSessionConflictFailure } from './settingsErrorChannel'
import { settingsPath, useRoute } from '@/routes'

/** Keep runtime operation feedback visible even when the user navigates away from settings. */
export function RuntimeOperationNotice() {
  const { t } = useI18n()
  const { navigate } = useRoute()
  const progressNotice = useRef<string | null>(null)
  useEffect(() => {
    let previous = stores.settings.getState()
    return stores.settings.subscribe(() => {
      const current = stores.settings.getState()
      if (current === previous) return
      const wasBusy = previous.runtimeBusy
      const previousError = previous.runtimeError
      previous = current
      const runtimeAction = current.runtimeAction
      const action = runtimeAction?.type === 'uninstall' ? t('runtime.uninstall') : t('runtime.install')
      // The session mutex refuses a runtime change while a session is running. That refusal
      // carries a code rather than a sentence, so the notice names what the user has to close
      // instead of reading the code back.
      const conflict = current.runtimeError !== null && isSessionConflictFailure(current.runtimeError)
      const pipTimeout = current.runtimeError?.startsWith('PYTORCH_DEPENDENCY_TIMEOUT:') ?? false
      const pipDetails = pipTimeout ? current.runtimeError!.slice('PYTORCH_DEPENDENCY_TIMEOUT:'.length).trim() : undefined
      if (!wasBusy && current.runtimeBusy && runtimeAction) {
        progressNotice.current = notifyLoading(t('runtime.operationStarted', { action }), {
          action: { label: t('runtime.viewProgress'), onPress: () => {
            const state = stores.settings.getState()
            if (!state.runtimeBusy || state.runtimeAction !== runtimeAction) return
            stores.settings.setState({ runtimeProgressRequested: true })
            const target = settingsPath('engine')
            if (window.location.hash.split('?')[0] !== target) navigate(target)
          } },
        })
        return
      }
      if (wasBusy && !current.runtimeBusy) {
        if (progressNotice.current) dismissNotice(progressNotice.current)
        progressNotice.current = null
        if (conflict) notifyError(sessionConflictMessage(t, current.runtimeError))
        else if (current.runtimeError) notifyError(
          pipTimeout ? t('runtime.pipDependencyTimeout') : t('runtime.operationFailed', { action }),
          { cause: pipDetails ?? current.runtimeError },
        )
        else notifySuccess(t('runtime.operationComplete', { action }))
        return
      }
      if (!current.runtimeBusy && current.runtimeError && current.runtimeError !== previousError) {
        // A page that reported this failure in its own words claimed it before the call
        // that caused it, so the message here would be a second one for the same failure.
        if (isRuntimeFailureClaimed()) return
        if (conflict) notifyError(sessionConflictMessage(t, current.runtimeError))
        else notifyError(
          pipTimeout ? t('runtime.pipDependencyTimeout') : t('runtime.operationFailed', { action: t('runtime.recheck') }),
          { cause: pipDetails ?? current.runtimeError },
        )
      }
    })
  }, [navigate, t])
  return null
}
