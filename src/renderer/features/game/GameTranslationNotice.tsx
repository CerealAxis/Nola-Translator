import { useEffect, useRef } from 'react'
import { notifyError } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { SUPPORT_ERROR_CATALOG, supportErrorCodeForCause } from '../../../shared/error-catalog'
import type { GameSnapshot } from '../../../shared/game-translation'

export function GameTranslationNotice() {
  const { t } = useI18n()
  const api = getBridge()?.gameTranslation
  const lastError = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (!api?.onChanged || !api?.snapshot) return
    let active = true
    let changed = false
    const accept = (snapshot: GameSnapshot, notify: boolean) => {
      if (!active || snapshot.source === 'ocr' || snapshot.screen || !snapshot.error) return
      const failure = snapshot.failure
      const id = failure?.correlationId ?? `${snapshot.sessionId}:${snapshot.error}`
      if (lastError.current === id) return
      lastError.current = id
      if (!notify) return
      const code = failure?.supportCode ?? supportErrorCodeForCause(snapshot.error)
      const message = SUPPORT_ERROR_CATALOG[code as keyof typeof SUPPORT_ERROR_CATALOG]?.messageKey ?? 'suite.actionFailed'
      notifyError(t(message), { supportCode: code })
    }
    const unsubscribe = api.onChanged(snapshot => { changed = true; accept(snapshot, true) })
    void api.snapshot().then(snapshot => { if (!changed) accept(snapshot, false) }).catch(() => {})
    return () => { active = false; unsubscribe() }
  }, [api, t])

  return null
}
