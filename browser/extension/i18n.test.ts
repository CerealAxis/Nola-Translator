import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { browserErrorDescription, browserText, errorKey } from './i18n'
import { browserDictionaries } from './i18n/index'

it('keeps the complete key set and nonempty UI copy in all six locales', () => {
  const source = browserDictionaries.en
  const keys = Object.keys(source).sort()
  const placeholders = (text: string) => (text.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort()
  for (const [locale, dictionary] of Object.entries(browserDictionaries)) {
    expect(Object.keys(dictionary).sort(), locale).toEqual(keys)
    for (const key of keys) {
      expect(dictionary[key as keyof typeof dictionary].trim(), `${locale}: ${key}`).not.toBe('')
      expect(placeholders(dictionary[key as keyof typeof dictionary]), `${locale}: ${key}`).toEqual(placeholders(source[key as keyof typeof source]))
    }
  }
})

it('keeps the extension catalog independent from renderer dictionaries', () => {
  const source = readFileSync(resolve(process.cwd(), 'browser/extension/i18n.ts'), 'utf8')
  expect(source).not.toContain('src/renderer/i18n')
})

describe('browser failure guidance', () => {
  const t = browserText('zh-CN')

  it('distinguishes a missing runtime from a missing model', () => {
    expect(t(errorKey('torchUnavailable'))).toContain('PyTorch')
    expect(t(errorKey('llamaUnavailable'))).toContain('llama.cpp')
  })

  it('gives the action for an ended session, disabled service, or stale extension', () => {
    expect(t(errorKey('browserSessionNotRunning'))).toContain('重新开启字幕')
    expect(t(errorKey('browserCaptionServiceDisabled'))).toContain('实时服务尚未就绪')
    expect(t(errorKey('browserExtensionVersionMismatch'))).toContain('重装当前版本扩展')
  })

  it('shows the Index Translate status alongside the rejection message in every locale', () => {
    for (const locale of ['en', 'zh-CN', 'zh-TW', 'zh-HK', 'ko', 'ja'] as const) {
      const text = browserText(locale)
      const message = text('indexTranslateBrowserBlocked')
      expect(message).not.toContain('412')
      expect(browserErrorDescription(text, 'indexTranslateBrowserBlocked')).toBe(`${message} (412)`)
    }
  })

  it('shows the same catalog code in the extension as the desktop for a known issue', () => {
    expect(browserErrorDescription(t, 'audioCaptureStartFailed')).toBe(`${t('audioCaptureStartFailed')} (AUD-009)`)
    expect(browserErrorDescription(t, 'providerAuthentication')).toBe(`${t('providerAuthentication')} (ARG-004)`)
  })

  it('keeps an unknown diagnostic code out of the user-facing message', () => {
    const message = t(errorKey('UNMAPPED_INTERNAL_CODE'))
    expect(message).toContain('检查相关服务设置')
    expect(message).not.toContain('UNMAPPED_INTERNAL_CODE')
  })

  it('treats prototype names as unknown and preserves suite interpolation', () => {
    expect(errorKey('toString')).toBe('unknown:toString')
    expect(errorKey('suite.comicBooksDeleted')).toBe('unknown:suite.comicBooksDeleted')
    expect(t(errorKey('toString'))).toBe(t('unknownError'))
    expect(t('suite.comicBooksDeleted', { count: 2 })).toContain('2')
    expect(t('suite.comicBooksDeleted')).toContain('{count}')
  })
})
