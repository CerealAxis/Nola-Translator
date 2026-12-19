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
  fileLanguage?: string;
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

function catalogPath(path: string) {
  const extension = path.lastIndexOf('.')
  const parts = path.slice(0, extension).toLowerCase().split(/([\\/.])/)
  for (let i = parts.length - 1; i >= 0; i -= 2) {
    if (parts[i] === 'src') continue
    const language = languageTag(parts[i])
    if (!language) continue
    parts[i] = '*'
    return { language, group: parts.join('') + path.slice(extension).toLowerCase() }
  }
}

// Choose a single source per catalog before loading full files (en.po, en/Game.po, game.en.po).
const unityTable = /(?:^|\/)StreamingAssets\/Localizations?\/[a-z]{2,3}(?:[-_][a-z0-9]{2,4})*\.json$/i

export function isGameCatalog(path: string) {
  return /\.(po|locres)$/i.test(path) || unityTable.test(path)
}

export function selectGameCatalogs(paths: string[], source: string, target: string): Set<string> {
  const from = locale(source)
  const to = locale(target)
  const selected = new Set<string>()
  const groups = new Map<string, { path: string; rank: number }>()
  for (const path of paths) {
    if (!isGameCatalog(path)) continue
    const catalog = catalogPath(path)
    if (!catalog) {
      selected.add(path)
      continue
    }
    const { language, group } = catalog
    if (from !== 'auto' && !matchesLanguage(language, from)) continue
    const preferred = from === 'auto' ? 'en' : from
    const rank = matchesLanguage(language, to) ? 3
      : language === preferred ? 0
      : matchesLanguage(language, preferred) ? 1 : 2
    const previous = groups.get(group)
    if (!previous || rank < previous.rank) groups.set(group, { path, rank })
  }
  for (const { path } of groups.values()) selected.add(path)
  return selected
}

function poLocalization(path: string, text: string, language: string, from: string): Localization | undefined {
  const engine = /X-CreatedBy:\s*LcfTrans|EasyRPG/i.test(text)
    ? 'EasyRPG'
    : /^#\. SourceLocation:|^#\. Key:|^#: \/Game\//m.test(text) || /Content[\\/]Localization[\\/]/i.test(path)
      ? 'Unreal Engine'
      : 'Godot'
  const header = text.match(/^"Language:[ \t]*([\w-]+)\\n"/m)?.[1]
  const fileLanguage = languageTag(header ?? '') || catalogPath(path)?.language
  if (fileLanguage && from !== 'auto' && !matchesLanguage(fileLanguage, from)) return undefined
  const otherLanguage = fileLanguage && !matchesLanguage(fileLanguage, language)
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
      const useValue = value.trim() && (otherLanguage || (!fileLanguage && keyed))
      if (!source.trim() || (!value.trim() && keyed && source.includes('_'))) continue
      entries.push(useValue ? { source: value } : { source, target: value || undefined })
      const end = match.index + match[0].length
      spans.push({ start: end - literal.length, end })
    }
  }
  if (!entries.length) return undefined
  return {
    engine, entries, fileLanguage,
    render: targets => replaceValues(text, spans, index => {
      const target = targets[index]
      if (!target?.trim() || target === entries[index].target) return undefined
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

function csvLocalization(text: string, language: string, from: string): Localization | undefined {
  const separator = text.match(/^[^\r\n,;\t]*([,;\t])/m)?.[1]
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
  const target = findColumn(language)
  const source = from === 'auto'
    ? columns.findIndex(name => name && !matchesLanguage(name, language))
    : findColumn(from)
  // Godot may use a natural-language column as the key. Never overwrite the keys.
  if (target === 0 || source < 0 || source === target) return undefined
  const entries: Entry[] = []
  const indexes: number[] = [-1]
  for (const row of rows) {
    if (row.length !== header.length) return undefined
    const index = row[0].value === '?pluralrule' || !row[source].value.trim() ? -1 : entries.length
    if (index >= 0) entries.push({ source: row[source].value, target: row[target]?.value || undefined })
    indexes.push(index)
  }
  if (!entries.length) return undefined
  return {
    engine: unity ? 'Unity' : 'Godot',
    entries,
    render: (targets, outputLanguage = language) => {
      if (!entries.some((_, i) => targets[i]?.trim())) return text
      const code = locale(outputLanguage)
      const destination = findColumn(code)
      if (!languageTag(code) || destination === 0 || destination === source) throw new Error('gameLanguageColumn')
      const append = destination < 0
      const column = unity ? languageName(code, 'en') + '(' + code + ')' : code.replaceAll('-', '_')
      // Keep the original row identities. Only locate the output cells at export time.
      const spans: Span[] = []
      for (const row of csvRows(text, separator)) {
        const end = row[row.length - 1].end
        spans.push(append ? { start: end, end } : row[destination])
      }
      return replaceValues(text, spans, i => {
        const index = indexes[i]
        const value = append && i === 0 ? column : targets[index]
        if (!value?.trim()) return append ? separator : undefined
        if (!append && destination === target && value === entries[index].target) return undefined
        const quote = text[spans[i].start] === '"' || value.includes(separator) || /["\r\n]/.test(value)
        return (append ? separator : '') + (quote ? '"' + value.replaceAll('"', '""') + '"' : value)
      })
    },
  }
}

export function gameLocalization(
  path: string,
  text: string,
  language: string,
  sourceLanguage = 'auto',
): Localization | undefined {
  const source = locale(sourceLanguage)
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
  if (/\.po$/i.test(path)) return poLocalization(path, text, locale(language), source)
  if (/\.(?:csv|tsv)$/i.test(path)) return csvLocalization(text, locale(language), source)
  return undefined
}
