import { browserText } from './i18n'

/** Build-time adapter for renderer UI primitives reused by the extension. */
export function useI18n() {
  const text = browserText('auto')
  return {
    t: (key: string): string => key === 'common.close' ? text('close') : text('unknownError'),
  }
}
