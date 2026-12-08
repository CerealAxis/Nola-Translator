import { normalizeLanguage } from '../../src/shared/languages'
import { DISABLED_PROVIDER, siteEnabled, type Preferences } from './preferences'
import { TEXT_TRANSLATION_CONCURRENCY, type TextTranslation } from './text-translation'
import { ProviderRequestError } from './provider-client'
import { alignManpageTranslation, isManpageProse, manpageParagraph, prepareManpage, restoreManpage } from './manpage-translation'

const paragraph = 'body, main, article, section, header, footer, aside, div, p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption, dd, dt, td, th, nav, [role=navigation], nav a, [role=navigation] a'
const protectedContent = [
  'script', 'style', 'noscript', 'svg', 'math', 'canvas', 'time', 'relative-time',
  'textarea', 'select', '.notranslate', '[data-notranslate=true]', '[translate=no]:not(body,html,[data-nola-single-slot])',
  '[contenteditable]:not([contenteditable=false])', '[hidden]', '[aria-hidden=true]', '[role=timer]',
  '[data-nola-extension]', '[data-nola-translation]', '[data-nola-loading]',
].join(',')
const excluded = 'input,' + protectedContent
const nativeControl = 'button,.btn,.button,[role=button],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=switch],[role=option],[role=treeitem],[role=radio],[role=checkbox]'
const structural = 'nav,header,footer,aside:not(article aside, [role=article] aside, main :is(aside[role=note], aside.note, aside.callout, aside.admonition, aside.tip, aside.warning, aside.caution, aside.important, aside.notice)),[role=banner],[role=navigation],[role=menu],[role=menubar],[role=tablist],[role=tree],[role=toolbar],[role=listbox]'
const interactive = 'a,label,summary,legend,[role=link],[tabindex]:not([tabindex^="-"])'
const heading = 'h1,h2,h3,h4,h5,h6,[role=heading]'
const prose = 'article,[role=article],p,blockquote,address,figcaption,li,dt,dd,td,th'
const PREFETCH_MARGIN = 600
const SCROLL_SETTLE_MS = 160
interface Translation {
  node: Text
  source: string
  annotation?: HTMLElement
  slot?: HTMLElement
}

interface ControlValue {
  attribute: 'value' | 'placeholder'
  source: string
  result: string
  applied: string
  annotation?: HTMLElement
}

interface SharedRequest {
  controller: AbortController
  result: Promise<string>
  users: number
}

function isValueButton(input: HTMLInputElement) {
  const type = input.type
  // A named submit button sends its value to the form handler.
  return type === 'button' || type === 'reset' || type === 'submit' && !input.name
}

function controlLabel(input: HTMLElement): Pick<ControlValue, 'attribute' | 'source'> | undefined {
  if (!(input instanceof HTMLInputElement)) return
  const attribute = !input.form && !input.closest('form') && isValueButton(input) ? 'value'
    : /^(text|search|url|tel|email)$/u.test(input.type) ? 'placeholder' : undefined
  if (!attribute) return
  const source = input.getAttribute(attribute)
  if (source?.trim() && !input.closest('pre,' + protectedContent) && input.getClientRects().length &&
    getComputedStyle(input).visibility === 'visible') return { attribute, source }
}

function restoreControlValue(input: HTMLElement, { attribute, source, applied, annotation }: ControlValue) {
  if (annotation) removeAnnotation(annotation)
  else if (source !== applied && input.getAttribute(attribute) === applied) input.setAttribute(attribute, source)
  delete input.dataset.nolaControlSource
  delete input.dataset.nolaControlResult
  delete input.dataset.nolaControlAttribute
}

function presentControlValue(input: HTMLElement, { attribute, source }: Pick<ControlValue, 'attribute' | 'source'>, result: string, settings: Preferences): ControlValue {
  const value: ControlValue = { attribute, source, result, applied: source }
  if (source.trim() === result.trim()) return value
  const bilingual = settings.pageDisplay === 'bilingual'
  if (bilingual && attribute === 'value') {
    value.annotation = showAdjacentTranslation(input, result, settings, true)
    return value
  }
  value.applied = bilingual ? source.trimEnd() + ' ' + result.trim() : result
  input.dataset.nolaControlAttribute = attribute
  input.dataset.nolaControlSource = source
  input.dataset.nolaControlResult = value.applied
  input.setAttribute(attribute, value.applied)
  return value
}

async function detectBlockLanguage(text: string): Promise<string> {
  // Short and mixed text can be mistranslated if its inherited page language is forced.
  if (text.length < 50 || typeof chrome === 'undefined' || !chrome.i18n?.detectLanguage) return 'auto'
  try {
    const { isReliable, languages } = await chrome.i18n.detectLanguage(text)
    if (isReliable && languages.length === 1 && languages[0].percentage === 100) {
      const code = languages[0].language
      if (code !== 'und' && code !== 'zh') return normalizeLanguage(code).split(/-(?!Hant$)/)[0]
    }
  } catch { /* Fall back to provider detection when the browser detector is unavailable. */ }
  return 'auto'
}

function layoutBlock(parent: HTMLElement, styleOf: (element: HTMLElement) => CSSStyleDeclaration) {
  for (let element: HTMLElement | null = parent; element; element = element.parentElement) {
    const { display } = styleOf(element)
    if (display === 'contents') continue
    if (element.matches(paragraph)) return element
    if (!display || display.startsWith('inline')) continue
    const outer = element.parentElement && styleOf(element.parentElement)
    if (display === 'block' && inlineTags.has(element.localName) && outer &&
      outer.display.includes('flex') && !outer.flexDirection.startsWith('column')) continue
    return element
  }
  return null
}

function candidateOwner(parent: HTMLElement, scope: Preferences['pageScope'], styleOf: (element: HTMLElement) => CSSStyleDeclaration = getComputedStyle) {
  const control = parent.closest<HTMLElement>(nativeControl + ',label,legend')
  if (control) return { block: control, control: true }
  const nearest = layoutBlock(parent, styleOf)
  const section = parent.closest(structural)
  const owner = parent.closest<HTMLElement>(interactive)
  const body = parent.closest<HTMLElement>(prose + ',' + heading)
  if (body?.matches(heading)) return { block: body, control: false }
  if (!section && owner === nearest && owner?.matches('a,[role=link]')) return { block: owner, control: false }
  const label = owner?.textContent?.trim().replace(/\s+/g, ' ') ?? ''
  if (owner && (!nearest || nearest.contains(owner)) && (!body || section && section.contains(body)) &&
    (scope === 'all' || label.length <= 64 && !/[.!?。！？；;]$/u.test(label))) {
    return { block: owner, control: true }
  }
  if (section && !body) {
    return { block: parent, control: true }
  }
  return { block: nearest, control: false }
}

function collectBlocks(root: HTMLElement, scope: Preferences['pageScope']) {
  const blocks = new Map<HTMLElement, Text[]>()
  const controls = new Set<HTMLElement>()
  const owners = new Map<HTMLElement, HTMLElement | null>()
  const styles = new Map<HTMLElement, CSSStyleDeclaration>()
  const styleOf = (element: HTMLElement) => {
    let style = styles.get(element)
    if (!style) { style = getComputedStyle(element); styles.set(element, style) }
    return style
  }
  const manualSections = new Map<HTMLElement, boolean>()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let next = walker.nextNode(); next; next = walker.nextNode()) {
    const node = next as Text
    const parent = node.parentElement
    if (!parent) continue
    if (!owners.has(parent)) {
      const sourceParent = parent.hasAttribute('data-nola-single-slot') ? parent.parentElement : parent
      if (!sourceParent || sourceParent.closest(excluded)) {
        owners.set(parent, null)
        continue
      }
      const pre = sourceParent.closest('pre')
      const manual = pre && manpageParagraph(sourceParent)
      if (manual && !manualSections.has(manual)) manualSections.set(manual, isManpageProse(manual))
      const { block, control } = pre
        ? { block: manual && manualSections.get(manual) ? manual : null, control: false }
        : candidateOwner(sourceParent, scope, styleOf)
      const style = styleOf(sourceParent)
      const visible = block && root.contains(block) && style.visibility === 'visible' &&
        (sourceParent.getClientRects().length || style.display === 'contents' && block.getClientRects().length)
      if (visible && control) controls.add(block)
      owners.set(parent, visible ? block : null)
    }
    const block = owners.get(parent)
    if (!block) continue
    const nodes = blocks.get(block)
    if (nodes) nodes.push(node)
    else blocks.set(block, [node])
  }
  for (const input of root.querySelectorAll<HTMLInputElement>('input[type],input[placeholder]')) {
    if (controlLabel(input)) blocks.set(input, [])
  }
  return { blocks, controls }
}

const literalTags = new Set(['code', 'kbd', 'samp', 'var'])
const inlineTags = new Set(['a', 'b', 'strong', 'em', 'i', 'u', 's', 'del', 'mark', 'small', 'sub', 'sup', 'span', ...literalTags])
const textStyles = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'line-height', 'letter-spacing', 'text-decoration', 'vertical-align'] as const

interface SourceRun {
  nodes: Text[]
  wrappers: HTMLElement[]
  breakBefore: boolean
  literal: boolean
}

function copyTextStyles(source: HTMLElement, copy: HTMLElement) {
  const style = getComputedStyle(source)
  for (const property of textStyles) {
    const value = style.getPropertyValue(property)
    if (value) copy.style.setProperty(property, value)
  }
}

function inlineCopy(source: HTMLElement): HTMLElement {
  const copy = document.createElement(source.localName)
  copyTextStyles(source, copy)
  if (source instanceof HTMLAnchorElement && copy instanceof HTMLAnchorElement && source.hasAttribute('href')) {
    try {
      const url = new URL(source.href, document.baseURI)
      if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) {
        copy.href = url.href
        if (source.target === '_blank') { copy.target = '_blank'; copy.rel = 'noopener noreferrer' }
      }
    } catch { /* Ignore invalid links. */ }
  }
  return copy
}

function sourceRuns(block: HTMLElement, nodes: Text[]): SourceRun[] {
  const runs: SourceRun[] = []
  const breaks = [...block.querySelectorAll('br')].filter(node => node.closest(paragraph) === block && !node.closest(excluded))
  let nextBreak = 0
  for (const node of nodes) {
    let breakBefore = false
    while (breaks[nextBreak] && (breaks[nextBreak].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      breakBefore ||= runs.length > 0
      nextBreak++
    }
    const wrappers: HTMLElement[] = []
    for (let parent = node.parentElement; parent && parent !== block; parent = parent.parentElement) {
      if (inlineTags.has(parent.localName) && (parent.localName !== 'span' || parent.hasAttribute('class') || parent.hasAttribute('style'))) {
        wrappers.unshift(parent)
      }
    }
    const previous = runs.at(-1)
    if (!breakBefore && previous && previous.wrappers.length === wrappers.length &&
      previous.wrappers.every((wrapper, index) => wrapper === wrappers[index])) {
      previous.nodes.push(node)
    } else {
      runs.push({ nodes: [node], wrappers, breakBefore, literal: wrappers.some(wrapper => literalTags.has(wrapper.localName)) })
    }
  }
  return runs
}

function renderRuns(runs: SourceRun[], translated: string[]): DocumentFragment {
  const fragment = document.createDocumentFragment()
  let previous: HTMLElement[] = []
  const elements: (HTMLElement | DocumentFragment)[] = [fragment]
  runs.forEach(({ wrappers, breakBefore }, index) => {
    let common = 0
    while (common < previous.length && previous[common] === wrappers[common]) common++
    elements.length = common + 1
    if (breakBefore) elements.at(-1)!.append(document.createElement('br'))
    for (const source of wrappers.slice(common)) {
      const copy = inlineCopy(source)
      elements.at(-1)!.append(copy)
      elements.push(copy)
    }
    elements.at(-1)!.append(document.createTextNode(translated[index]))
    previous = wrappers
  })
  return fragment
}

function isLayoutContainer(block: HTMLElement) {
  const { display } = getComputedStyle(block)
  return display.includes('grid') || display.includes('flex')
}

function applyTranslationStyle(annotation: HTMLElement, settings: Preferences, containWidth: boolean, typographySource?: HTMLElement) {
  annotation.style.cssText = 'display:block;min-inline-size:0;max-inline-size:100%;box-sizing:border-box;' +
    'font:inherit;color:inherit;text-align:inherit;white-space:normal;text-wrap:wrap;overflow-wrap:break-word;margin:8px 0'
  if (typographySource) copyTextStyles(typographySource, annotation)
  if (settings.pageStyle === 'block') annotation.style.backgroundColor = 'color-mix(in srgb, currentColor 8%, transparent)'
  if (settings.pageStyle === 'underline') annotation.style.textDecoration = 'underline'
  if (settings.pageCustomCss) annotation.style.cssText += ';' + settings.pageCustomCss
  if (containWidth) annotation.style.setProperty('contain', 'inline-size', 'important')
}

function needsInlineSizeContainment(block: HTMLElement): boolean {
  for (let current: HTMLElement | null = block, depth = 0; current && depth < 32; current = current.parentElement, depth++) {
    const style = getComputedStyle(current)
    if (['inline-block', 'inline-flex', 'inline-grid', 'inline-table'].includes(style.display) ||
      ['left', 'right', 'inline-start', 'inline-end'].includes(style.cssFloat)) return true
    if (style.display === 'table-cell') {
      const table = current.closest('table')
      if (!table || getComputedStyle(table).tableLayout !== 'fixed') return true
    }
  }
  return false
}

const layoutProperties = { '-webkit-line-clamp': 'unset', 'line-clamp': 'unset', 'max-height': 'unset', height: 'auto' }
type LayoutProperty = keyof typeof layoutProperties
type LayoutValue = [LayoutProperty, string, string]
interface LayoutOverride {
  owners: Set<HTMLElement>
  original: string | null
  applied: string | null
  restoreExact: boolean
  values: LayoutValue[]
}
const layoutOverrides = new Map<HTMLElement, LayoutOverride>()
const annotationOverrides = new WeakMap<HTMLElement, HTMLElement[]>()

function positioned(style: CSSStyleDeclaration) {
  return ['absolute', 'fixed', 'sticky'].includes(style.position) ||
    ['transform', 'translate', 'rotate', 'scale'].some(property => {
      const value = style.getPropertyValue(property)
      return value && value !== 'none'
    })
}

function expandClippedContent(block: HTMLElement, annotation: HTMLElement) {
  const owned: HTMLElement[] = []
  let heightBoundary = false
  let branch = block
  for (let current: HTMLElement | null = block, depth = 0; current && current !== document.body && depth < 32; depth++) {
    const style = getComputedStyle(current)
    const overflow = style.overflowY || style.overflow
    const clips = overflow === 'hidden' || overflow === 'clip'
    const overflows = current.scrollHeight > current.clientHeight + 1
    const clamped = ['-webkit-line-clamp', 'line-clamp'].some(property => parseInt(style.getPropertyValue(property), 10) > 0)
    const capped = !['', 'none', 'auto', 'unset', 'initial', 'max-content'].includes(style.maxHeight)
    const properties: LayoutProperty[] = []
    heightBoundary ||= positioned(style) || overflow === 'auto' || overflow === 'scroll'
    if (clamped || clips && capped && overflows) properties.push('-webkit-line-clamp', 'line-clamp', 'max-height')
    if (clamped || !heightBoundary && !clips && parseFloat(style.height) > 0 &&
      ['block', 'flow-root', 'flex', 'grid', 'inline-block', 'inline-flex', 'inline-grid'].includes(style.display)) {
      const spills = branch === current ? overflows : !positioned(getComputedStyle(branch)) &&
        branch.getBoundingClientRect().bottom > current.getBoundingClientRect().bottom + 1
      if (clamped || spills) properties.push('height')
    }

    let override = layoutOverrides.get(current)
    if (properties.length && !override) {
      const original = current.getAttribute('style')
      override = { owners: new Set(), original, applied: original, restoreExact: true, values: [] }
      layoutOverrides.set(current, override)
    }
    if (override) {
      override.owners.add(annotation)
      owned.push(current)
      if (current.getAttribute('style') !== override.applied) override.restoreExact = false
      for (const property of properties) {
        if (override.values.some(([existing]) => existing === property)) continue
        override.values.push([property, current.style.getPropertyValue(property), current.style.getPropertyPriority(property)])
        current.style.setProperty(property, layoutProperties[property], 'important')
      }
      if (properties.length) {
        override.applied = current.getAttribute('style')
        current.dataset.nolaLayout = JSON.stringify(override.values)
      }
    }
    branch = current
    current = current.parentElement
  }
  if (owned.length) annotationOverrides.set(annotation, owned)
}

function restoreLayoutValues(element: HTMLElement, values: LayoutValue[]) {
  for (const [property, value, priority] of values) {
    if (element.style.getPropertyValue(property) !== layoutProperties[property] || element.style.getPropertyPriority(property) !== 'important') continue
    if (value) element.style.setProperty(property, value, priority)
    else element.style.removeProperty(property)
  }
  delete element.dataset.nolaLayout
}

function showBilingual(block: HTMLElement, runs: SourceRun[], translated: string[], settings: Preferences) {
  const annotation = document.createElement('span')
  annotation.dataset.nolaTranslation = 'true'
  annotation.setAttribute('translate', 'no')
  annotation.lang = settings.pageLanguage
  annotation.dir = 'auto'
  applyTranslationStyle(annotation, settings, needsInlineSizeContainment(block))
  annotation.append(renderRuns(runs, translated))

  block.append(annotation)
  alignManpageTranslation(block, annotation)
  expandClippedContent(block, annotation)
  return annotation
}

function showAdjacentTranslation(block: HTMLElement, content: string | DocumentFragment, settings: Preferences, control: boolean) {
  const annotation = document.createElement('span')
  annotation.dataset.nolaTranslation = 'true'
  annotation.setAttribute('translate', 'no')
  annotation.lang = settings.pageLanguage
  annotation.dir = 'auto'
  annotation.append(content)
  applyTranslationStyle(annotation, settings, false, block)
  const parent = block.parentElement
  const canInsertAfter = parent && (!isLayoutContainer(parent) || getComputedStyle(parent).flexDirection === 'column') &&
    !parent.matches('ul,ol,menu,dl,table,thead,tbody,tfoot,tr,select,picture') &&
    !parent.closest(nativeControl + ',' + interactive)
  if (control) {
    annotation.style.display = 'inline'
    annotation.style.margin = '0'
    annotation.style.marginInlineStart = '.3em'
    block.after(annotation)
  } else if (canInsertAfter) {
    block.after(annotation)
    expandClippedContent(parent, annotation)
  } else {
    const style = getComputedStyle(block)
    if (style.display.includes('grid')) annotation.style.gridColumn = '1 / -1'
    else if (style.display.includes('flex') && !style.flexDirection.startsWith('column')) return
    block.append(annotation)
    expandClippedContent(block, annotation)
  }
  return annotation
}

function showSingleSlot(node: Text, value: string, language: string): HTMLElement {
  const host = document.createElement('span')
  host.dataset.nolaSingleSlot = 'true'
  host.setAttribute('translate', 'no')
  host.setAttribute('aria-label', value)
  host.lang = language
  host.dir = 'auto'
  host.style.display = 'inline'
  const shadow = host.attachShadow({ mode: 'closed' })
  const text = document.createElement('span')
  text.style.font = 'inherit'
  text.style.color = 'inherit'
  text.textContent = value
  shadow.append(text)
  node.before(host)
  host.append(node)
  return host
}

function unwrapSlot(host: HTMLElement): void {
  if (host.parentNode) host.replaceWith(...host.childNodes)
}

interface PageRender {
  runs: SourceRun[]
  sourceTexts: string[]
  results: string[]
  control: boolean
}

function showInlineTranslation(block: HTMLElement, runs: SourceRun[], text: string, settings: Preferences) {
  const nodes = runs.flatMap(run => run.nodes.filter(node => node.data.trim()))
  let label = nodes[0]?.parentElement
  while (label && label !== block && nodes.some(node => !label!.contains(node))) label = label.parentElement
  if (!label || label instanceof HTMLInputElement || !block.contains(label)) return

  const annotation = document.createElement('span')
  annotation.dataset.nolaTranslation = 'true'
  annotation.setAttribute('translate', 'no')
  annotation.lang = settings.pageLanguage
  annotation.dir = 'auto'
  if (label.closest(nativeControl + ',' + interactive)) annotation.setAttribute('aria-hidden', 'true')
  annotation.style.cssText = 'display:inline;margin-inline-start:.3em;font:inherit;color:inherit;white-space:inherit'
  if (settings.pageStyle === 'block') annotation.style.backgroundColor = 'color-mix(in srgb, currentColor 8%, transparent)'
  if (settings.pageStyle === 'underline') annotation.style.textDecoration = 'underline'
  if (settings.pageCustomCss) annotation.style.cssText += ';' + settings.pageCustomCss
  annotation.textContent = text
  label.append(annotation)
  return annotation
}

function present(block: HTMLElement, render: PageRender, settings: Preferences): Translation[] {
  const { runs, sourceTexts, results, control } = render
  const entries: Translation[] = []
  if (settings.pageDisplay === 'bilingual') {
    const comparable = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').replace(/[。.!?！？]+$/u, '')
    const changed = results.flatMap((value, index) => comparable(value) !== comparable(sourceTexts[index]) ? [index] : [])
    let annotation: HTMLElement | undefined
    if (changed.length) {
      const source = sourceTexts.join('').trim()
      const translated = results.join('').trim()
      const compact = !isLayoutContainer(block) && runs.length === 1 && source.length <= 36 && translated.length <= 48 &&
        !/[.!?。！？]$/u.test(source)
      if (control || block.matches(interactive) || compact) {
        const label = control ? changed.map(index => results[index]).join(' ').trim() : translated
        annotation = showInlineTranslation(block, control ? changed.map(index => runs[index]) : runs, label, settings)
      }
      annotation ??= control || block.matches(interactive) || isLayoutContainer(block)
        ? showAdjacentTranslation(block, control ? translated : renderRuns(runs, results), settings, control) ??
          showInlineTranslation(block, runs, translated, settings)
        : showBilingual(block, runs, results, settings)
    }
    for (const run of runs) {
      for (const node of run.nodes) entries.push({ node, source: node.data, annotation })
    }
    return entries
  }
  runs.forEach((run, index) => {
    const changed = results[index] !== sourceTexts[index]
    run.nodes.forEach((node, nodeIndex) => {
      const original = node.data
      const slot = changed ? showSingleSlot(node, nodeIndex === 0 ? results[index] : '', settings.pageLanguage) : undefined
      entries.push({ node, source: original, slot })
    })
  })
  return entries
}

export function createPageTranslation(translator: TextTranslation) {
  const translations = new Map<HTMLElement, Translation[]>()
  const controlValues = new Map<HTMLElement, ControlValue>()
  const renderResults = new Map<HTMLElement, PageRender>()
  let settings: Preferences | undefined
  let controller: AbortController | undefined
  const pending = new Map<HTMLElement | Document, AbortController>()
  const requests = new Map<string, SharedRequest>()
  let reconnectAttempts = new WeakMap<HTMLElement | Document, { source: string; count: number }>()
  const reconnectTimers = new Set<number>()
  let silentFailure = false
  let consecutiveFailures = 0
  let failureSince: number | undefined
  let concurrency = TEXT_TRANSLATION_CONCURRENCY
  let error: string | undefined
  let frame = 0
  let discoveryDirty = true
  let orderDirty = true
  let scrollPort: HTMLElement | null = null
  let scrollTimer = 0
  let prioritizeSettledViewport = false
  let blocks = new Map<HTMLElement, Text[]>()
  let controls = new Set<HTMLElement>()
  let queue: HTMLElement[] = []
  let failures = new WeakMap<HTMLElement, string>()
  let failedTitle: string | undefined
  let lastScroll = window.scrollY
  let scrollingDown = true
  let title: { source: string; result: string } | undefined
  let hovered: HTMLElement | null = null
  let hoverOnly = false
  const hover = (event: PointerEvent) => {
    if (!settings?.hoverTranslation || !settings.shortcutHover || !siteEnabled(settings, location.href)) return
    const modifiers = (settings.shortcutHover ?? 'Alt').toLowerCase().split('+')
    if (event.altKey !== modifiers.includes('alt') || event.ctrlKey !== modifiers.includes('ctrl') || event.metaKey !== modifiers.includes('meta') || event.shiftKey !== modifiers.includes('shift')) return
    const target = event.target
    const block = target instanceof HTMLElement
      ? controlLabel(target) ? target : manpageParagraph(target) ?? candidateOwner(target, settings.pageScope).block
      : null
    if (block) { hovered = block; if (!controller) start(block); else { orderDirty = true; schedule() } }
  }
  const siteRule = () => settings?.siteRules?.find(rule => rule.host === location.hostname || rule.host === location.origin)
  const matches = (node: HTMLElement, selector: string | undefined) => {
    if (!selector?.trim()) return false
    try { return Boolean(node.closest(selector)) } catch { return false }
  }
  const ownsArtifact = (node: Node) => node instanceof HTMLElement &&
    (node.hasAttribute('data-nola-translation') || node.hasAttribute('data-nola-loading') || node.matches('template[data-nola-original]'))
  const observer = new MutationObserver(records => {
    if (records.every(record => {
      if (record.type === 'childList') return [...record.addedNodes, ...record.removedNodes].every(ownsArtifact)
      const input = record.target
      if (ownsArtifact(input)) return true
      if (!(input instanceof HTMLInputElement) || !['name', 'type', 'value', 'placeholder'].includes(record.attributeName ?? '')) return false
      const current = controlValues.get(input)
      if (current && record.attributeName === current.attribute && current.applied === input.getAttribute(current.attribute)) return true
      if (record.attributeName === 'placeholder') return false
      return !current && !pending.has(input) && !isValueButton(input)
    })) return
    discoveryDirty = true
    schedule()
  })
  const refreshOrder = (event: Event) => {
    if (event.type === 'resize') {
      for (const [block, entries] of translations) {
        const annotation = entries[0]?.annotation
        if (annotation) alignManpageTranslation(block, annotation)
      }
    }
    orderDirty = true
    if (!hoverOnly && event.type === 'scroll') {
      const port = event.target instanceof HTMLElement && event.target !== document.scrollingElement ? event.target : null
      const position = port?.scrollTop ?? window.scrollY
      if (port === scrollPort && position !== lastScroll) scrollingDown = position > lastScroll
      else if (port !== scrollPort) scrollingDown = true
      lastScroll = position
      scrollPort = port
      window.clearTimeout(scrollTimer)
      scrollTimer = window.setTimeout(() => {
        scrollTimer = 0
        prioritizeSettledViewport = orderDirty = true
        schedule()
      }, SCROLL_SETTLE_MS)
      return
    }
    schedule()
  }

  const restore = (entries: Translation[]): void => {
    const annotations = new Set<HTMLElement>()
    for (const { annotation, slot } of entries) {
      if (annotation) {
        if (!annotations.has(annotation)) removeAnnotation(annotation)
        annotations.add(annotation)
      } else if (slot) unwrapSlot(slot)
    }
  }
  const stop = () => {
    controller?.abort(); controller = undefined
    observer.disconnect()
    window.removeEventListener('scroll', refreshOrder, true)
    window.removeEventListener('resize', refreshOrder)
    cancelAnimationFrame(frame); frame = 0
    window.clearTimeout(scrollTimer); scrollTimer = 0
    prioritizeSettledViewport = false
    for (const timer of reconnectTimers) clearTimeout(timer)
    reconnectTimers.clear()
    reconnectAttempts = new WeakMap()
    silentFailure = false
    consecutiveFailures = 0
    failureSince = undefined
    scrollPort = null
    lastScroll = window.scrollY
    for (const entries of translations.values()) restore(entries)
    translations.clear()
    restoreManpage(document)
    for (const [input, value] of controlValues) restoreControlValue(input, value)
    controlValues.clear()
    renderResults.clear()
    if (title && document.title === title.result) document.title = title.source
    title = undefined
    delete document.documentElement.dataset.nolaSourceTitle; delete document.documentElement.dataset.nolaResultTitle
    window.removeEventListener('pointerover', hover)
    pending.clear()
    requests.clear()
    blocks.clear()
    controls.clear()
    queue = []
    failures = new WeakMap()
    failedTitle = error = undefined
    discoveryDirty = orderDirty = true
  }
  function schedule() {
    if (!controller || frame || scrollTimer || pending.size >= concurrency && !prioritizeSettledViewport) return
    frame = requestAnimationFrame(() => { frame = 0; drain() })
  }

  function dispatch(key: HTMLElement | Document, source: string, task: (signal: AbortSignal) => Promise<void>, onFailure: () => void) {
    const job = new AbortController()
    const signal = AbortSignal.any([controller!.signal, job.signal])
    pending.set(key, job)
    void task(signal).then(() => { if (!signal.aborted) reconnectAttempts.delete(key) }).catch(failure => {
      if (signal.aborted) return
      onFailure()
      const code = failure instanceof Error ? failure.message : 'providerRequestFailed'
      silentFailure = true
      const previous = reconnectAttempts.get(key)
      const count = previous?.source === source ? previous.count + 1 : 1
      reconnectAttempts.set(key, { source, count })
      consecutiveFailures++
      failureSince ??= Date.now()
      if (consecutiveFailures >= 3 && Date.now() - failureSince >= 30_000 && pending.size <= 1 && queue.length === 0) error ??= code
      const session = controller
      const serviceDelay = failure instanceof ProviderRequestError ? failure.retryAfterMs ?? 0 : 0
      const delay = Math.min(2_147_000_000, Math.max(serviceDelay, Math.min(30_000, 500 * 2 ** Math.min(count - 1, 6))))
      const timer = window.setTimeout(() => {
        reconnectTimers.delete(timer)
        if (!session || controller !== session || session.signal.aborted) return
        if (key === document) failedTitle = undefined
        else if (key instanceof HTMLElement) failures.delete(key)
        orderDirty = true
        schedule()
      }, delay)
      reconnectTimers.add(timer)
      job.abort()
    }).finally(() => {
      if (pending.get(key) !== job) return
      pending.delete(key)
      schedule()
    })
  }

  const sourceOf = (nodes: Text[]) => nodes.map(node => node.data).join('')
  const sourceOfBlock = (block: HTMLElement, nodes: Text[]) => nodes.length ? sourceOf(nodes) : controlLabel(block)?.source ?? ''
  const requestText = async (text: string, source: string, target: string, signal: AbortSignal) => {
    signal.throwIfAborted()
    const key = JSON.stringify([text, source, target])
    let request = requests.get(key)
    if (!request) {
      const transport = new AbortController()
      const result = translator.translate(text, source, target, 'web', transport.signal).finally(() => {
        if (requests.get(key)?.controller === transport) requests.delete(key)
      })
      request = { controller: transport, result, users: 0 }
      const session = controller
      void result.then(() => {
        if (session && controller === session && !transport.signal.aborted) { consecutiveFailures = 0; failureSince = undefined; error = undefined }
      }, () => undefined)
      requests.set(key, request)
    }
    const shared = request
    shared.users++
    return new Promise<string>((resolve, reject) => {
      const release = () => {
        signal.removeEventListener('abort', abort)
        shared.users--
      }
      const abort = () => {
        release()
        if (!shared.users && requests.get(key) === shared) {
          requests.delete(key)
          shared.controller.abort()
        }
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      void shared.result.then(resolve, reject).finally(() => {
        if (!signal.aborted) release()
      })
    })
  }
  function discover() {
    prepareManpage(document)
    const currentPage = collectBlocks(document.body, settings?.pageScope ?? 'main')
    blocks = currentPage.blocks
    controls = currentPage.controls
    for (const [input, value] of controlValues) {
      if (blocks.has(input) && input.getAttribute(value.attribute) === value.applied &&
        (!value.annotation || value.annotation.isConnected)) continue
      restoreControlValue(input, value)
      controlValues.delete(input)
    }
    for (const [block, entries] of translations) {
      const current = blocks.get(block) ?? []
      if (current.length !== entries.length || entries.some((entry, index) =>
        current[index] !== entry.node || entry.node.data !== entry.source ||
        (entry.annotation && !entry.annotation.isConnected || entry.slot && !entry.slot.isConnected))) {
        restore(entries)
        translations.delete(block)
        renderResults.delete(block)
      }
    }
    discoveryDirty = false
    orderDirty = true
  }

  function prioritize(preferences: Preferences) {
    const height = window.innerHeight
    const rule = siteRule()
    const main = document.querySelector('main, article, [role=main]')
    const candidates: { block: HTMLElement; band: number; distance: number; deferred: boolean }[] = []
    const portRect = scrollPort?.isConnected ? scrollPort.getBoundingClientRect() : undefined
    const positionOf = (block: HTMLElement) => {
      const { top, bottom } = block.getBoundingClientRect()
      const clip = portRect && scrollPort!.contains(block) ? portRect : undefined
      const start = Math.max(0, clip?.top ?? 0)
      const end = Math.min(height, clip?.bottom ?? height)
      const distance = Math.max(top - end, start - bottom, 0)
      const ahead = scrollingDown ? top >= end : bottom <= start
      const visible = end > start && bottom > start && top < end
      return { band: visible ? 0 : distance <= PREFETCH_MARGIN ? (ahead ? 1 : 2) : 3,
        distance: visible ? Math.max(0, top - start) : distance }
    }
    for (const [block, nodes] of blocks) {
      if (translations.has(block) || controlValues.has(block) || !block.isConnected ||
        hoverOnly && block !== hovered || preferences.pageScope === 'main' && main && !main.contains(block) ||
        matches(block, rule?.excludeSelectors) || rule?.includeSelectors && !matches(block, rule.includeSelectors)) continue
      const source = sourceOfBlock(block, nodes)
      if (!source.trim() || failures.get(block) === source) continue
      if (pending.has(block) && !prioritizeSettledViewport) continue
      const previous = reconnectAttempts.get(block)
      candidates.push({ block, ...positionOf(block), deferred: previous?.source === source && previous.count >= 3 })
    }
    if (prioritizeSettledViewport) {
      let needed = Math.min(concurrency, candidates.filter(item => item.band === 0 && !pending.has(item.block)).length) -
        (concurrency - pending.size)
      const distant = candidates.filter(item => item.band > 0 && pending.has(item.block))
        .sort((a, b) => b.band - a.band || b.distance - a.distance)
      for (const { block } of distant) {
        if (needed <= 0) break
        const job = pending.get(block)!
        pending.delete(block)
        job.abort()
        needed--
      }
      prioritizeSettledViewport = false
    }
    queue = candidates.sort((a, b) => Number(a.deferred) - Number(b.deferred) || a.band - b.band || a.distance - b.distance)
      .filter(item => !pending.has(item.block)).map(item => item.block).reverse()
    orderDirty = false
  }

  function drain() {
    if (!controller || !settings || !document.body || scrollTimer) return
    const preferences = settings
    if (discoveryDirty) discover()
    if (orderDirty) prioritize(preferences)
    while (queue.length && pending.size < concurrency) {
      const block = queue.pop()!
      if (!block.isConnected || translations.has(block) || controlValues.has(block) || pending.has(block)) continue
      const nodes = blocks.get(block)!
      const source = sourceOfBlock(block, nodes)
      dispatch(block, source, signal => translateBlock(block, nodes, preferences, signal), () => failures.set(block, source))
    }
    if (!hoverOnly && pending.size < concurrency && preferences.translateTitle && !pending.has(document) &&
      document.title.trim() && document.title !== title?.result && document.title !== failedTitle) {
      const source = document.title
      dispatch(document, source, async signal => {
        const result = await requestText(source, preferences.sourceLanguage, preferences.pageLanguage, signal)
        if (!signal.aborted && document.title === source) {
          title = { source, result }
          document.documentElement.dataset.nolaSourceTitle = source
          document.documentElement.dataset.nolaResultTitle = result
          document.title = result
        }
      }, () => { failedTitle = source })
    }
  }
  async function translateBlock(block: HTMLElement, nodes: Text[], preferences: Preferences, signal: AbortSignal) {
    const { pageLanguage: target } = preferences
    const originals = nodes.map(node => node.data)
    const label = nodes.length ? undefined : controlLabel(block)
    const text = (label?.source ?? originals.join('')).trim()
    const source = preferences.sourceLanguage
    const detected = source === 'auto' ? await detectBlockLanguage(text) : source
    signal.throwIfAborted()
    const translatable = (text: string) => /\p{L}/u.test(text) && text.length >= (preferences.minTextLength ?? 1) &&
      detected !== target && !preferences.skipLanguages?.includes(detected)
    if (!nodes.length) {
      if (!label) return
      const result = translatable(text) ? await requestText(text, source, target, signal) || label.source : label.source
      if (signal.aborted || !block.isConnected) return
      const current = controlLabel(block)
      if (current?.attribute !== label.attribute || current.source !== label.source) { discoveryDirty = true; return }
      controlValues.set(block, presentControlValue(block, label, result, settings ?? preferences))
      return
    }
    const control = controls.has(block)
    if (!translatable(text)) {
      translations.set(block, nodes.map(node => ({ node, source: node.data })))
      return
    }

    const runs = sourceRuns(block, nodes)
    const manual = manpageParagraph(block) === block
    const sourceTexts = runs.map(run => sourceOf(run.nodes))
    const functionNames = manual ? runs.map(({ wrappers }, index) =>
      /^[a-z_]\w*$/iu.test(sourceTexts[index].trim()) && wrappers.some(wrapper => wrapper.matches('b,strong,i,em')) &&
      sourceTexts[index + 1]?.trimStart().startsWith('(')) : []
    let loading: HTMLElement | undefined
    let loadingTimer: number | undefined
    const clearLoading = () => {
      window.clearTimeout(loadingTimer)
      loading?.remove()
      signal.removeEventListener('abort', clearLoading)
    }
    const scheduleLoading = () => {
      if (loadingTimer !== undefined || control || isLayoutContainer(block) || block.matches(interactive)) return
      loadingTimer = window.setTimeout(() => {
        if (signal.aborted || !block.isConnected) return
        loading = document.createElement('span')
        loading.dataset.nolaLoading = ''
        loading.setAttribute('aria-hidden', 'true')
        loading.style.cssText = manual ? 'display:block' : 'display:inline;'
        const spinner = document.createElement('span')
        spinner.style.cssText = 'display:inline-block;width:0.8em;height:0.8em;margin-inline-start:0.4em;vertical-align:middle;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;opacity:0.6;pointer-events:none'
        loading.append(spinner)
        block.append(loading)
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          spinner.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 900, iterations: Infinity })
        }
      }, hoverOnly ? 0 : 180)
      signal.addEventListener('abort', clearLoading, { once: true })
    }
    const translateRun = async (value: string, index: number) => {
      const signatureEnd = functionNames[index - 1] ? value.match(/^\s*\(\)\s*/u)?.[0] ?? '' : ''
      const sourceText = value.slice(signatureEnd.length)
      const content = manual ? sourceText.trim().replace(/\r?\n\s*/gu, ' ') : sourceText.trim()
      if (runs[index].literal || functionNames[index] || !/\p{L}/u.test(content)) {
        return value
      }
      scheduleLoading()
      const chunks: string[] = []
      let rest = content
      while (rest.length > 4000) {
        const boundary = rest.lastIndexOf(' ', 4000)
        const end = boundary > 2000 ? boundary : 4000
        chunks.push(await requestText(rest.slice(0, end), source, target, signal))
        rest = rest.slice(end).trimStart()
      }
      if (rest) chunks.push(await requestText(rest, source, target, signal))
      return signatureEnd + sourceText.replace(/\S[\s\S]*\S|\S/u, () => chunks.join(' '))
    }
    const results: string[] = []
    let nextRun = 0
    const translateRuns = async () => {
      while (nextRun < sourceTexts.length) {
        signal.throwIfAborted()
        const index = nextRun++
        results[index] = await translateRun(sourceTexts[index], index)
      }
    }
    try {
      await Promise.all(sourceTexts.length > 1 ? [translateRuns(), translateRuns()] : [translateRuns()])
    } finally {
      clearLoading()
    }

    const current = blocks.get(block)
    if (signal.aborted || !block.isConnected) return
    if (!current || current.length !== nodes.length || nodes.some((node, index) =>
      node !== current[index] || node.data !== originals[index] || !block.contains(node) || node.parentElement?.closest(excluded))) {
      orderDirty = true
      return
    }

    const currentRuns = sourceRuns(block, nodes)
    if (currentRuns.length !== sourceTexts.length || currentRuns.some((run, index) => sourceOf(run.nodes) !== sourceTexts[index])) {
      orderDirty = true
      return
    }
    const rendered = { runs: currentRuns, sourceTexts, results, control }
    renderResults.set(block, rendered)
    translations.set(block, present(block, rendered, settings ?? preferences))
  }
  const start = (only?: HTMLElement) => {
    if (!settings || settings.pageProvider === DISABLED_PROVIDER || !siteEnabled(settings, location.href)) return
    hoverOnly = Boolean(only); hovered = only ?? null
    if (controller) {
      if ((error || silentFailure) && !only) {
        error = failedTitle = undefined
        failures = new WeakMap()
        silentFailure = false
      }
      orderDirty = true
      schedule()
      return
    }
    stop()
    controller = new AbortController()
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'class', 'style', 'name', 'type', 'value', 'placeholder', 'translate', 'contenteditable', 'form'] })
    window.addEventListener('pointerover', hover)
    window.addEventListener('scroll', refreshOrder, true)
    window.addEventListener('resize', refreshOrder)
    schedule()
  }
  return {
    start, stop,
    setConcurrency(next: number) { if (next !== concurrency) { concurrency = next; schedule() } },
    hover(event: PointerEvent) { hover(event) },
    state: () => ({ pageActive: Boolean(controller), pageError: error }),
    configure(next: Preferences) {
      const previous = settings
      settings = next
      if (next.pageProvider === DISABLED_PROVIDER || !siteEnabled(next, location.href)) { stop(); return }
      if (controller && previous && (previous.sourceLanguage !== next.sourceLanguage || previous.pageProvider !== next.pageProvider || previous.pagePrompt !== next.pagePrompt || previous.pageLanguage !== next.pageLanguage || previous.pageScope !== next.pageScope || previous.hoverTranslation !== next.hoverTranslation || previous.translateTitle !== next.translateTitle || previous.minTextLength !== next.minTextLength || JSON.stringify(previous.siteRules) !== JSON.stringify(next.siteRules) || JSON.stringify(previous.skipLanguages) !== JSON.stringify(next.skipLanguages))) { stop(); start(); return }
      const displayChanged = previous?.pageDisplay !== next.pageDisplay
      const styleChanged = next.pageDisplay === 'bilingual' && (previous?.pageStyle !== next.pageStyle || previous?.pageCustomCss !== next.pageCustomCss)
      if (controller && previous && (displayChanged || styleChanged)) {
        discover()
        for (const [block, rendered] of renderResults) {
          const entries = translations.get(block)
          if (!entries) continue
          restore(entries)
          translations.set(block, present(block, rendered, next))
        }
        for (const [input, value] of controlValues) {
          restoreControlValue(input, value)
          controlValues.set(input, presentControlValue(input, value, value.result, next))
        }
        schedule()
      }
    },
  }
}

function removeAnnotation(annotation: HTMLElement): void {
  if (annotation.getAttribute('role') === 'tooltip' && /^nola-translation-[\da-f-]+$/i.test(annotation.id)) {
    const anchor = annotation.ownerDocument.querySelector<HTMLElement>(
      `[aria-describedby~="${annotation.id}"],[data-nola-translation-tab-stop="${annotation.id}"]`)
    if (anchor) {
      const remaining = anchor.getAttribute('aria-describedby')?.split(/\s+/).filter(id => id && id !== annotation.id)
      if (remaining?.length) anchor.setAttribute('aria-describedby', remaining.join(' '))
      else anchor.removeAttribute('aria-describedby')
      if (anchor.dataset.nolaTranslationTabStop === annotation.id) {
        if (anchor.tabIndex === 0) anchor.removeAttribute('tabindex')
        delete anchor.dataset.nolaTranslationTabStop
      }
    }
  }
  for (const element of annotationOverrides.get(annotation) ?? []) {
    const override = layoutOverrides.get(element)
    if (!override) continue
    override.owners.delete(annotation)
    if (override.owners.size) continue
    if (override.restoreExact && element.getAttribute('style') === override.applied) {
      if (override.original === null) element.removeAttribute('style')
      else element.setAttribute('style', override.original)
      delete element.dataset.nolaLayout
    } else {
      restoreLayoutValues(element, override.values)
    }
    layoutOverrides.delete(element)
  }
  annotationOverrides.delete(annotation)
  const block = annotation.parentElement
  if (block && annotation.dataset.nolaFlexWrap !== undefined && block.style.getPropertyValue('flex-wrap') === 'wrap' && block.style.getPropertyPriority('flex-wrap') === 'important') {
    const previous = annotation.dataset.nolaFlexWrap
    if (previous) block.style.setProperty('flex-wrap', previous, annotation.dataset.nolaFlexPriority ?? '')
    else block.style.removeProperty('flex-wrap')
  }
  if (block && annotation.dataset.nolaHeight !== undefined && block.style.getPropertyValue('height') === 'auto' && block.style.getPropertyPriority('height') === 'important') {
    const previous = annotation.dataset.nolaHeight
    if (previous) block.style.setProperty('height', previous, annotation.dataset.nolaHeightPriority ?? '')
    else block.style.removeProperty('height')
  }
  annotation.remove()
}

export function restorePageTranslationArtifacts(doc: Document): void {
  for (const input of doc.querySelectorAll<HTMLInputElement>('input[data-nola-control-source][data-nola-control-result]')) {
    const attribute = input.dataset.nolaControlAttribute === 'placeholder' ? 'placeholder' : 'value'
    const applied = input.dataset.nolaControlResult!
    if (attribute === 'placeholder' || isValueButton(input)) {
      restoreControlValue(input, { attribute, source: input.dataset.nolaControlSource!, applied, result: applied })
    } else {
      delete input.dataset.nolaControlSource
      delete input.dataset.nolaControlResult
      delete input.dataset.nolaControlAttribute
    }
  }
  for (const marker of doc.querySelectorAll<HTMLTemplateElement>('template[data-nola-original]')) {
    const node = marker.nextSibling
    if (node?.nodeType === Node.TEXT_NODE && node.textContent === marker.dataset.nolaResult) node.textContent = marker.dataset.nolaOriginal ?? ''
    marker.remove()
  }
  doc.querySelectorAll<HTMLElement>('[data-nola-loading]').forEach(loading => loading.remove())
  doc.querySelectorAll<HTMLElement>('[data-nola-translation]').forEach(annotation => removeAnnotation(annotation))
  doc.querySelectorAll<HTMLElement>('[data-nola-single-slot]').forEach(unwrapSlot)
  doc.querySelectorAll<HTMLElement>('[data-nola-source-line]').forEach(group => group.replaceWith(...group.childNodes))
  restoreManpage(doc, true)
  for (const element of doc.querySelectorAll<HTMLElement>('[data-nola-layout]')) {
    try {
      const stored: unknown = JSON.parse(element.dataset.nolaLayout ?? '[]')
      if (Array.isArray(stored)) restoreLayoutValues(element, stored.filter((entry): entry is LayoutValue =>
        Array.isArray(entry) && entry.length === 3 && Object.hasOwn(layoutProperties, entry[0]) &&
        typeof entry[1] === 'string' && (entry[2] === '' || entry[2] === 'important')))
    } catch { /* Ignore stale page data. */ }
    delete element.dataset.nolaLayout
  }
  const data = doc.documentElement.dataset
  if (data.nolaSourceTitle !== undefined && doc.title === data.nolaResultTitle) doc.title = data.nolaSourceTitle
  delete data.nolaSourceTitle; delete data.nolaResultTitle
}
