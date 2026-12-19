interface ScriptEntry {
  source: string
  target?: string
}

interface GameScript {
  engine: string
  entries: ScriptEntry[]
  render: (targets: string[]) => string
}

interface Span {
  start: number
  end: number
  index: number
  quote?: string
}

type AddText = (start: number, raw: string, quote?: string, original?: string) => void

function readRenPy(text: string, add: AddText) {
  let skipIndent = -1
  let translating = false
  let original: string | undefined
  for (const match of text.matchAll(/[^\r\n]+/g)) {
    const line = match[0].trimStart()
    const indent = match[0].length - line.length
    if (!line || line.startsWith('#') && !translating || (skipIndent >= 0 && indent > skipIndent)) continue
    skipIndent = -1
    if (/^(?:(?:init(?:\s+-?\d+)?\s+)?python\b|screen\b|transform\b|style\b|image\b|translate\s+\S+\s+(?:python|style)\b)/.test(line)) {
      skipIndent = indent
      continue
    }
    if (!indent && !line.startsWith('#')) translating = line.startsWith('translate ')
    const comment = line.startsWith('#')
    const statement = comment ? line.slice(1).trimStart() : line
    const previous = original
    original = undefined
    if (comment && !translating) continue
    if (/^(?:style_prefix|style_group|play|queue|voice|show|hide|scene|jump|call|return|pause|define|default|if|elif|while|with|window|extend\s+expression)\b/.test(statement)) continue
    const say = /^((?:[\w.]+(?:\s+[-@\w]+)*\s+)?)(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')\s*(?:(?:if\s+.+)?:|with\s+\w+|id\s+\w+)?\s*(?:#.*)?$/.exec(statement)
    if (!say) continue
    const value = say[2] ?? say[3]
    const speaker = say[1].trim()
    if (comment || speaker === 'old') {
      original = value
      continue
    }
    if (speaker === 'new' && !previous) continue
    add(match.index + indent + say[1].length + 1, value, line[say[1].length], previous)
  }
}

function readKag(text: string, add: AddText) {
  let block = ''
  for (const match of text.matchAll(/[^\r\n]+/g)) {
    const line = match[0]
    if (/^\s*[;*#]/.test(line)) continue
    const command = /^\s*@/.test(line)
    let cursor = 0
    for (const tag of line.matchAll(/\[(?:"[^"]*"|'[^']*'|[^\[\]"'])*\]|^\s*@.*/g)) {
      if (!block && !command) add(match.index + cursor, line.slice(cursor, tag.index))
      cursor = tag.index + tag[0].length
      const name = /^\s*[\[@](\w+)/.exec(tag[0])?.[1].toLowerCase()
      if (block) {
        if (name === block) block = ''
      } else if (name === 'iscript' || name === 'html' || name === 'ignore') {
        block = name === 'iscript' ? 'endscript' : 'end' + name
      } else if (name === 'glink' || name === 'ptext') {
        const label = /\stext\s*=\s*(["'])([^"']+)\1/.exec(tag[0])
        if (label && !/^[&%]/.test(label[2])) {
          add(match.index + tag.index + label.index + label[0].indexOf(label[1]) + 1, label[2], label[1])
        }
      }
    }
    if (!block && !command) add(match.index + cursor, line.slice(cursor))
  }
}

function readChoiceScript(text: string, add: AddText) {
  let skipIndent = -1
  for (const match of text.matchAll(/[^\r\n]+/g)) {
    const line = match[0].trimStart()
    const indent = match[0].length - line.length
    if (!line || (skipIndent >= 0 && indent > skipIndent)) continue
    skipIndent = -1
    if (/^\*(scene_list|stat_chart|achievement|product|comment)\b/i.test(line)) {
      skipIndent = indent
      continue
    }
    const prefix = /^(?:\*(?:if|elseif|selectable_if|hide_reuse|disable_reuse|allow_reuse)\b[^#]*)?#|^\*(?:page_break|title|ending)\s+/i.exec(line)
    if (!prefix && line.startsWith('*')) continue
    const start = prefix?.[0].length ?? 0
    add(match.index + indent + start, line.slice(start))
  }
}

// A scene stores the same localized string in its lookup table and its command.
// Match the two by lcId, leaving labels, conditions and arbitrary JS untouched.
function readVnScene(text: string): GameScript | undefined {
  const body = text.replace(/^\s*(?:GS\.dataCache\[['"]\w+['"]\]\s*=\s*)?/, '').replace(/;\s*$/, '')
  if (!body.startsWith('{') || !body.includes('"localizableStrings"')) return
  let scene
  try {
    scene = JSON.parse(body)?.items
  } catch {
    return
  }
  if (scene?.type !== 'vn.scene' || !Array.isArray(scene.commands) || !scene.localizableStrings) return
  const entries: ScriptEntry[] = []
  const ids = new Map<string, number>()
  const fields = /(?:"lcId"\s*:\s*"(\w+)"\s*,\s*"defaultText"\s*:\s*(?:\{\s*"t"\s*:\s*)?|"(\w+)"\s*:\s*\{\s*"t"\s*:\s*)("(?:\\.|[^"\\])*")/g
  const spans: Span[] = []
  for (const field of text.matchAll(fields)) {
    const id = field[1] ?? field[2]
    const source = scene.localizableStrings[id]?.t
    if (typeof source !== 'string' || !source.trim() || JSON.parse(field[3]) !== source) continue
    let index = ids.get(id)
    if (index === undefined) {
      index = entries.length
      ids.set(id, index)
      entries.push({ source })
    }
    const end = field.index + field[0].length
    spans.push({ start: end - field[3].length, end, index })
  }
  return scriptResult('Visual Novel Maker', text, entries, spans)
}

function sameControls(source: string, target: string) {
  const token = /\\.|(?:[$@]!{0,2})?\{[^{}]*\}|\[[^\[\]]*\]|[\\{}[\]]/g
  return (source.match(token) ?? []).join('\0') === (target.match(token) ?? []).join('\0')
}

function scriptResult(engine: string, text: string, entries: ScriptEntry[], spans: Span[]): GameScript | undefined {
  if (!entries.length) return
  return {
    engine,
    entries,
    render(targets) {
      let result = ''
      let cursor = 0
      for (const { index, start, end, quote } of spans) {
        let value = targets[index]
        const entry = entries[index]
        if (!value?.trim() || value === text.slice(start, end)) continue
        if (value.includes('\0') || !sameControls(entry.source, value)) throw new Error('controls')
        if (engine === 'Visual Novel Maker') {
          if (value === entry.source) continue
          value = JSON.stringify(value)
        } else {
          if (/[\r\n]/.test(value)) throw new Error('controls')
          if (engine === "Ren'Py") {
            value = value.replace(/\\.|["']/g, part => part === quote ? '\\' + part : part)
          } else if (quote ? value.includes(quote) || /^\s*[&%]/.test(value) : /^\s*[*@;#]/.test(value)) {
            throw new Error('controls')
          }
        }
        result += text.slice(cursor, start) + value
        cursor = end
      }
      return result + text.slice(cursor)
    },
  }
}

export function gameScript(path: string, text: string): GameScript | undefined {
  const file = path.replaceAll('\\', '/').toLowerCase()
  if (file.endsWith('.json.js') || file.endsWith('.json')) return readVnScene(text)
  const entries: ScriptEntry[] = []
  const spans: Span[] = []
  const add: AddText = (start, raw, quote, original) => {
    const value = quote ? raw : raw.trim()
    const source = original ?? value
    if (!/[\p{L}\p{N}]/u.test(source) || (!quote && /[\[\]]/.test(source) && file.endsWith('.ks'))) return
    const offset = start + raw.indexOf(value)
    spans.push({ start: offset, end: offset + value.length, quote, index: entries.length })
    entries.push(original && value ? { source, target: value } : { source })
  }
  let engine: string
  if (file.endsWith('.rpy')) {
    engine = "Ren'Py"
    readRenPy(text, add)
  } else if (file.endsWith('.ks')) {
    engine = /(?:\[|@)_?tb_|tyrano/i.test(text) ? 'TyranoBuilder' : 'Kirikiri'
    readKag(text, add)
  } else if (/(?:^|\/)scenes\/[^/]+\.txt$/.test(file)) {
    engine = 'ChoiceScript'
    readChoiceScript(text, add)
  } else return
  return scriptResult(engine, text, entries, spans)
}
