import { waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createPageTranslation } from './page-translation'
import { DEFAULT_PREFERENCES } from './preferences'

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren() })

it('keeps interactive DOM, ignores forms, translates new paragraphs and restores original text', async () => {
  document.documentElement.lang = 'en'
  document.body.innerHTML = '<article><p id="intro">Hello <a href="#details">details</a></p><form><p id="form-label">Search</p></form></article>'
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const link = document.querySelector('a')!
  const translate = vi.fn(async (text: string) => `T ${text}`)
  const page = createPageTranslation({ translate, close: vi.fn() })
  try {
    page.configure({ ...DEFAULT_PREFERENCES, pageDisplay: 'translation' })
    page.start()
    await waitFor(() => expect(link.querySelector('[data-nola-single-slot]')?.getAttribute('aria-label')).toBe('T details'))
    expect(document.querySelector('a')).toBe(link)
    expect(link.getAttribute('href')).toBe('#details')
    expect(document.querySelector('#form-label')?.textContent).toBe('Search')
    const added = document.createElement('p')
    added.textContent = 'A new paragraph'
    document.querySelector('article')?.append(added)
    await waitFor(() => expect(added.querySelector('[data-nola-single-slot]')?.getAttribute('aria-label')).toBe('T A new paragraph'))
    page.stop()
    expect(link.textContent).toBe('details')
    expect(document.querySelector('#intro')?.textContent).toBe('Hello details')
    expect(added.textContent).toBe('A new paragraph')
    expect(translate.mock.calls.flat()).not.toContain('Search')
  } finally { page.stop(); document.documentElement.removeAttribute('lang') }
})

it('translates and restores a changing title, applies site exclusions and language skips', async () => {
  const original = document.title
  document.title = 'Initial title'
  document.body.innerHTML = '<main><p lang="ja">Skipped Japanese</p><p class="private">Private paragraph</p><p id="public">Public paragraph</p></main><p id="outside">Outside paragraph</p>'
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const translate = vi.fn(async (text: string) => `T ${text}`)
  const page = createPageTranslation({ translate, close: vi.fn() })
  try {
    page.configure({ ...DEFAULT_PREFERENCES, pageDisplay: 'translation', pageScope: 'main', skipLanguages: ['ja'], siteRules: [{ host: location.hostname, excludeSelectors: '.private', includeSelectors: '' }] })
    page.start()
    await waitFor(() => expect(document.querySelector('#public [data-nola-single-slot]')?.getAttribute('aria-label')).toBe('T Public paragraph'))
    expect(document.title).toBe('T Initial title')
    expect(document.querySelector('.private')?.textContent).toBe('Private paragraph')
    expect(document.querySelector('[lang=ja]')?.textContent).toBe('Skipped Japanese')
    expect(document.querySelector('#outside')?.textContent).toBe('Outside paragraph')
    document.title = 'Changed title'
    await waitFor(() => expect(document.title).toBe('T Changed title'))
    page.stop(); expect(document.title).toBe('Changed title')
  } finally { page.stop(); document.title = original }
})


it('preserves nested emphasis and links in translated text without interpreting returned HTML', async () => {
  document.body.innerHTML = '<main><p>Hello <strong class="important" style="font-weight:700;width:200px">brave <a href="https://example.com/path" onclick="alert(1)">world</a></strong>!</p></main>'
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const page = createPageTranslation({ translate: vi.fn(async (text: string) => text.replace('Hello', '<img src=x>').replace('brave', '勇敢的').replace('world', '世界')), close: vi.fn() })
  try {
    page.configure({ ...DEFAULT_PREFERENCES, translateTitle: false })
    page.start()
    await waitFor(() => expect(document.querySelector('[data-nola-translation] strong a')?.textContent).toBe('世界'))
    const annotation = document.querySelector('[data-nola-translation]')!
    expect(annotation.textContent).toContain('<img src=x>')
    expect(annotation.querySelector('img')).toBeNull()
    expect(annotation.querySelector('strong')?.style.fontWeight).toBe('700')
    expect(annotation.querySelector('strong')?.style.width).toBe('')
    expect(annotation.querySelector('a')?.href).toBe('https://example.com/path')
    expect(annotation.querySelector('a')?.hasAttribute('onclick')).toBe(false)
    page.stop()
    expect(document.querySelectorAll('strong')).toHaveLength(1)
  } finally { page.stop() }
})

it('continues translating later paragraphs and automatically retries only failed work', async () => {
  document.body.innerHTML = '<main><p>Some text</p><p>Later paragraph</p></main>'
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const translate = vi.fn(async (text: string) => 'Translated ' + text).mockRejectedValueOnce(new Error('providerNetwork'))
  const page = createPageTranslation({ translate, close: vi.fn() })
  try {
    page.configure({ ...DEFAULT_PREFERENCES, translateTitle: false })
    page.setConcurrency(1)
    page.start()
    await waitFor(() => expect(document.querySelector('p:nth-child(2) [data-nola-translation]')?.textContent).toBe('Translated Later paragraph'))
    await waitFor(() => expect(document.querySelector('p:first-child [data-nola-translation]')?.textContent).toBe('Translated Some text'))
    expect(translate).toHaveBeenCalledTimes(3)
  } finally { page.stop() }
})
