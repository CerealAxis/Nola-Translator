import { parseSubtitles, writeSubtitles, subtitleFormats } from '../../../shared/video-subtitles'
import { DocumentUnits, type ParsedDocument, type Values } from './document-units'
import { parseArchive, xmlWriter } from './document-xml'
import { parseRtf } from './document-rtf'

export const isSubtitleFile = (format: string) => subtitleFormats.some(ext => ext === format)

export function splitText(content: string) {
  const chunks: string[] = []
  let start = 0
  while (start < content.length) {
    let end = Math.min(content.length, start + 4000)
    if (end < content.length) {
      const line = content.lastIndexOf('\n', end - 1)
      if (line >= start) end = line + 1
      else if (/[\uD800-\uDBFF]/.test(content[end - 1])) end--
    }
    chunks.push(content.slice(start, end))
    start = end
  }
  return chunks
}

type Encode = (value: string) => string
type Span = (start: number, end: number, content?: string, encode?: Encode) => void
const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

async function markdown(source: string, span: Span) {
  const [{ unified }, { default: remark }, { default: gfm }] = await Promise.all([
    import('unified'), import('remark-parse'), import('remark-gfm'),
  ])
  // Parse the masked copy so formula delimiters cannot turn into Markdown emphasis.
  const front = /^(?:---|\+\+\+)[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\+\+\+|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source)?.[0] ?? ''
  const safe = (part: string) => part.replace(/[^\r\n]/g, '\u0001')
  const masked = safe(front) + source.slice(front.length).replace(
    /\$\$[\s\S]*?\$\$|(?<!\\)\$(?!\s)(?:\\.|[^$\r\n\\])+\$|\\\[[\s\S]*?\\\]|\\\([^\r\n]*?\\\)|\{\{[^\r\n]*?}}|\$\{[^}\r\n]+}|{%[^\r\n]*?%}/g, safe)
  const root = unified().use(remark).use(gfm).parse(masked)
  function visit(node: import('mdast').Nodes) {
    if (node.type === 'text' && node.position) {
      const { start, end } = node.position
      if (start.offset !== undefined && end.offset !== undefined) {
        const raw = masked.slice(start.offset, end.offset)
        for (const run of raw.matchAll(/[^\u0001\r\n]+/g)) {
          const offset = start.offset + run.index
          const value = source.slice(offset, offset + run[0].length)
          if (/^(?:https?:\/\/|mailto:|www\.)\S+$/.test(value.trim())) continue
          span(offset, offset + value.length, value, text => text.replace(/[\\\x60*_[\]<>|~$]/g, '\\$&'))
        }
      }
    }
    if ('children' in node) node.children.forEach(visit)
  }
  visit(root)
}

async function html(source: string, span: Span) {
  const { parse } = await import('parse5')
  const root = parse(source, { sourceCodeLocationInfo: true })
  function visit(node: import('parse5').DefaultTreeAdapterMap['node']) {
    if ('tagName' in node && (/^(script|style|pre|code|noscript|svg|math|template|iframe)$/i.test(node.tagName)
      || node.attrs.some(attr => attr.name === 'translate' && attr.value === 'no'))) return
    if ('value' in node && node.nodeName === '#text' && node.sourceCodeLocation) {
      const { startOffset, endOffset } = node.sourceCodeLocation
      span(startOffset, endOffset, node.value, escapeHtml)
    }
    if ('childNodes' in node) node.childNodes.forEach(visit)
  }
  visit(root)
}

async function yaml(source: string, span: Span) {
  const { parseAllDocuments, visit } = await import('yaml')
  for (const doc of parseAllDocuments(source)) {
    if (doc.errors.length) throw doc.errors[0]
    visit(doc, {
      Scalar(key, node) {
        if (key === 'key' || typeof node.value !== 'string' || !node.range || node.tag) return
        const [start, end] = node.range
        const newline = source.slice(start, end).match(/\r?\n$/)?.[0] ?? ''
        span(start, end, node.value, text => JSON.stringify(text) + newline)
      },
    })
  }
}

export function delimited(source: string, span: Span, separator: string, cell?: (value: string, end: boolean) => void) {
  let pos = 0
  while (pos < source.length) {
    const start = pos
    const quoted = source[start] === '"'
    if (quoted) {
      pos++
      while (pos < source.length) {
        if (source[pos++] !== '"') continue
        if (source[pos] !== '"') break
        pos++
      }
      if (source[pos - 1] !== '"' || pos === start + 1) throw new Error('Unterminated quoted cell')
    } else {
      while (pos < source.length && source[pos] !== separator && !/[\r\n]/.test(source[pos])) pos++
    }
    const value = quoted ? source.slice(start + 1, pos - 1).replaceAll('""', '"') : source.slice(start, pos)
    if (!/^\s*[=+\-@]/.test(value)) {
      span(start, pos, value, translated => {
        const safe = /^\s*[=+\-@]/.test(translated) ? "'" + translated : translated
        return quoted || safe.includes(separator) || /["\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe
      })
    }
    if (pos < source.length && source[pos] !== separator && !/[\r\n]/.test(source[pos])) throw new Error('Invalid delimiter')
    cell?.(value, source[pos] !== separator)
    if (source[pos] === '\r' && source[pos + 1] === '\n') pos++
    pos++
  }
}

function gettext(source: string, span: Span) {
  const string = (body: string) => Array.from(body.matchAll(/"(?:[^"\\]|\\.)*"/g), token => JSON.parse(token[0])).join('')
  let singular = ''
  let plural = ''
  for (const match of source.matchAll(/^(msgid_plural|msgid|msgstr(?:\[\d+\])?)[ \t]+("(?:[^"\\\r\n]|\\.)*"(?:\r?\n[ \t]*"(?:[^"\\\r\n]|\\.)*")*)/gm)) {
    const [, key, body] = match
    if (key === 'msgid') {
      singular = string(body)
      plural = ''
    } else if (key === 'msgid_plural') plural = string(body)
    else if (singular) {
      const start = match.index + match[0].length - body.length
      span(start, start + body.length, key === 'msgstr' || key === 'msgstr[0]' ? singular : plural, JSON.stringify)
    }
  }
}

function tex(source: string, span: Span) {
  const skip = /%[^\r\n]*|\\begin\{(verbatim\*?|lstlisting|minted|equation\*?|align\*?|math|displaymath|tikzpicture)\}[\s\S]*?\\end\{\1\}|\$\$[\s\S]*?\$\$|\$[^$\r\n]*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\\(?:begin|end|label|ref|eqref|cite\w*|url|href|input|include|usepackage|documentclass|includegraphics|bibliography|bibliographystyle|pageref)\*?(?:\[[^\]]*\])*\{[^{}]*\}|\\[a-zA-Z@]+\*?(?:\[[^\]]*\])*|\\.|[{}&~]/g
  let pos = 0
  const encode = (value: string) => value.replace(/[\\{}$%&#_^~]/g, char => {
    if (char === '\\') return '\\textbackslash{}'
    if (char === '^' || char === '~') return '\\' + char + '{}'
    return '\\' + char
  })
  for (const match of source.matchAll(skip)) {
    span(pos, match.index, undefined, encode)
    pos = match.index + match[0].length
  }
  span(pos, source.length, undefined, encode)
}

export async function parseDocument(file: File, format: string, signal: AbortSignal): Promise<ParsedDocument> {
  signal.throwIfAborted()
  if (/^(docx|xlsx|pptx|odt|ods|odp|epub)$/.test(format)) return parseArchive(file, format, signal)
  if (format === 'rtf') return parseRtf(file)
  const bytes = new Uint8Array(await file.arrayBuffer())
  signal.throwIfAborted()
  if (isSubtitleFile(format)) {
    const doc = parseSubtitles(bytes)
    const cues = doc.cues.filter(cue => !cue.protected)
    return {
      chunks: cues.map(cue => cue.source),
      protectedCount: doc.issues.length + doc.cues.length - cues.length,
      exportFile: async (translations, bilingual) => {
        let i = 0
        const rows = doc.cues.map(cue => cue.protected ? cue : { ...cue, target: translations[i++] ?? '' })
        const content = writeSubtitles(doc, rows, bilingual ? 'both' : 'target')
        return new Blob([content], { type: file.type })
      },
    }
  }
  let protectedCount = 0
  let rejectedCount = 0
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? '\uFEFF' : ''
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const blob = (value: string) => new Blob([bom, value], { type: file.type })
  const units = new DocumentUnits()
  if (format === 'xml' || format === 'xlf' || format === 'xliff') {
    const write = xmlWriter(source, format, units)
    return units.finish(async values => blob(write(values)), true)
  }
  const edits: { start: number; end: number; render: (values: Values) => string }[] = []
  const span: Span = (start, end, content = source.slice(start, end), encode = value => value) => {
    if (!content.trim()) return
    const replace = units.lines(content)
    edits.push({ start, end, render: values => {
      const translated = replace(values)
      return translated === undefined ? source.slice(start, end) : encode(translated)
    } })
  }
  switch (format) {
    case 'txt':
      for (const line of source.matchAll(/([^\r\n]*)(?:\r\n|\r|\n|$)/g)) {
        if (line.index === source.length) continue
        if (!line[1].trim()) units.add('')
        else {
          const id = units.add(line[1].trim())
          edits.push({ start: line.index, end: line.index + line[1].length, render: values =>
            line[1].replace(/\S.*\S|\S/u, () => values(id) ?? line[1].trim()) })
        }
      }
      break
    case 'markdown': case 'md': await markdown(source, span); break
    case 'htm': case 'html': await html(source, span); break
    case 'yml': case 'yaml': await yaml(source, span); break
    case 'json':
      JSON.parse(source)
      for (const match of source.matchAll(/"(?:[^"\\]|\\.)*"\s*:?/g)) {
        if (match[0].endsWith(':')) continue
        const token = match[0].trimEnd()
        const raw: string = JSON.parse(token)
        // ICU plurals and selectors contain nested submessages. Keep the complete value intact.
        if (/\{\s*[^,{}]+,\s*(?:plural|select|selectordinal)\s*,/i.test(raw)) {
          protectedCount++
          continue
        }
        const variables = (value: string) => Array.from(value.matchAll(/\{\{[^{}]+}}|\$?\{[^{}]+}|%(?:\d+\$)?[sdif]|\$t\([^)]+\)/g), m => m[0]).sort()
        const expected = variables(raw)
        const replace = units.lines(raw)
        edits.push({ start: match.index, end: match.index + token.length, render: values => {
          const translated = replace(values)
          if (translated === undefined) return token
          const actual = variables(translated)
          const same = JSON.stringify(actual) === JSON.stringify(expected)
          const doubled = translated.startsWith(raw + ' / ') && JSON.stringify(actual) === JSON.stringify([...expected, ...expected].sort())
          if (!same && !doubled) { rejectedCount++; return token }
          return JSON.stringify(translated)
        } })
      }
      break
    case 'csv': case 'tsv': delimited(source, span, format === 'csv' ? ',' : '\t'); break
    case 'po': gettext(source, span); break
    case 'tex': tex(source, span); break
    default: throw new Error('Unsupported document format')
  }
  signal.throwIfAborted()
  edits.sort((a, b) => a.start - b.start)
  const result = units.finish(async values => {
    rejectedCount = 0
    const parts = []
    let pos = 0
    for (const edit of edits) {
      if (edit.start < pos) throw new Error('Overlapping document segments')
      parts.push(source.slice(pos, edit.start), edit.render(values))
      pos = edit.end
    }
    parts.push(source.slice(pos))
    const output = parts.join('')
    if (format === 'json') JSON.parse(output)
    return blob(output)
  }, true)
  return { ...result, protectedCount, rejectedCount: () => rejectedCount }
}
