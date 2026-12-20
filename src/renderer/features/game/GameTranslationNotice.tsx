import { useEffect, useRef } from 'react'
import { dismissNotice, notifyError, notifyLoading, notifyUpdate } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { SUPPORT_ERROR_CATALOG, supportErrorCodeForCause } from '../../../shared/error-catalog'
import type { GameSnapshot } from '../../../shared/game-translation'

export function gameComponentIssue(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (message === 'gameComponentDownloadFailed') return 'notice.gameComponentDownloadFailed'
  if (message === 'gameComponentInvalid') return 'notice.gameComponentInvalid'
}

export function GameTranslationNotice({ onboarding }: { onboarding: boolean }) {
  const { t } = useI18n()
  const api = getBridge()?.gameTranslation
  const lastError = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (!api?.onComponentProgress || onboarding) return
    let id: string | undefined
    const unsubscribe = api.onComponentProgress(percent => {
      if (percent === null) {
        if (id) dismissNotice(id)
        id = undefined
        return
      }
      const message = t('onboarding.gameComponent')
      const description = `${t('status.downloading')} ${percent}%`
      if (id) notifyUpdate(id, message, { variant: 'loading', description })
      else id = notifyLoading(message, { description })
    })
    return () => {
      unsubscribe()
      if (id) dismissNotice(id)
    }
  }, [api, onboarding, t])

  useEffect(() => {
    if (!api?.onChanged || !api?.snapshot) return
    let active = true
    let changed = false
    const accept = (snapshot: GameSnapshot, notify: boolean) => {
      if (!active) return
      if (snapshot.source === 'ocr' || snapshot.screen || !snapshot.error) {
        lastError.current = undefined
        return
      }
      const failure = snapshot.failure
      const id = `${snapshot.sessionId}:${snapshot.error}`
      if (lastError.current === id) return
      lastError.current = id
      if (!notify) return
      const code = failure?.supportCode && failure.supportCode !== 'ERR-999'
        ? failure.supportCode : supportErrorCodeForCause(snapshot.error)
      const message = SUPPORT_ERROR_CATALOG[code as keyof typeof SUPPORT_ERROR_CATALOG]?.messageKey ?? 'suite.actionFailed'
      notifyError(t(message), { supportCode: code })
    }
    const unsubscribe = api.onChanged(snapshot => { changed = true; accept(snapshot, true) })
    void api.snapshot().then(snapshot => { if (!changed) accept(snapshot, false) }).catch(() => {})
    return () => { active = false; unsubscribe() }
  }, [api, t])

  return null
}
