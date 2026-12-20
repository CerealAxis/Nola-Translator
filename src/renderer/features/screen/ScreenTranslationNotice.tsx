import { useEffect, useRef } from 'react'
import { notifyError, notifyGatewayIssue, notifySuccess } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { getBridge, stores } from '@/store'
import { SUPPORT_ERROR_CATALOG, supportErrorCodeForCause } from '../../../shared/error-catalog'
import { screenRegionSetSchema, type ScreenSnapshot } from '../../../shared/screen-translation'
import { pageText } from '../game/demo/page-copy'
import { GAME_OCR_AREA_KEY } from '../game/game-ocr-area'
import { needsPreloadedModel } from '../../../shared/model-gateway'

export function ScreenTranslationNotice() {
  const { t, language } = useI18n()
  const api = getBridge()?.screenTranslation
  const lastIssue = useRef<{ error?: string; shortcut?: string; region?: string; stop?: string }>({})

  useEffect(() => {
    if (!api) return
    let active = true
    let changed = false
    const accept = (value: ScreenSnapshot, notify: boolean) => {
      if (value.regionConfirmationId && value.regionConfirmationId !== lastIssue.current.region) {
        lastIssue.current.region = value.regionConfirmationId
        if (notify) {
          try {
            if (value.config.captureMode === 'regions') {
              localStorage.setItem(GAME_OCR_AREA_KEY, JSON.stringify(screenRegionSetSchema.parse(value.config)))
            }
            notifySuccess(pageText(language, 'regionsSelected'))
          } catch (error) { notifyError(t('notice.save'), { cause: error }) }
        }
      }
      if (value.toolbarStopConfirmationId && value.toolbarStopConfirmationId !== lastIssue.current.stop) {
        lastIssue.current.stop = value.toolbarStopConfirmationId
        if (notify) notifySuccess(pageText(language, 'translationStopped'))
      }
      const shortcutId = value.shortcutError ? value.shortcutErrorId ?? 'shortcutConflict' : undefined
      if (shortcutId !== lastIssue.current.shortcut) {
        lastIssue.current.shortcut = shortcutId
        if (notify && shortcutId) notifyError(t('screen.errors.shortcutConflict'), { supportCode: supportErrorCodeForCause('shortcutConflict') })
      }
      const reason = value.error
      if (!reason) return
      const id = value.failure?.correlationId ?? value.errorId ?? `${value.sessionId}:${value.epoch}:${reason}`
      if (id === lastIssue.current.error) return
      lastIssue.current.error = id
      if (!notify) return

      const failure = value.failure
      const code = (failure?.supportCode && failure.supportCode !== 'ERR-999'
        ? failure.supportCode : supportErrorCodeForCause(reason)) as keyof typeof SUPPORT_ERROR_CATALOG
      if (reason === 'gatewayNotReady' || reason === 'ocrNotReady' || reason === 'translationModelMissing' || reason === 'translationModelNotReady') {
        const missing = reason === 'gatewayNotReady' ? undefined : reason === 'ocrNotReady' ? 'ocr' : 'mt'
        const config = stores.settings.getState().settings?.modelGateway
        const requiresGateway = reason === 'gatewayNotReady' || !!config && needsPreloadedModel(config, failure?.modelBinding ?? '')
        notifyGatewayIssue(t, { missing, requiresGateway,
          state: failure?.gatewayState ?? (missing ? 'running' : undefined),
          serviceFailure: failure?.serviceFailed ? code : undefined, supportCode: code })
        return
      }
      const message = reason === 'startFailed' ? t('notice.start') : t(`screen.errors.${reason}`)
      const catalogMessage = SUPPORT_ERROR_CATALOG[code]?.messageKey
      const detail = catalogMessage && code !== supportErrorCodeForCause(reason) ? t(catalogMessage) : undefined
      notifyError(message, { description: detail && !/\{\w+\}/.test(detail) ? detail : undefined, supportCode: code })
    }
    const unsubscribe = api.onChanged(value => { changed = true; if (active) accept(value, true) })
    void api.snapshot().then(value => { if (active && !changed) accept(value, false) }).catch(() => {})
    return () => { active = false; unsubscribe() }
  }, [api, language, t])

  return null
}
