import { useEffect, useRef } from 'react'
import { notifyError } from '@/components/primitives/notify'
import { stores, useStore } from '@/store'
import { useI18n, type TranslationKey } from '@/i18n'
import { SUPPORT_ERROR_CATALOG, supportErrorCodeForCause } from '../../../shared/error-catalog'
import { hasDesktopTranslation } from '../../../shared/i18n/desktop'
import type { MeetingModeSnapshot } from '../../../shared/meeting-mode'

function errorCopy(error: MeetingModeSnapshot['error']): TranslationKey | undefined {
  const key = error?.key
  if (key?.startsWith('meeting.') && hasDesktopTranslation(key)) return key
  if (key === 'session.speechLanguageUnavailable') return key
  if (key === 'session.slotBusy') return 'meeting.busy'
  if (error?.code === 'modelNotLoaded') return 'meeting.modelNotReady'
  const code = supportErrorCodeForCause(error?.code ?? key)
  return code !== 'ERR-999' ? SUPPORT_ERROR_CATALOG[code].messageKey : key ? 'meeting.pipelineFailed' : undefined
}

export function MeetingTaskNotice() {
  const failure = useStore(stores.session, state => state.meeting?.taskFailure)
  const game = useStore(stores.session, state => state.meeting?.surface === 'game')
  useMeetingErrorNotice(failure, game)
  return null
}

export function useMeetingErrorNotice(error: MeetingModeSnapshot['error'], game = false): void {
  const { t } = useI18n()
  const lastError = useRef('')
  useEffect(() => {
    const identity = JSON.stringify(error ?? null)
    const key = errorCopy(error)
    if (key && lastError.current !== identity) {
      const direction = error?.direction
      const interrupted = game ? 'notice.gameInterrupted' : 'meeting.pipelineFailed'
      const message = t(game && key === 'meeting.startFailed' ? 'notice.gameStartFailed'
        : game && key === 'meeting.stopFailed' ? 'notice.gameStopFailed'
        : key === 'meeting.pipelineFailed' ? interrupted : key)
      const detail = /\{\w+\}/.test(message) ? t(interrupted) : message
      const supportCode = supportErrorCodeForCause(error?.code ?? error?.key)
      notifyError(t(game ? 'notice.voice' : 'notice.meeting'), {
        description: direction ? [t(direction === 'uplink' ? 'meeting.uplink' : 'meeting.downlink'), detail].join(' · ') : detail,
        supportCode: supportCode === 'ERR-999' ? undefined : supportCode,
      })
    }
    lastError.current = identity
  }, [error, game, t])
}
