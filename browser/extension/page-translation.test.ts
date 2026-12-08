import { waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createPageTranslation } from './page-translation'
import { DEFAULT_PREFERENCES } from './preferences'

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren() })

it('keeps interactive DOM, translates visible form help and new paragraphs, and preserves form values', async () => {
  document.documentElement.lang = 'en'
  document.body.innerHTML = '<article><p id="intro">Hello <a href="#details">details</a></p><form><p id="form-help">Search help</p><input name="query" value="Private query" placeholder="Search repositories"><textarea>Private note</textarea><input type="submit" name="action" value="Search"></form></article>'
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
    await waitFor(() => expect(document.querySelector('#form-help [data-nola-single-slot]')?.getAttribute('aria-label')).toBe('T Search help'))
    const field = document.querySelector<HTMLInputElement>('input[name=query]')!
    await waitFor(() => expect(field.placeholder).toBe('T Search repositories'))
    page.configure({ ...DEFAULT_PREFERENCES, pageDisplay: 'bilingual' })
    expect(field.placeholder).toBe('Search repositories T Search repositories')
    expect(field.value).toBe('Private query')
    page.configure({ ...DEFAULT_PREFERENCES, pageDisplay: 'translation' })
    const added = document.createElement('p')
    added.textContent = 'A new paragraph'
    document.querySelector('article')?.append(added)
    await waitFor(() => expect(added.querySelector('[data-nola-single-slot]')?.getAttribute('aria-label')).toBe('T A new paragraph'))
    page.stop()
    expect(field.placeholder).toBe('Search repositories')
    expect(link.textContent).toBe('details')
    expect(document.querySelector('#intro')?.textContent).toBe('Hello details')
    expect(added.textContent).toBe('A new paragraph')
    const requested = translate.mock.calls.map(([source]) => source)
    expect(requested).not.toContain('Private query')
    expect(requested).not.toContain('Private note')
    expect(requested).not.toContain('Search')
    expect(document.querySelector<HTMLInputElement>('input[type=submit]')?.value).toBe('Search')
  } finally { page.stop(); document.documentElement.removeAttribute('lang') }
})

it('translates and restores a changing title, applies site exclusions and language skips', async () => {
  const original = document.title
  document.title = 'Initial title'
  const japanese = 'この文章は日本語です。検索結果の言語が除外されているときは翻訳されないことを確認するための日本語の文章です。'
  document.body.innerHTML = `<main><p lang="ja">${japanese}</p><p class="private">Private paragraph</p><p id="public">Public paragraph</p></main><p id="outside">Outside paragraph</p>`
  vi.stubGlobal('chrome', { i18n: { detectLanguage: vi.fn(async () => ({ isReliable: true, languages: [{ language: 'ja', percentage: 100 }] })) } })
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const translate = vi.fn(async (text: string) => `T ${text}`)
  const page = createPageTranslation({ translate, close: vi.fn() })
  try {
    page.configure({ ...DEFAULT_PREFERENCES, pageDisplay: 'translation', pageScope: 'main', skipLanguages: ['ja'], siteRules: [{ host: location.hostname, excludeSelectors: '.private', includeSelectors: '' }] })
    page.start()
    await waitFor(() => expect(document.querySelector('#public [data-nola-single-slot]')?.getAttribute('aria-label')).toBe('T Public paragraph'))
    expect(document.title).toBe('T Initial title')
    expect(document.querySelector('.private')?.textContent).toBe('Private paragraph')
    expect(document.querySelector('[lang=ja]')?.textContent).toBe(japanese)
    expect(translate.mock.calls.map(([source]) => source)).not.toContain(japanese)
    expect(document.querySelector('#outside')?.textContent).toBe('Outside paragraph')
    document.title = 'Changed title'
    await waitFor(() => expect(document.title).toBe('T Changed title'))
    page.stop(); expect(document.title).toBe('Changed title')
  } finally { page.stop(); document.title = original; vi.unstubAllGlobals() }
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

it('keeps bilingual grid and control originals, shows labels inline, and reuses translations on display changes', async () => {
  document.body.innerHTML = '<main lang="zh"><h2 style="display:grid"><span>Project</span> News</h2><button aria-describedby="hint">Show details</button><p id="hint">Details are available.</p><a href="#topic" rel="tag">Video captions</a></main>'
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const translate = vi.fn(async (text: string) => 'T ' + text)
  const page = createPageTranslation({ translate, close: vi.fn() })
  const settings = { ...DEFAULT_PREFERENCES, translateTitle: false }
  const heading = document.querySelector('h2')!
  const button = document.querySelector('button')!
  const original = button.firstChild
  try {
    page.configure(settings)
    page.start()
    await waitFor(() => expect(heading.nextElementSibling?.textContent).toBe('T Project News'))
    await waitFor(() => expect(button.querySelector<HTMLElement>('[data-nola-translation]')?.style.display).toBe('inline'))
    await waitFor(() => expect(document.querySelector('[rel=tag] [data-nola-translation]')?.textContent).toBe('T Video captions'))
    expect(heading.textContent).toBe('Project News')
    expect(button.firstChild).toBe(original)
    expect(original?.textContent).toBe('Show details')
    expect(button.querySelector('[data-nola-translation]')?.textContent).toBe('T Show details')
    expect(document.querySelector('[role=tooltip][data-nola-translation]')).toBeNull()
    const requested = translate.mock.calls.length
    page.configure({ ...settings, pageDisplay: 'translation' })
    expect(button.querySelector('[data-nola-single-slot]')?.getAttribute('aria-label')).toBe('T Show details')
    expect(button.textContent).toBe('Show details')
    page.configure(settings)
    expect(button.firstChild).toBe(original)
    expect(button.querySelector('[data-nola-translation]')?.textContent).toBe('T Show details')
    expect(translate).toHaveBeenCalledTimes(requested)
  } finally {
    page.stop()
    expect(button.getAttribute('aria-describedby')).toBe('hint')
    expect(document.querySelector('[data-nola-translation]')).toBeNull()
  }
})

it('previews nearby offscreen work and frees a busy slot for a new settled viewport', async () => {
  document.body.innerHTML = '<main>' + Array.from({ length: 12 }, (_, index) => `<p>Paragraph ${index}</p>`).join('') + '</main>'
  let visibleText = 'Paragraph 0'
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.textContent === visibleText ? 10 : this.textContent === 'Paragraph 4' ? window.innerHeight + 80 : window.innerHeight + 1600, 100, 20)
  })
  const pending = new Map<string, () => void>()
  const translate = vi.fn((text: string) => new Promise<string>(resolve => pending.set(text, () => resolve('T ' + text))))
  const page = createPageTranslation({ translate, close: vi.fn() })
  try {
    page.configure({ ...DEFAULT_PREFERENCES, translateTitle: false })
    page.setConcurrency(8)
    page.start()
    await waitFor(() => expect(translate).toHaveBeenCalledTimes(8))
    expect([...pending.keys()].slice(0, 2)).toEqual(['Paragraph 0', 'Paragraph 4'])
    visibleText = 'Paragraph 11'
    window.dispatchEvent(new Event('scroll'))
    expect(translate).toHaveBeenCalledTimes(8)
    await waitFor(() => expect(translate).toHaveBeenCalledTimes(9))
    expect([...pending.keys()].at(-1)).toBe('Paragraph 11')
    page.stop()
    pending.forEach(finish => finish())
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(document.querySelector('[data-nola-translation]')).toBeNull()
    expect(translate).toHaveBeenCalledTimes(9)
  } finally { page.stop(); vi.unstubAllGlobals() }
})

it('keeps card titles and metadata in their own styled rows across mode changes and host updates', async () => {
  document.body.innerHTML = '<main><ul><li class="card" style="display:flex;flex-direction:column"><span id="title" style="display:block;font-weight:700"><a href="#issue">关于浏览器翻译</a></span><span id="meta" style="display:block;font-size:13px">Opened by <a href="#author">original author</a></span></li></ul></main>'
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const title = document.querySelector('#title')!
  const link = title.querySelector('a')!
  const meta = document.querySelector('#meta')!
  const translated: Record<string, string> = {
    '关于浏览器翻译': '关于浏览器翻译。',
    'Opened by': '创建者',
    'original author': '作者',
    'Updated recently': '最近更新',
  }
  const translate = vi.fn(async (text: string) => translated[text] ?? text)
  const settings = { ...DEFAULT_PREFERENCES, translateTitle: false }
  const page = createPageTranslation({ translate, close: vi.fn() })
  try {
    page.configure(settings)
    page.start()
    const annotation = () => meta.querySelector<HTMLElement>('[data-nola-translation]')
    await waitFor(() => expect(annotation()?.querySelector('a')?.textContent).toBe('作者'))
    expect(annotation()?.querySelector('a')?.hash).toBe('#author')
    expect(title.querySelector('[data-nola-translation]')).toBeNull()
    expect(title.querySelector('a')).toBe(link)
    expect(link.textContent).toBe('关于浏览器翻译')
    page.configure({ ...settings, pageDisplay: 'translation' })
    page.configure(settings)
    expect(annotation()?.textContent).toBe('创建者 作者')
    meta.textContent = 'Updated recently'
    await waitFor(() => expect(annotation()?.textContent).toBe('最近更新'))
    expect(title.querySelector('a')).toBe(link)
    expect(document.querySelectorAll('[data-nola-translation]')).toHaveLength(1)
    page.stop()
    expect(meta.textContent).toBe('Updated recently')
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
