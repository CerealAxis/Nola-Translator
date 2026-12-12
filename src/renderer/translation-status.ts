/**
 * A translation failure MUST be rendered, never swallowed.
 *
 * Both the overlay and the workspace transcript call this: an error that shows
 * as blank space is indistinguishable from "still translating", and the user
 * can do nothing about it either way.
 *
 * The dictionary lives at `shellUi.error.*` in the desktop locale catalog; this is the
 * error-code-to-key map. A code the map does not know falls back to the
 * generic unknown reason rather than rendering as a blank.
 */

import type { CaptionSegment, Translation } from '@/bridge'
import type { TranslationKey } from '@/i18n'

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string

/**
 * Engine error code → dictionary key.
 *
 * The engine names every translation failure it produces, so a code that is missing here would
 * reach the user as a bare identifier.
 */
const ERROR_KEYS: Record<string, TranslationKey> = {
  URLError: 'shellUi.error.URLError',
  HTTPError: 'shellUi.error.HTTPError',
  TimeoutError: 'shellUi.error.TimeoutError',
  translationTimeout: 'shellUi.error.translationTimeout',
  translationRateLimited: 'shellUi.error.translationRateLimited',
  resourceUnavailable: 'shellUi.error.resourceUnavailable',
  llamaServerUnavailable: 'shellUi.error.llamaServerUnavailable',
  LlamaServerError: 'shellUi.error.llamaServerUnavailable',
  unsupportedLanguagePair: 'shellUi.error.unsupportedLanguagePair',
  translationUnavailable: 'shellUi.error.translationUnavailable',
  RuntimeError: 'shellUi.error.RuntimeError',
  ValueError: 'shellUi.error.ValueError',
  ConnectionError: 'shellUi.error.ConnectionError',
  glossaryUnsupported: 'suite.unsupportedMtTerms',
  glossaryBudgetExceeded: 'suite.glossaryBudget',
  translationFailed: 'errors.translateFailed',
  translationProviderUnavailable: 'errors.translationProviderUnavailable',
  translationNetworkUnavailable: 'errors.translationNetworkUnavailable',
  translationInvalidResponse: 'errors.translationInvalidResponse',
  translationUnsupportedLanguagePair: 'errors.translationUnsupportedLanguagePair',
  translationInputTooLong: 'errors.translationInputTooLong',
  translationOutputTooLong: 'errors.translationOutputTooLong',
  translationSourceLanguageRequired: 'errors.translationSourceLanguageRequired',
  translationRejected: 'errors.translationRejected',
  translationCancelled: 'errors.translationCancelled',
}

export function failedTranslations(caption?: CaptionSegment | null): Translation[] {
  return (caption?.translations ?? []).filter((item) => item.state === 'failed')
}

/** Full text for one failed translation, e.g. "Translation failed · network unreachable". */
export function translationErrorLabel(t: Translate, translation: Translation): string {
  return t('shellUi.translationFailed', { reason: translationErrorReason(t, translation) })
}

export function translationErrorReason(t: Translate, translation: Translation): string {
  const code = translation.errorCode ?? ''
  const key = Object.hasOwn(ERROR_KEYS, code) ? ERROR_KEYS[code] : undefined
  return key ? t(key) : t('shellUi.unknownReason')
}

/**
 * Every failed translation in one segment, comma-joined.
 *
 * With several target languages more than one can fail at once, and listing all
 * of them beats reporting only the first: "network unreachable" says it is not
 * a configuration problem, "translation model not installed" says go install one.
 */
export function translationErrorSummary(t: Translate, caption?: CaptionSegment | null): string {
  const failed = failedTranslations(caption)
  if (failed.length === 0) return ''
  return failed.map((item) => translationErrorLabel(t, item)).join('；')
}
