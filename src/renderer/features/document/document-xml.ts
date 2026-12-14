import type { Entry } from '@zip.js/zip.js'
import { DocumentUnits, type Values } from './document-units'

export function xmlDocument(source: string) {
  if (/<!ENTITY/i.test(source)) throw new Error('Unsupported XML entities')
  const doc = new DOMParser().parseFromString(source, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid document XML')
  return doc
}

function elements(node: Document | Element, name: string) {
  return Array.from(node.getElementsByTagNameNS('*', name))
}

function attribute(node: Element, name: string) {
  return Array.from(node.attributes).find(item => item.localName === name)?.value
}

type Apply = (values: Values) => (() => void) | undefined

// OpenDocument styles can be shared with untranslated cells. Derive a style
// for each affected sequence and keep the original style intact.
function openDocumentWrap(doc: Document) {
  const styles = elements(doc, 'automatic-styles')[0]
  const styleNs = doc.documentElement.lookupNamespaceURI('style')
  if (!styles || !styleNs) return
  const named = new Map(elements(styles, 'style').map(el => [el.getAttributeNS(styleNs, 'name'), el]))
  const cache = new Map<string, string>()
  return (node: Element, cell: boolean) => {
    const ns = node.namespaceURI
    const original = node.getAttributeNS(ns, 'style-name')
    const family = cell ? 'table-cell' : 'graphic'
    const key = family + ':' + (original ?? '')
    let name = cache.get(key)
    if (!name) {
      const base = original && named.get(original)
      const style = base ? base.cloneNode(true) as Element : doc.createElementNS(styleNs, 'style:style')
      name = 'NolaWrap' + cache.size
      while (named.has(name)) name += '_'
      style.setAttributeNS(styleNs, 'style:name', name)
      style.setAttributeNS(styleNs, 'style:family', family)
      if (!base && original) style.setAttributeNS(styleNs, 'style:parent-style-name', original)
      const tag = family + '-properties'
      const props = elements(style, tag)[0] ?? doc.createElementNS(styleNs, 'style:' + tag)
      if (!props.parentElement) style.prepend(props)
      props.setAttributeNS('urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0', 'fo:wrap-option', 'wrap')
      if (cell) props.setAttributeNS(styleNs, 'style:shrink-to-fit', 'false')
      else {
        props.setAttributeNS(ns, 'draw:fit-to-size', 'false')
        props.setAttributeNS(ns, 'draw:auto-grow-height', 'true')
      }
      styles.append(style)
      cache.set(key, name)
    }
    const attr = (cell ? 'table' : 'draw') + ':style-name'
    node.setAttributeNS(ns, attr, name)
    return () => {
      if (original === null) node.removeAttributeNS(ns, 'style-name')
      else node.setAttributeNS(ns, attr, original)
    }
  }
}

// Replace only the layout properties of runs that received a translation.
function wrapOfficeText(element: Element, format: string) {
  if (format !== 'pptx' && format !== 'docx') return
  const undo: (() => void)[] = []
  const remove = (node: Element) => {
    const parent = node.parentNode!
    const next = node.nextSibling
    node.remove()
    undo.unshift(() => parent.insertBefore(node, next))
  }
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent.localName === 'txBody') {
      const body = elements(parent, 'bodyPr')[0]
      if (!body) break
      if (body.getAttribute('wrap') === 'square' && !elements(body, 'normAutofit').length) break
      const copy = body.cloneNode(true) as Element
      copy.setAttribute('wrap', 'square')
      for (const fit of elements(copy, 'normAutofit')) {
        fit.replaceWith(copy.ownerDocument.createElementNS(fit.namespaceURI, fit.prefix ? fit.prefix + ':spAutoFit' : 'spAutoFit'))
      }
      body.replaceWith(copy)
      undo.unshift(() => copy.replaceWith(body))
      break
    }
    if (parent.localName === 'r') {
      for (const fit of elements(parent, 'fitText')) remove(fit)
      if (format === 'docx') {
        const props = elements(parent, 'rPr')[0]
        if (props) for (const prop of Array.from(props.children)) {
          if (prop.localName === 'w') remove(prop)
        }
      }
    }
    if (parent.localName === 'tc' && format === 'docx') {
      const props = elements(parent, 'tcPr')[0]
      if (props) for (const prop of Array.from(props.children)) {
        if (prop.localName === 'noWrap' || prop.localName === 'tcFitText') remove(prop)
      }
      break
    }
  }
  if (undo.length) return () => undo.forEach(restore => restore())
}

function collectText(root: Element, units: DocumentUnits, format: string, wrap?: ReturnType<typeof openDocumentWrap>): Apply {
  const changes: Apply[] = []
  function walk(element: Element) {
    const name = element.localName
    if (element.getAttribute('translate') === 'no' ||
      /^(script|style|code|pre|math|svg|noscript|ph|bpt|ept|it|data|binary-data|instrText|del)$/i.test(name)) return
    if (format === 'ods' && name === 'table-cell' &&
      (attribute(element, 'formula') || ![undefined, 'string'].includes(attribute(element, 'value-type')))) return
    const firstChange = changes.length
    for (const child of element.childNodes) {
      if (child instanceof Element) {
        walk(child)
        continue
      }
      if (!(child instanceof Text) || !child.data.trim()) continue
      if (/^(docx|xlsx|pptx)$/.test(format) && name !== 't') continue
      if (/^od[stp]$/.test(format) && !/^(p|h|span|a|ruby-base)$/.test(name)) continue
      const original = child.data
      const replace = units.lines(original)
      changes.push(values => {
        const value = replace(values)
        if (value === undefined) return
        child.data = value
        const restoreLayout = wrapOfficeText(element, format)
        return () => {
          restoreLayout?.()
          child.data = original
        }
      })
    }
    if (wrap && (name === 'table-cell' || name === 'frame') && changes.length > firstChange) {
      const nested = changes.splice(firstChange)
      changes.push(values => {
        const restores = nested.map(apply => apply(values)).filter(fn => fn !== undefined)
        if (!restores.length) return
        const reset = wrap(element, name === 'table-cell')
        return () => {
          reset()
          restores.reverse().forEach(restore => restore())
        }
      })
    }
  }
  walk(root)
  return values => {
    const restores = changes.map(apply => apply(values)).filter(fn => fn !== undefined)
    if (restores.length) return () => restores.reverse().forEach(restore => restore())
  }
}

function xliff(doc: Document, units: DocumentUnits) {
  const changes: Apply[] = []
  for (const source of elements(doc, 'source')) {
    const parent = source.parentElement
    if (!parent || !['trans-unit', 'segment'].includes(parent.localName) || source.closest('[translate="no"]')) continue
    const existing = Array.from(parent.children).find(node => node.localName === 'target')
    const target = doc.createElementNS(source.namespaceURI, source.prefix ? source.prefix + ':target' : 'target')
    for (const attr of Array.from(existing?.attributes ?? [])) target.setAttributeNS(attr.namespaceURI, attr.name, attr.value)
    for (const child of source.childNodes) target.appendChild(child.cloneNode(true))
    const apply = collectText(target, units, 'xliff')
    changes.push(values => {
      const restore = apply(values)
      if (!restore) return
      if (existing) existing.replaceWith(target)
      else source.after(target)
      return () => {
        if (existing) target.replaceWith(existing)
        else target.remove()
        restore()
      }
    })
  }
  return changes
}

function wrappedStyles(styles: Document) {
  const formats = elements(styles, 'cellXfs')[0]
  const cache = new Map<number, string>()
  return (index: number) => {
    const cached = cache.get(index)
    if (cached) return cached
    const original = formats?.children[index]
    if (!original) return
    const copy = original.cloneNode(true) as Element
    const alignment = elements(copy, 'alignment')[0] ??
      styles.createElementNS(copy.namespaceURI, copy.prefix ? copy.prefix + ':alignment' : 'alignment')
    if (!alignment.parentNode) copy.prepend(alignment)
    alignment.setAttribute('wrapText', '1')
    alignment.removeAttribute('shrinkToFit')
    copy.setAttribute('applyAlignment', '1')
    const id = String(formats.children.length)
    formats.append(copy)
    formats.setAttribute('count', String(formats.children.length))
    cache.set(index, id)
    return id
  }
}

type WrapStyle = ReturnType<typeof wrappedStyles>

function sheet(doc: Document, units: DocumentUnits, shared: Element[], wrapStyle?: WrapStyle) {
  const changes: Apply[] = []
  for (const cell of elements(doc, 'c')) {
    const type = cell.getAttribute('t')
    if (elements(cell, 'f').length || !['s', 'inlineStr', 'str'].includes(type ?? '')) continue
    const add = (apply: Apply) => changes.push(values => {
      const restore = apply(values)
      if (!restore || !wrapStyle) return restore
      const old = cell.getAttribute('s')
      const wrapped = wrapStyle(Number(old))
      if (!wrapped) return restore
      cell.setAttribute('s', wrapped)
      const row = cell.parentElement
      const custom = row?.getAttribute('customHeight')
      const height = row?.getAttribute('ht')
      row?.removeAttribute('customHeight')
      row?.removeAttribute('ht')
      return () => {
        if (height) row?.setAttribute('ht', height)
        if (custom) row?.setAttribute('customHeight', custom)
        if (old === null) cell.removeAttribute('s')
        else cell.setAttribute('s', old)
        restore()
      }
    })
    if (type === 'inlineStr') {
      add(collectText(cell, units, 'xlsx'))
      continue
    }
    const value = elements(cell, 'v')[0]
    if (!value) continue
    if (type === 'str') {
      add(collectText(value, units, 'xml'))
      continue
    }
    // Shared strings may also be referenced by sheets excluded from the user's page range.
    const entry = shared[Number(value.textContent)]
    if (!entry) continue
    const inline = doc.createElementNS(cell.namespaceURI, cell.prefix ? cell.prefix + ':is' : 'is')
    for (const child of entry.childNodes) inline.appendChild(doc.importNode(child, true))
    const apply = collectText(inline, units, 'xlsx')
    add(values => {
      const restore = apply(values)
      if (!restore) return
      value.replaceWith(inline)
      cell.setAttribute('t', 'inlineStr')
      return () => {
        cell.setAttribute('t', 's')
        inline.replaceWith(value)
        restore()
      }
    })
  }
  return changes
}

export function xmlWriter(source: string, format: string, units: DocumentUnits, shared: Element[] = [], wrapStyle?: WrapStyle) {
  const doc = xmlDocument(source)
  const wrap = /^od[stp]$/.test(format) ? openDocumentWrap(doc) : undefined
  const pages = format === 'ods' ? elements(doc, 'table') : format === 'odp' ? elements(doc, 'page') : [doc.documentElement]
  const changes = format === 'xlsx' ? sheet(doc, units, shared, wrapStyle)
    : format === 'xlf' || format === 'xliff' ? xliff(doc, units)
    : pages.map((page, index) => {
      if (index) units.nextPage()
      return collectText(page, units, format, wrap)
    })
  const declaration = source.match(/^<\?xml\b.*?\?>/s)?.[0] ?? ''
  return (values: Values) => {
    const undo = changes.map(apply => apply(values)).filter(fn => fn !== undefined)
    if (!undo.length) return source
    try {
      const xml = new XMLSerializer().serializeToString(doc)
      return xml.startsWith('<?xml ') ? xml : declaration + xml
    } finally {
      undo.forEach(restore => restore())
    }
  }
}

const members: Record<string, RegExp> = {
  docx: /^word\/(document|header\d+|footer\d+|footnotes|endnotes)\.xml$/,
  xlsx: /^xl\/worksheets\/sheet\d+\.xml$/,
  pptx: /^ppt\/slides\/slide\d+\.xml$/,
  epub: /\.x?html$/i,
}

export function resolveMember(manifest: string, target: string) {
  return decodeURIComponent(new URL(target, 'file:///' + manifest).pathname.slice(1))
}

export async function orderedParts(entries: Entry[], format: string, read: (path: string) => Promise<Document | undefined>) {
  const match = members[format] ?? /^content\.xml$/
  const parts = entries.filter(entry => !entry.directory && match.test(entry.filename))
  parts.sort((a, b) => a.filename.localeCompare(b.filename, 'en', { numeric: true }))
  const order: string[] = []
  if (format === 'epub') {
    const container = await read('META-INF/container.xml')
    const path = container && elements(container, 'rootfile')[0]?.getAttribute('full-path')
    const book = path && await read(path)
    if (book && path) {
      const items = new Map(elements(book, 'item').map(item => [item.getAttribute('id'), item.getAttribute('href')]))
      for (const ref of elements(book, 'itemref')) {
        const href = items.get(ref.getAttribute('idref'))
        if (href) order.push(resolveMember(path, href))
      }
    }
  } else if (format === 'xlsx' || format === 'pptx') {
    const [folder, name, tag] = format === 'xlsx' ? ['xl', 'workbook.xml', 'sheet'] : ['ppt', 'presentation.xml', 'sldId']
    const path = folder + '/' + name
    const book = await read(path)
    const rels = await read(folder + '/_rels/' + name + '.rels')
    if (book && rels) {
      const targets = new Map(elements(rels, 'Relationship').map(rel => [rel.getAttribute('Id'), rel.getAttribute('Target')]))
      for (const item of elements(book, tag)) {
        const id = Array.from(item.attributes).find(attr => attr.prefix && attr.localName === 'id')?.value
        const target = id && targets.get(id)
        if (target) order.push(resolveMember(path, target))
      }
    }
  }
  const rank = new Map(order.map((path, i) => [path, i]))
  return parts.sort((a, b) => (rank.get(a.filename) ?? order.length) - (rank.get(b.filename) ?? order.length))
}

export async function parseArchive(file: File, format: string, signal: AbortSignal) {
  if (['docx', 'xlsx', 'pptx'].includes(format)) {
    // Encrypted OOXML and legacy Office files use a compound container instead of ZIP.
    const header = new DataView(await file.slice(0, 8).arrayBuffer())
    if (header.byteLength === 8 && header.getBigUint64(0) === 0xd0cf11e0a1b11ae1n) {
      throw new Error('OFFICE_COMPOUND_FILE')
    }
  }
  const { BlobReader, BlobWriter, ZipReader, ZipWriter, TextReader, TextWriter } = await import('@zip.js/zip.js')
  const units = new DocumentUnits()
  const archive = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  const writers = new Map<string, (values: Values) => string>()
  let styles: Document | undefined
  try {
    const entries = await archive.getEntries()
    const byName = new Map(entries.map(entry => [entry.filename, entry]))
    let remaining = 32 * 1024 * 1024
    const read = async (entry: Entry) => {
      signal.throwIfAborted()
      remaining -= entry.uncompressedSize
      if (entry.directory || entry.encrypted || remaining < 0) throw new Error('Encrypted or oversized document')
      return entry.getData(new TextWriter(), { signal })
    }
    const metadata = async (path: string) => {
      const entry = byName.get(path)
      if (entry) return xmlDocument(await read(entry))
    }
    if (format === 'xlsx') styles = await metadata('xl/styles.xml')
    const wrapStyle = styles && wrappedStyles(styles)
    const sharedStrings = format === 'xlsx' && await metadata('xl/sharedStrings.xml')
    const shared = sharedStrings ? elements(sharedStrings, 'si') : []
    for (const entry of await orderedParts(entries, format, metadata)) {
      const xml = await read(entry)
      if (writers.size) units.nextPage()
      writers.set(entry.filename, xmlWriter(xml, format, units, shared, wrapStyle))
    }
  } finally {
    await archive.close()
  }
  return units.finish(async values => {
    // Worksheet writes allocate wrapped styles. Finish them before serializing styles.xml.
    const sheets = new Map<string, string>()
    if (styles) {
      for (const [path, write] of writers) sheets.set(path, write(values))
      sheets.set('xl/styles.xml', new XMLSerializer().serializeToString(styles))
    }
    const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false })
    const writer = new ZipWriter(new BlobWriter(file.type), { useWebWorkers: false })
    try {
      for (const entry of await reader.getEntries()) {
        signal.throwIfAborted()
        const name = entry.filename
        const write = writers.get(name)
        if (entry.directory) await writer.add(name, undefined, { directory: true })
        else if (sheets.has(name) || write) await writer.add(name, new TextReader(sheets.get(name) ?? write!(values)), { signal })
        else {
          const data = await entry.getData(new BlobWriter(), { passThrough: true, signal })
          await writer.add(name, new BlobReader(data), {
            signal, passThrough: true, compressionMethod: entry.compressionMethod,
            uncompressedSize: entry.uncompressedSize, signature: entry.signature,
            dataDescriptor: false,
          })
        }
      }
      return await writer.close()
    } finally {
      await reader.close()
    }
  }, format === 'docx' || format === 'odt')
}
