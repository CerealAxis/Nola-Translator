import { resolveUiLanguage } from '../../src/shared/languages'
import type { UiLanguagePreference } from '../../src/shared/languages'
import { appendSupportCode } from '../../src/shared/error-catalog'
import { browserSupportCode } from './diagnostics'
import { browserDictionaries } from './i18n/index'
import type { BrowserKey } from './i18n/index'

export type { BrowserKey } from './i18n/index'
/**
 * An unrecognised code remains in store diagnostics while the UI uses actionable fallback copy.
 */
export type BrowserTextKey = BrowserKey | `unknown:${string}`
const UNKNOWN_PREFIX = 'unknown:'
// Codes that are not dictionary keys of their own resolve to the closest existing message.
const ERROR_ALIASES: Record<string, BrowserKey> = {
  glossaryChanged: 'suite.glossaryChanged',
  glossaryPlaceholderFailed: 'suite.placeholderFailed',
  glossaryBudgetExceeded: 'suite.glossaryBudget',
  browserGlossaryUnsupported: 'updateRequired',
  nativePromptUnsupported: 'suite.nativePromptUnsupported',
  browserGlossaryModeUnsupported: 'suite.speechGlossaryUnsupported',
  sessionAlreadyRunning: 'busy',
  busy: 'busy',
  browserConnectionDisabled: 'appUnavailable',
  engineUpdateRequired: 'updateRequired',
  unsupportedProtocol: 'updateRequired',
  invalidMessage: 'updateRequired',
  audioBufferOverflow: 'slowAudio',
  lineTooLarge: 'internalError',
  sessionError: 'internalError',
  browserConnectionUnavailable: 'appUnavailable',
  browserConnectionLost: 'connectionLost',
  browserPermissionDenied: 'permissionFailed',
  browserExtensionVersionMismatch: 'extensionVersionMismatch',
  browserProtocolMismatch: 'updateRequired',
  browserCaptureUnsupported: 'captureUnsupported',
  browserCaptureTargetMismatch: 'wrongCapture',
  browserCaptureCancelled: 'captureCancelled',
  browserAudioSilent: 'tabAudioSilent',
  browserAudioBacklog: 'slowAudio',
  browserSessionAlreadyRunning: 'busy',
  browserSessionNotRunning: 'sessionNotRunning',
  browserCaptionServiceDisabled: 'captionServiceOff',
  browserIntegrationDisabled: 'appUnavailable',
  s2sConfigurationMissing: 'browserS2sUnavailable',
  translationTimeout: 'browserTranslationTimeout',
  translationRateLimited: 'browserTranslationRateLimited',
  translationFailed: 'providerRequestFailed',
}
function isDictionaryKey(key: BrowserTextKey): key is BrowserKey {
  return !(key as string).startsWith(UNKNOWN_PREFIX)
}
export type BrowserUiLanguage = UiLanguagePreference

export function browserText(language: BrowserUiLanguage = 'en') {
  const locale = resolveUiLanguage(language, navigator.language)
  const dictionary = browserDictionaries[locale]
  return (key: BrowserTextKey, values: Readonly<Record<string, string | number>> = {}): string => {
    if (isDictionaryKey(key) && Object.hasOwn(dictionary, key)) {
      const message = dictionary[key]
      return Object.keys(values).length
        ? message.replace(/\{(\w+)\}/g, (match, name: string) => values[name] === undefined ? match : String(values[name]))
        : message
    }
    return dictionary.unknownError
  }
}
/**
 * An error code is read as an own property: a code such as `toString` would otherwise reach the
 * prototype chain and resolve to a function instead of a message.
 */
export function errorKey(code: string): BrowserTextKey {
  const alias = Object.hasOwn(ERROR_ALIASES, code) ? ERROR_ALIASES[code] : undefined
  if (alias) return alias
  return !code.startsWith('suite.') && Object.hasOwn(browserDictionaries['zh-CN'], code)
    ? code as BrowserKey
    : `${UNKNOWN_PREFIX}${code}`
}

export function browserErrorDescription(t: ReturnType<typeof browserText>, cause: string, fallback?: BrowserTextKey): string {
  const key = errorKey(cause)
  const useFallback = fallback && !isDictionaryKey(key)
  return appendSupportCode(t(useFallback ? fallback : key), browserSupportCode(cause)
    ?? (useFallback ? browserSupportCode(fallback) : undefined))
}
