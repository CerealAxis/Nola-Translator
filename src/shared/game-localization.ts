import { LANGUAGE_CODES, languageName, normalizeLanguage } from './languages'

interface Entry {
  source: string;
  target?: string;
}

interface Span {
  start: number;
  end: number;
}

interface Cell extends Span {
  value: string;
}

interface Localization {
  engine: string;
  entries: Entry[];
  render: (targets: string[], language?: string) => string;
}

// Edit only the values. Comments, identifiers, whitespace and line endings stay verbatim.
function replaceValues(text: string, spans: Span[], value: (index: number) => string | undefined) {
  const chunks: string[] = []
  let offset = 0
  spans.forEach(({ start, end }, index) => {
    const replacement = value(index)
    if (replacement === undefined) return
    chunks.push(text.slice(offset, start), replacement)
    offset = end
  })
  return chunks.join('') + text.slice(offset)
}

function locale(code: string) {
  const tag = code.trim().replaceAll('_', '-').toLowerCase().replace(/^nb-/, 'no-')
  return normalizeLanguage(tag.replace(/^(zh-(?:hant|hans))-.+$/, '$1'))
}

function matchesLanguage(tag: string, requested: string) {
  if (tag === requested) return true
  if (tag.startsWith('zh') || requested.startsWith('zh')) return false
  return tag.startsWith(requested + '-') || requested.startsWith(tag + '-')
}

function languageTag(name: string) {
  const code = locale(name)
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,4})*$/i.test(code)) return ''
  const base = code.split('-')[0]
  return LANGUAGE_CODES.includes(base) || languageName(base, 'en') !== base ? code : ''
}

const unityTable = /(?:^|\/)StreamingAssets\/Localizations?\/[a-z]{2,3}(?:[-_][a-z0-9]{2,4})*\.json$/i

function poLocalization(path: string, text: string): Localization | undefined {
  const engine = /X-CreatedBy:\s*LcfTrans|EasyRPG/i.test(text)
    ? 'EasyRPG'
    : /^#\. SourceLocation:|^#\. Key:|^#: \/Game\//m.test(text) || /Content[\\/]Localization[\\/]/i.test(path)
      ? 'Unreal Engine'
      : 'Godot'
  const entries: Entry[] = []
  const spans: Span[] = []
  const fields = /^\uFEFF?(msgid|msgid_plural|msgstr(?:\[(\d+)\])?)[ \t]+("[^\r\n]*(?:\r?\n[ \t]*"[^\r\n]*)*)/gm
  let id = ''
  let plural = ''
  for (const match of text.matchAll(fields)) {
    const [, key, index, literal] = match
    let value: string
    try {
      value = literal.split('\n').map(line => JSON.parse(line)).join('')
    } catch {
      return undefined
    }
    if (key === 'msgid') {
      id = value
      plural = ''
    } else if (key === 'msgid_plural') {
      plural = value
    } else if (id.trim()) {
      const source = Number(index) > 0 ? plural : id
      // Some games use stable keys as msgid and store even the original language in msgstr.
      const keyed = /^[A-Z0-9_.-]+$/.test(source) && /[A-Z]/.test(source)
      if (!source.trim() || (!value.trim() && keyed && source.includes('_'))) continue
      entries.push({ source: value.trim() ? value : source })
      const end = match.index + match[0].length
      spans.push({ start: end - literal.length, end })
    }
  }
  if (!entries.length) return undefined
  return {
    engine, entries,
    render: targets => replaceValues(text, spans, index => {
      const target = targets[index]
      if (!target?.trim() || target === entries[index].source) return undefined
      return JSON.stringify(target)
    }),
  }
}

function* csvRows(text: string, separator: string): Generator<Cell[]> {
  const field = new RegExp(
    '(?:"((?:[^"]|"")*)"|([^"\\r\\n' + separator + ']*))(' + separator + '|\\r?\\n|$)', 'y',
  )
  let row: Cell[] = []
  field.lastIndex = text.startsWith('\uFEFF') ? 1 : 0
  while (field.lastIndex <= text.length) {
    const match = field.exec(text)
    if (!match) {
      yield []
      return
    }
    const [, quoted, plain, delimiter] = match
    const value = quoted === undefined ? plain : quoted.replaceAll('""', '"')
    row.push({ start: match.index, end: field.lastIndex - delimiter.length, value })
    if (delimiter === separator) continue
    if (row.length > 1 || value.trim()) yield row
    if (!delimiter) break
    row = []
  }
}

function csvLocalization(text: string, language: string): Localization | undefined {
  const separator = text.match(/^[^\r\n,;\t]*([,;\t])/m)?.[1] ?? ''
  if (!separator) return undefined
  const rows = csvRows(text, separator)
  const first = rows.next()
  if (first.done || first.value.length < 2) return undefined
  const header = first.value.map(cell => cell.value.trim())
  const unity = header.some(name => /\([a-z]{2,3}(?:[-_]\w+)*\)$/i.test(name))
    || (/^key$/i.test(header[0]) && /^(?:Id|ID)$/.test(header[1]))
  const columns = header.map((name, i) => {
    if (unity && /^(?:key|id)$/i.test(name)) return ''
    if (!i && /^id$/i.test(name)) return ''
    return languageTag(name.match(/\(([^()]+)\)$/)?.[1] ?? name)
  })
  if (!languageTag(language)) return undefined
  if (!/^(?:keys?|id|)$/i.test(header[0]) && columns.filter(Boolean).length < 2) return undefined
  const findColumn = (code: string) => columns.includes(code)
    ? columns.indexOf(code)
    : columns.findIndex(name => matchesLanguage(name, code))
  // Column zero is a lookup key even when it contains natural-language text.
  const entries: Entry[] = []
  const indexes = new Map<number, number>()
  for (const row of rows) {
    if (row.length !== header.length) return undefined
    if (row[0].value === '?pluralrule') continue
    const start = entries.length
    for (let i = 1; i < row.length; i++) {
      if (!columns[i] || !row[i].value.trim()) continue
      indexes.set(row[i].start, entries.length)
      entries.push({ source: row[i].value })
    }
    if (start === entries.length && columns[0] && row[0].value.trim()) {
      indexes.set(row[0].start, entries.length)
      entries.push({ source: row[0].value })
    }
  }
  if (!entries.length) return undefined
  return {
    engine: unity ? 'Unity' : 'Godot',
    entries,
    render: (targets, outputLanguage = language) => {
      if (!targets.some(value => value?.trim())) return text
      const code = locale(outputLanguage)
      const destination = findColumn(code)
      if (!languageTag(code)) throw new Error('gameLanguageColumn')
      const column = unity ? languageName(code, 'en') + '(' + code + ')' : code.replaceAll('-', '_')
      const spans: Span[] = []
      const values: string[] = []
      function put(cell: Span, value: string, append = false) {
        const quote = text[cell.start] === '"' || value.includes(separator) || /["\r\n]/.test(value)
        spans.push(cell)
        values.push((append ? separator : '') + (quote ? '"' + value.replaceAll('"', '""') + '"' : value))
      }
      let heading = true
      for (const row of csvRows(text, separator)) {
        const translations = row.map(cell => {
          const index = indexes.get(cell.start)
          return index === undefined ? undefined : targets[index]
        })
        const fallback = translations.find(value => value?.trim()) ?? ''
        for (let i = 1; i < row.length; i++) {
          const value = i === destination && !row[i].value.trim() ? fallback : translations[i]
          if (value?.trim() && value !== row[i].value) put(row[i], value)
        }
        if (destination < 0) {
          const end = row[row.length - 1].end
          put({ start: end, end }, heading ? column : fallback, true)
        }
        heading = false
      }
      return replaceValues(text, spans, i => values[i])
    },
  }
}

export function gameLocalization(
  path: string,
  text: string,
  language: string,
): Localization | undefined {
  if (unityTable.test(path)) {
    const data = JSON.parse(text)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    const keys = Object.keys(data).filter(key => typeof data[key] === 'string' && /\p{L}/u.test(data[key]))
    if (!keys.length) return
    return {
      engine: 'Unity',
      entries: keys.map(key => ({ source: data[key] })),
      render(targets) {
        const result = { ...data }
        keys.forEach((key, i) => {
          if (targets[i]?.trim()) result[key] = targets[i]
        })
        return JSON.stringify(result, null, 2)
      },
    }
  }
  if (/\.po$/i.test(path)) return poLocalization(path, text)
  if (/\.(?:csv|tsv)$/i.test(path)) return csvLocalization(text, locale(language))
  return undefined
}
