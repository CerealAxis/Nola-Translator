import { gameLocalization } from './game-localization'
import { LANGUAGE_CODES, normalizeLanguage } from './languages'

interface TextPart {
  engine: string;
  entries: Array<{ source: string; target?: string }>;
  render(targets: string[], language?: string): string;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const localeName = /^(?:(?:locali[sz]ation|locali[sz]edText|strings|lang(?:uage)?|translations?)[._-])?([a-z]{2,3}(?:[-_][a-z]{2,4})?)$/i

function unityLocale(name: string) {
  const tag = localeName.exec(name.replace(/\.json$/i, ''))?.[1]
  return tag && LANGUAGE_CODES.includes(normalizeLanguage(tag.split(/[-_]/)[0])) ? tag : undefined
}

const database = /^(?:item|weapon|armor|characterActor|enemy)$/i
const languageTable = /^(?:locali[sz]ation|strings|lang(?:uage)?s?|translations?|dialogues?|messages?|texts?)(?:[._ -]|$)/i
const jsonString = /"(?:[^"\\]|\\.)*"(\s*:)?/g
const resource = /^(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[a-f0-9]{32}|[a-z]+:\/\/\S+|[a-z0-9.-]*[_/\\][\w./\\-]*|.*\.(?:png|jpe?g|gif|wav|mp3|ogg|prefab|asset|ttf|otf|json|xml|dll|lua|cs))$/i

function jsonPart(name: string, text: string): TextPart | undefined {
  const table = languageTable.test(name) || unityLocale(name)
  if (!table && !database.test(name) && !text.includes('"eventCommands"')) return
  // Parse value offsets instead of serializing the database again, which can round 64-bit IDs.
  const literals = new Map<string, string>()
  const data: unknown = JSON.parse(text.replace(jsonString, (raw, colon, start) => {
    if (colon) return raw
    literals.set(String(start), JSON.parse(raw))
    return JSON.stringify(String(start))
  }))
  const entries: TextPart['entries'] = []
  const indexes = new Map<string, number>()
  let engine = 'Unity'
  function add(row: Record<string, unknown> | unknown[], key: string | number) {
    const offset: unknown = Reflect.get(row, key)
    if (typeof offset !== 'string' || indexes.has(offset)) return
    const value = literals.get(offset)
    if (!value || !/\p{L}/u.test(value) || value.includes('\0') || resource.test(value.trim())) return
    indexes.set(offset, entries.length)
    entries.push({ source: value })
  }

  // Unite stores each dialogue line as a separate command, and each answer on its own branch.
  if (record(data) && Array.isArray(data.eventCommands) && typeof data.id === 'string' &&
    typeof data.page === 'number' && typeof data.type === 'number') {
    engine = 'RPG Maker Unite'
    for (const event of data.eventCommands) {
      if (!record(event) || !Array.isArray(event.parameters)) continue
      if (event.code === 401 || event.code === 405) add(event.parameters, 0)
      if (event.code === 402) add(event.parameters, 2)
      if (event.code === 101 && !literals.get(event.parameters[9])) add(event.parameters, 6)
    }
  } else if (database.test(name) && Array.isArray(data)) {
    engine = 'RPG Maker Unite'
    for (const row of data) {
      if (!record(row)) continue
      if (/^enemy$/i.test(name) && 'battlerHue' in row && 'dropItems' in row) {
        add(row, 'name')
      } else if (record(row.basic)) {
        if (/^characterActor$/i.test(name) && 'classId' in row.basic) {
          for (const key of ['name', 'secondName', 'profile']) add(row.basic, key)
        } else if ('iconId' in row.basic && 'price' in row.basic) {
          add(row.basic, 'name')
          add(row.basic, 'description')
        }
      }
    }
  } else if (table) {
    const rows = record(data) ? [data.items, data.Items, data.entries, data.messages, data.dialogues, data.lines].find(Array.isArray) ?? data : data
    function localized(row: Record<string, unknown>, dictionary: boolean) {
      for (const [key, value] of Object.entries(row)) {
        if (/^(?:locale|languageCode|lang|font|version|id|key|path|file|icon|url)$/i.test(key)) continue
        if (record(value)) {
          const byLanguage = !!unityLocale(key)
          if (byLanguage || Object.keys(value).some(unityLocale)) localized(value, byLanguage)
        } else if (dictionary || unityLocale(key) || /^(?:value|text|line)$/i.test(key)) {
          add(row, key)
        }
      }
    }
    if (Array.isArray(rows)) {
      rows.forEach((row, i) => record(row) ? localized(row, false) : add(rows, i))
    } else if (record(rows)) {
      localized(rows, true)
    }
  }
  if (!entries.length) return
  return {
    engine, entries,
    render(targets) {
      return text.replace(jsonString, (raw, _, start) => {
        const index = indexes.get(String(start))
        if (index === undefined) return raw
        const target = targets[index]
        return target?.trim() && target !== entries[index].source ? JSON.stringify(target) : raw
      })
    },
  }
}

function prose(name: string, text: string): TextPart | undefined {
  if (!/^(?:dialog(?:ue)?s?|story|chapter|intro|messages?|prologue|epilogue|tutorial|subtitles?|credits|texts?)(?:[._ -]|\d|$)/i.test(name)) return
  if (/[{}=]|^[ \t]*(?:[#;@*<[\]]|\/\/|--|%YAML|\w+(?:\.\w+)*\s*\(|(?:using|function|return|import|class|local|var|const|def)\s)/m.test(text)) return
  const entries: TextPart['entries'] = []
  const parts = text.split(/(\r?\n|\r)/)
  const positions: number[] = []
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i].trim()
    if (!/\p{L}/u.test(line) || resource.test(line)) continue
    entries.push({ source: line })
    positions.push(i)
  }
  if (!entries.length) return
  return {
    engine: 'Unity',
    entries,
    render(targets) {
      const result = [...parts]
      positions.forEach((pos, i) => {
        if (targets[i]?.trim()) result[pos] = parts[pos].replace(entries[i].source, () => targets[i])
      })
      return result.join('')
    },
  }
}

export function unityText(name: string, text: string, target: string) {
  if (!text || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) return
  const base = name.replace(/\.(?:txt|json|csv|tsv|po)$/i, '')
  if (/^\s*[\[{]/.test(text)) return jsonPart(base, text)
  if (/^msgid /m.test(text)) return gameLocalization(base + '.po', text, target)
  if (/^(?:keys?|id|"key")?[,;\t]/i.test(text)) {
    return gameLocalization(base + '.csv', text, target)
  }
  return prose(base, text)
}
