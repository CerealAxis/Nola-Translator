import { DocumentUnits } from './document-units'

const destinations = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'filetbl', 'listtable',
  'listoverridetable', 'generator', 'fldinst', 'xmlnstbl', 'datastore', 'themedata',
  'colorschememapping', 'rsidtbl', 'latentstyles', 'shp', 'nonshppict', 'annotation',
])
const codePages: Record<number, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 65001: 'utf-8' }

function encode(text: string) {
  let result = '{\\uc1 '
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code > 126 || code < 32) result += '\\u' + (code > 32767 ? code - 65536 : code) + '?'
    else result += /[\\{}]/.test(text[i]) ? '\\' + text[i] : text[i]
  }
  return result + '}'
}

export async function parseRtf(file: Blob) {
  // Keep unedited runs (including pictures) as raw bytes, independent of the active code page.
  const bytes = new Uint8Array(await file.arrayBuffer())
  let raw = ''
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
  if (!raw.startsWith('{\\rtf')) throw new Error('Invalid RTF')
  const units = new DocumentUnits()
  const spans: { start: number; end: number; replace: ReturnType<DocumentUnits['lines']> }[] = []
  const preview: string[] = []
  const colors = raw.match(/\{\\colortbl\b([^{}]*)\}/)?.[1].split(';').map(entry => {
    const rgb = entry.match(/\\red(\d+)\s*\\green(\d+)\s*\\blue(\d+)/)
    return rgb ? 'rgb(' + rgb.slice(1).join(',') + ')' : ''
  })
  let state = { color: 0, highlight: 0, bold: false, italic: false, underline: false, size: 0, skip: false, fallback: 1, decoder: new TextDecoder('windows-1252') }
  const stack: typeof state[] = []
  let start = 0
  let text = ''
  let fallback = 0
  let pending: number[] = []
  const decode = () => {
    if (pending.length) text += state.decoder.decode(Uint8Array.from(pending))
    pending = []
  }
  const flush = (end: number) => {
    decode()
    if (text) {
      const span = document.createElement('span')
      span.textContent = text
      span.style.color = colors?.[state.color] ?? ''
      span.style.backgroundColor = colors?.[state.highlight] ?? ''
      if (state.bold) span.style.fontWeight = 'bold'
      if (state.italic) span.style.fontStyle = 'italic'
      if (state.underline) span.style.textDecoration = 'underline'
      if (state.size > 0) span.style.fontSize = state.size / 2 + 'pt'
      preview.push(span.outerHTML)
    }
    if (text.trim()) spans.push({ start, end, replace: units.lines(text) })
    text = ''
    fallback = 0
  }
  const token = /\\([a-zA-Z]+)(-?\d+)? ?|\\'([a-fA-F\d]{2})|\\(.)|[{}]|[^{}\\]+/gy
  while (token.lastIndex < raw.length) {
    const match = token.exec(raw)
    if (!match) throw new Error('Malformed RTF')
    const [value, word, arg, hex, escaped] = match
    if (word === 'u' && !state.skip) {
      decode()
      text += String.fromCharCode(Number(arg) & 0xffff)
      fallback = state.fallback
    } else if (hex || (escaped && /[\\{}~]/.test(escaped))) {
      if (fallback) fallback--
      else if (!state.skip) pending.push(hex ? parseInt(hex, 16) : escaped === '~' ? 160 : escaped.charCodeAt(0))
    } else if (!word && !escaped && value !== '{' && value !== '}') {
      if (!state.skip) {
        for (let i = 0; i < value.length; i++) {
          if (value[i] === '\r' || value[i] === '\n') continue
          if (fallback) fallback--
          else pending.push(value.charCodeAt(i))
        }
      }
    } else {
      flush(match.index)
      if (value === '{') stack.push({ ...state })
      else if (value === '}') {
        const parent = stack.pop()
        if (!parent) throw new Error('Unbalanced RTF')
        state = parent
      } else if (escaped === '*' || destinations.has(word)) state.skip = true
      else if (word === 'uc') state.fallback = Number(arg)
      else if (word === 'ansicpg') state.decoder = new TextDecoder(codePages[Number(arg)] ?? 'windows-' + arg)
      else if (word === 'bin') {
        const length = Number(arg)
        if (!Number.isSafeInteger(length) || length < 0 || token.lastIndex + length > raw.length) throw new Error('Invalid RTF binary length')
        token.lastIndex += length
      }
      if (!state.skip) {
        if (word === 'b') state.bold = arg !== '0'
        if (word === 'i') state.italic = arg !== '0'
        if (word === 'ul' || word === 'ulnone') state.underline = word === 'ul' && arg !== '0'
        if (word === 'cf') state.color = Number(arg)
        if (word === 'highlight') state.highlight = Number(arg)
        if (word === 'fs') state.size = Number(arg)
        if (word === 'plain') Object.assign(state, { color: 0, highlight: 0, bold: false, italic: false, underline: false, size: 0 })
        if (word === 'par' || word === 'line') preview.push('<br>')
        if (word === 'tab') preview.push('&#9;')
      }
      start = token.lastIndex
    }
  }
  if (stack.length) throw new Error('Unbalanced RTF')
  const parsed = units.finish(async values => {
    const parts: BlobPart[] = []
    let pos = 0
    for (const span of spans) {
      const value = span.replace(values)
      if (value !== undefined) {
        parts.push(bytes.subarray(pos, span.start), encode(value))
        pos = span.end
      }
    }
    parts.push(bytes.subarray(pos))
    return new Blob(parts, { type: file.type })
  }, true)
  return { ...parsed, html: '<div style="white-space:pre-wrap">' + preview.join('') + '</div>' }
}
