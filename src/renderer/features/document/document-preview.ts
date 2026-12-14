import { orderedParts, resolveMember, xmlDocument } from './document-xml'
import { delimited } from './document-text'
import { parseRtf } from './document-rtf'
import cjk from '@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf?url'
import regular from '@expo-google-fonts/arimo/400Regular/Arimo_400Regular.ttf?url'

export type PreviewPage = { html: string; width: number; height: number; fixed?: boolean }

function flow(html: string, width = 720, height = width * Math.SQRT2): PreviewPage {
  return { html, width, height }
}

function escape(value: string) {
  const node = document.createElement('span')
  node.textContent = value
  return node.innerHTML
}

const fontCache = new Map<string, Promise<Uint8Array>>()

function fontBytes(url: string) {
  let bytes = fontCache.get(url)
  if (!bytes) {
    bytes = fetch(url).then(async response => {
      if (!response.ok) throw new Error('DOCUMENT_FONT_UNAVAILABLE')
      return new Uint8Array(await response.arrayBuffer())
    }).catch(error => {
      fontCache.delete(url)
      throw error
    })
    fontCache.set(url, bytes)
  }
  return bytes
}

async function office(file: Blob, format: string) {
  const { Ream } = await import('reamkit')
  const doc = Ream.parse(new Uint8Array(await file.arrayBuffer()))
  const decode = new TextDecoder()
  if (format === 'xlsx') {
    const template = document.createElement('template')
    template.innerHTML = decode.decode(await doc.convert('html'))
    return Array.from(template.content.querySelectorAll('section.sheet'), sheet => {
      const table = sheet.querySelector('table')
      const points = parseFloat(table?.style.width ?? '') || 0
      const width = Math.max(480, points * (96 / 72) / 0.9)
      for (const cell of sheet.querySelectorAll('td, th')) {
        if (!(cell instanceof HTMLElement)) continue
        cell.style.whiteSpace = 'pre-wrap'
        cell.style.overflowWrap = 'anywhere'
        cell.style.overflow = 'visible'
      }
      return flow(sheet.outerHTML, width, 640)
    })
  }
  // Supply the actual glyph advances before line breaking, including full-width CJK text.
  const svg = xmlDocument(decode.decode(await doc.convert('svg', {
    fontProviders: [{
      id: 'bundled',
      async resolve({ script, bold, italic }) {
        if (bold || italic || (script && !['sc', 'jp', 'kr'].includes(script))) return { kind: 'none' }
        return { kind: 'bytes', providerId: 'bundled', faceName: script ? 'Noto Sans SC' : 'Arimo',
          bytes: await fontBytes(script ? cjk : regular) }
      },
    }],
  })))
  const defs = new Map(Array.from(svg.querySelectorAll('defs > [id]'), el => ['#' + el.id, el]))
  return Array.from(svg.querySelectorAll('svg > g[data-page]'), page => {
    const width = Number(page.firstElementChild?.getAttribute('width'))
    const height = Number(page.firstElementChild?.getAttribute('height'))
    const used = new Set<string>()
    // Keep system fallback glyphs at their natural aspect ratio.
    for (const text of page.querySelectorAll('text[fill-opacity="0"]')) {
      const groups: Element[] = []
      let group = text.previousElementSibling
      while (group?.localName === 'g' && group.firstElementChild?.localName === 'use') {
        groups.push(group)
        group = group.previousElementSibling
      }
      if (!groups.some(item => item.querySelector('use[href$="-0"]'))) continue
      text.setAttribute('fill', groups[0].getAttribute('fill') ?? 'black')
      if (groups[0].hasAttribute('stroke')) text.setAttribute('font-weight', 'bold')
      text.setAttribute('font-family', 'sans-serif')
      text.removeAttribute('textLength')
      text.removeAttribute('lengthAdjust')
      text.removeAttribute('fill-opacity')
      groups.forEach(item => item.remove())
    }
    for (const use of page.querySelectorAll('use')) used.add(use.getAttribute('href') ?? '')
    const paths = Array.from(used, ref => defs.get(ref)?.outerHTML).join('')
    const html = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 ' + width + ' ' + height +
      '"><defs>' + paths + '</defs>' + page.innerHTML + '</svg>'
    return { html, width, height, fixed: true }
  })
}

function table(source: string, separator: string) {
  const rows: string[][] = [[]]
  delimited(source, () => {}, separator, (value, end) => {
    rows.at(-1)!.push('<td>' + escape(value) + '</td>')
    if (end) rows.push([])
  })
  return '<table>' + rows.filter(row => row.length).map(row => '<tr>' + row.join('') + '</tr>').join('') + '</table>'
}

export async function previewPages(file: Blob, format: string, signal: AbortSignal): Promise<PreviewPage[]> {
  signal.throwIfAborted()
  if (['docx', 'xlsx', 'pptx'].includes(format)) return office(file, format)
  if (['epub', 'odt', 'ods', 'odp'].includes(format)) return book(file, format, signal)
  if (format === 'rtf') return [flow((await parseRtf(file)).html)]
  const source = (await file.text()).replace(/^\uFEFF/, '')
  if (format === 'html' || format === 'htm') return [flow(source)]
  if (format === 'md' || format === 'markdown') {
    const { marked } = await import('marked')
    return [flow(await marked.parse(source))]
  }
  if (format === 'csv' || format === 'tsv') return [flow('<style>td{white-space:pre-wrap}table{width:100%}</style>' + table(source, format === 'csv' ? ',' : '\t'), 640, 640)]
  return [flow('<pre>' + escape(source) + '</pre>')]
}

async function book(file: Blob, format: string, signal: AbortSignal) {
  const { BlobReader, ZipReader, TextWriter, Data64URIWriter } = await import('@zip.js/zip.js')
  const zip = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  try {
    const entries = await zip.getEntries()
    const byName = new Map(entries.map(entry => [entry.filename, entry]))
    let remaining = 48 * 1024 * 1024
    async function resource(path: string, image = false) {
      signal.throwIfAborted()
      const entry = byName.get(path)
      if (!entry || entry.directory || entry.encrypted || entry.uncompressedSize > remaining) return ''
      remaining -= entry.uncompressedSize
      if (!image) return entry.getData(new TextWriter(), { signal })
      const type = path.match(/\.(png|jpe?g|gif|webp|svg)$/i)?.[1]?.toLowerCase()
      if (!type) return ''
      return entry.getData(new Data64URIWriter('image/' + (type === 'svg' ? 'svg+xml' : type)), { signal })
    }
    if (format !== 'epub') {
      const content = xmlDocument(await resource('content.xml'))
      const styles = await resource('styles.xml')
      for (const image of content.getElementsByTagNameNS('*', 'image')) {
        const href = image.getAttribute('xlink:href')
        if (href) image.setAttribute('src', await resource(resolveMember('content.xml', href), true))
      }
      return openDocument(content, styles ? xmlDocument(styles) : content, format)
    }
    const parts = await orderedParts(entries, format, async path => {
      const xml = await resource(path)
      return xml ? xmlDocument(xml) : undefined
    })
    const pages: PreviewPage[] = []
    for (const part of parts) {
      const chapter = xmlDocument(await resource(part.filename))
      for (const el of chapter.querySelectorAll('img[src],image,link[rel="stylesheet"]')) {
        const ref = el.getAttribute('src') ?? el.getAttribute('href') ?? el.getAttribute('xlink:href')
        if (!ref || /^(?:\w+:|\/\/)/.test(ref)) continue
        const path = resolveMember(part.filename, ref)
        if (el.localName === 'link') {
          const style = chapter.createElement('style')
          style.textContent = await resource(path)
          el.replaceWith(style)
        } else el.setAttribute(el.localName === 'image' ? 'href' : 'src', await resource(path, true))
      }
      pages.push(flow(chapter.documentElement.outerHTML))
    }
    return pages
  } finally {
    await zip.close()
  }
}

function openDocument(doc: Document, styles: Document, format: string) {
  const named = new Map<string, Element>()
  for (const source of [styles, doc]) {
    for (const style of source.getElementsByTagNameNS('*', 'style')) named.set(style.getAttribute('style:name') ?? '', style)
  }
  const tags: Record<string, string> = {
    p: 'p', h: 'h2', span: 'span', list: 'ul', 'list-item': 'li', table: 'table', 'table-row': 'tr',
    'table-cell': 'td', 'line-break': 'br', frame: 'div', image: 'img', 'text-box': 'div',
  }
  const properties = /^(font-(family|size|style|weight)|color|background-color|text-align|line-height|margin|padding|border|width|height|column-width|row-height|fill-color|vertical-align)(-(top|left|right|bottom))?$/
  function render(node: Node): string {
    if (node instanceof Text) return escape(node.data)
    if (!(node instanceof Element)) return ''
    const name = node.localName
    if (['annotation', 'notes', 'tracked-changes', 'forms', 'covered-table-cell'].includes(name)) return ''
    if (name === 's') return '&nbsp;'.repeat(Math.min(256, Number(node.getAttribute('text:c')) || 1))
    const children = Array.from(node.childNodes, render).join('')
    const tag = tags[name]
    if (!tag) return children
    const el = document.createElement(tag)
    const refs = Array.from(node.attributes).filter(attr => attr.localName === 'style-name').map(attr => attr.value)
    const chain = new Set<Element>()
    for (const ref of refs) {
      let style = named.get(ref)
      while (style && !chain.has(style)) {
        chain.add(style)
        style = named.get(style.getAttribute('style:parent-style-name') ?? '')
      }
    }
    for (const source of [...Array.from(chain).reverse().flatMap(style => Array.from(style.children)), node]) {
      for (const attr of source.attributes) {
        if (!properties.test(attr.localName)) continue
        const prop = attr.localName.replace('fill-color', 'background-color').replace(/^(row|column)-/, '')
        el.style.setProperty(prop, attr.value)
      }
    }
    if (name === 'frame' && format === 'odp') {
      el.style.position = 'absolute'
      el.style.left = node.getAttribute('svg:x') ?? ''
      el.style.top = node.getAttribute('svg:y') ?? ''
    }
    if (name === 'image') el.setAttribute('src', node.getAttribute('src') ?? '')
    if (name === 'table-cell') {
      el.setAttribute('colspan', node.getAttribute('table:number-columns-spanned') ?? '1')
      el.setAttribute('rowspan', node.getAttribute('table:number-rows-spanned') ?? '1')
    }
    const count = name === 'table-cell' ? Math.min(128, Number(node.getAttribute('table:number-columns-repeated')) || 1) : 1
    const html = el.outerHTML.replace('</' + tag + '>', () => children + '</' + tag + '>')
    return html.repeat(children ? 1 : count)
  }
  const name = format === 'ods' ? 'spreadsheet' : format === 'odp' ? 'presentation' : 'text'
  const body = doc.getElementsByTagNameNS('*', 'body')[0]
  const root = Array.from(body.children).find(child => child.localName === name)!
  if (format === 'odt') return [flow(render(root))]
  const layout = styles.getElementsByTagNameNS('*', 'page-layout-properties')[0]
  function pixels(attr: string, fallback: number) {
    const length = layout?.getAttribute('fo:page-' + attr) ?? ''
    const units: Record<string, number> = { cm: 96 / 2.54, mm: 96 / 25.4, in: 96, pt: 96 / 72, px: 1 }
    return parseFloat(length) * units[length.slice(-2)] || fallback
  }
  return Array.from(root.children).filter(node => node.localName === (format === 'ods' ? 'table' : 'page'))
    .map(node => format === 'ods' ? flow(render(node), 640, 640)
      : { html: render(node), width: pixels('width', 960), height: pixels('height', 540), fixed: true })
}

// Never grant imported markup script execution, navigation or external resources.
export function previewMarkup(page: PreviewPage) {
  const template = document.createElement('template')
  template.innerHTML = page.html
  for (const el of template.content.querySelectorAll('script,iframe,object,embed,base,meta,link,form,foreignObject,animate,set')) el.remove()
  for (const el of template.content.querySelectorAll('a,area')) {
    el.removeAttribute('href')
    el.removeAttribute('xlink:href')
  }
  const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"
  const css = 'html{overflow-x:auto;overflow-y:hidden;background:white;color:black}body{margin:0;display:flow-root;overflow-wrap:anywhere}' +
    'body>svg{display:block}img{max-width:100%;height:auto}table{border-collapse:collapse}' +
    'td,th{border:1px solid lightgray;padding:.3em .55em}td p{margin:0}' +
    'p,li,td,th,pre,div,span{overflow-wrap:anywhere}pre{white-space:pre-wrap!important}' +
    (page.fixed ? '' : 'body{padding:5%}pre{margin:0}')
  return '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy +
    '"><style>' + css + '</style><body>' + template.innerHTML + '</body>'
}
