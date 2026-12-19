const textNodes = new Set([
  'Label', 'Label3D', 'RichTextLabel', 'Button', 'CheckBox', 'CheckButton', 'LinkButton',
  'MenuButton', 'OptionButton',
])

export function isGameSceneText(type: string, property: string, source: string) {
  const label = property === 'text' && textNodes.has(type)
  const hint = property === 'placeholder_text' && (type === 'LineEdit' || type === 'TextEdit')
  if (!label && !hint && !(type && property === 'tooltip_text')) return false
  // Godot looks up all-caps tokens (including keys without underscores) in translation tables.
  return /\p{L}/u.test(source) && !/^(?:res:\/\/|user:\/\/|[A-Z0-9_.-]+$)/.test(source)
}

export function gameAgm(path: string, text: string) {
  if (!/\.tscn$/i.test(path) || !/^\uFEFF?\[gd_scene\b/.test(text)) return
  if (/(?:^|[\\/])(?:addons|debug|\.godot|AGMaker[\\/]templates)[\\/]/i.test(path)) return

  const entries: Array<{ source: string; target?: string }> = []
  const spans: Array<{ start: number; end: number }> = []
  // Consume whole quoted properties, including multiline scripts, before looking for another node.
  const fields = /^\[([^\r\n]+)\]|^([\w/]+)[ \t]*=[ \t]*("(?:[^"\\]|\\.)*")/gm
  let type = ''
  for (const field of text.matchAll(fields)) {
    const [, section, key, literal] = field
    if (section) {
      type = section.startsWith('node ') ? section.match(/ type="(\w+)"/)?.[1] ?? '' : ''
      continue
    }
    if (!type || !key.endsWith('text')) continue
    let source: string
    try {
      source = JSON.parse(literal.replace(/\r?\n/g, '\\n').replaceAll('\t', '\\t'))
    } catch {
      continue
    }
    if (!isGameSceneText(type, key, source)) continue
    const end = field.index + field[0].length
    entries.push({ source })
    spans.push({ start: end - literal.length, end })
  }
  if (!entries.length) return
  return {
    engine: /res:\/\/AGMaker\/|type="BaseSettings"/.test(text) ? 'ACTION GAME MAKER' : 'Godot',
    entries,
    render(targets: string[]) {
      let result = ''
      let cursor = 0
      for (const [index, { start, end }] of spans.entries()) {
        const target = targets[index]
        if (!target?.trim() || target === entries[index].source) continue
        const newline = text.slice(start, end).match(/\r?\n/)?.[0]
        const literal = newline
          ? '"' + target.split(/\r?\n/).map(line => JSON.stringify(line).slice(1, -1)).join(newline) + '"'
          : JSON.stringify(target)
        result += text.slice(cursor, start) + literal
        cursor = end
      }
      return result + text.slice(cursor)
    },
  }
}
