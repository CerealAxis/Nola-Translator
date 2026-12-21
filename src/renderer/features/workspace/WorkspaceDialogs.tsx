/** Session dialogs owned by the workspace page. */

import { useEffect } from 'react'

import { AlertDialog } from '@base-ui/react/alert-dialog'
import { AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { AlertDialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog'

import { actions } from '@/store'
import type { SessionState } from '@/store'
import type { DiagnosticCopyContext } from '@/bridge'
import { useI18n } from '@/i18n'
import { pathOf, settingsPath, useRoute } from '@/routes'
import { dismissNotice, notifyError } from '@/components/primitives/notify'
import { supportErrorCodeForCause, supportErrorCodeForMessage } from '../../../shared/error-catalog'

import { errorCopyOf } from './error-copy'

export interface StopSessionDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  /** Ends the running session; the page owns the session call. */
  onEnd: () => void
}

export function StopSessionDialog({ isOpen, onOpenChange, onEnd }: StopSessionDialogProps) {
  const { t } = useI18n()
  return (
    <AlertDialog.Root open={isOpen} onOpenChange={open => { if (!open) onOpenChange(false) }}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-overlay bg-nola-ui-backdrop" />
        <AlertDialogContent>
          <DialogHeader>
            <AlertDialogTitle data-slot="dialog-title">{t('workspace.endConfirmTitle')}</AlertDialogTitle>
            <AlertDialog.Description data-slot="dialog-description">{t('workspace.endConfirmBody')}</AlertDialog.Description>
          </DialogHeader>
          <DialogFooter>
            <AlertDialog.Close render={<Button variant="secondary" size="sm" className="rounded-xl" />}>{t('workspace.keepGoing')}</AlertDialog.Close>
            <Button variant="danger" size="sm" className="rounded-xl" onClick={() => { onEnd(); onOpenChange(false) }}>{t('workspace.end')}</Button>
          </DialogFooter>
        </AlertDialogContent>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

interface SessionErrorNoticeProps {
  state: SessionState
  attempt?: number
  onCopyDiagnostics: (context: DiagnosticCopyContext) => void
  onReset: () => void
  onRetry: () => void
  onStop: () => void
  onViewRecord?: () => void
}

/**
 * Raw error details stay out of the UI because provider errors can contain private request data.
 */
export function SessionErrorNotice({ state, attempt, onCopyDiagnostics, onReset, onRetry, onStop, onViewRecord }: SessionErrorNoticeProps) {
  const { t } = useI18n()
  const { navigate } = useRoute()
  const alive = state.sessionId !== null
  const { status, errorCode, errorRequestId } = state

  useEffect(() => {
    if (status !== 'error') return
    const { message, detail, action, target } = errorCopyOf(errorCode, alive ? 'stop' : 'start')
    const supportCode = errorCode ? supportErrorCodeForCause(errorCode) : supportErrorCodeForMessage(message) ?? 'ERR-999'
    let active = true
    const id = notifyError(t(message), {
      description: detail ? t(detail) : undefined,
      supportCode,
      onRemove: () => { if (active) onReset() },
      secondaryAction: {
        label: t('errors.copyDiagnosticsAction'),
        onPress: () => onCopyDiagnostics({ supportCode, correlationId: errorRequestId ?? undefined }),
      },
      action: target.kind === 'record' && !onViewRecord ? undefined : {
        label: t(action),
        onPress: () => {
          active = false
          dismissNotice(id)
          if (target.kind === 'stop') { onStop(); return }
          if (target.kind === 'record') { onViewRecord?.(); return }
          onReset()
          if (target.kind === 'reset' && action === 'errors.startFailedAction') onRetry()
          if (target.kind === 'settings') navigate(settingsPath(target.tab))
          if (target.kind === 'models') navigate(pathOf('models'))
          if (target.kind === 'gateway') navigate(pathOf('model-gateway'))
          if (target.kind === 'runtime') {
            void actions.settings.openRuntimeSettings(target.component)
              .catch(cause => notifyError(t('errors.runtimeSettingsFailed'), { cause }))
          }
        },
      },
    })
    return () => { active = false; dismissNotice(id) }
  }, [status, errorCode, errorRequestId, attempt, alive, t, navigate, onCopyDiagnostics, onReset, onRetry, onStop, onViewRecord])
  return null
}
