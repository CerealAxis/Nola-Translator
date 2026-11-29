import { useEffect } from 'react'
import { notifyError } from '@/components/primitives/notify'
import { useI18n, type I18nContextValue } from '@/i18n'
import { getBridge } from '@/store'
import { SUPPORT_ERROR_CATALOG, supportErrorCodeForCause } from '../../../shared/error-catalog'
import type { GameUnitySnapshot } from '../../../shared/game-unity'
import type { AppErrorShape } from '../../../shared/ipc-error'
import type { UiLanguage } from '../../../shared/languages'
import { installationLabels, unityText } from './demo/unity-copy'

const seenFailures = new Set<string>()

export function notifyUnityFailure(title: string, failure?: AppErrorShape) {
  const id = failure?.correlationId
  if (id) {
    if (seenFailures.has(id)) return
    if (seenFailures.size >= 32) seenFailures.delete(seenFailures.values().next().value!)
    seenFailures.add(id)
  }
  notifyError(title, failure ? { cause: failure } : undefined)
}

export function notifyUnitySnapshotFailure(value: GameUnitySnapshot, language: UiLanguage, t: I18nContextValue['t']) {
  const failure = value.failure ?? (value.error && { code: value.error, correlationId: value.error })
  if (!failure) return
  const installation = value.installation.status
  const code = value.failure?.supportCode ?? supportErrorCodeForCause(failure.code)
  const messageKey = SUPPORT_ERROR_CATALOG[code as keyof typeof SUPPORT_ERROR_CATALOG]?.messageKey ?? 'suite.actionFailed'
  const title = value.error === 'unityRestoreUnconfirmed' ? unityText(language, 'restoreUnconfirmed')
    : installation === 'absent' || installation === 'installed' ? t(messageKey)
      : unityText(language, installationLabels[installation])
  notifyUnityFailure(title, failure)
}

export function GameUnityNotice() {
  const { language, t } = useI18n()
  const api = getBridge()?.gameTranslation?.unity
  useEffect(() => api?.onChanged(value => notifyUnitySnapshotFailure(value, language, t)),
    [api, language, t])
  return null
}
