export function gameSrpg(path: string, text: string) {
  if (!/(?:^|[\\/])Script[\\/]constants[\\/]constants-stringtable\.js$/i.test(path)) return
  return stringTable(text)
}

function stringTable(text: string) {
  const table = /^\s*(?:var|let|const)\s+StringTable\s*=\s*\{([\s\S]*?)^[ \t]*\}/m.exec(text)
  if (!table) return

  const entries: { source: string; target?: string }[] = []
  const spans: { start: number; end: number; quote: string }[] = []
  const offset = table.index + table[0].indexOf('{') + 1
  const fields = /\/\*[\s\S]*?\*\/|^[ \t]*\w+[ \t]*:[ \t]*("(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*')[ \t]*,?[ \t]*(?:\/\/.*)?$/gm
  for (const field of table[1].matchAll(fields)) {
    const literal = field[1]
    if (!literal) continue
    const start = offset + field.index + field[0].indexOf(literal) + 1
    // Keep escape sequences, line breaks and format markers in the original file.
    const parts = /\\(?:u[\da-f]{4}|x[\da-f]{2}|.)|%[sdif]?|\{\d+\}|([^\\%{}]+)/gi
    for (const part of literal.slice(1, -1).matchAll(parts)) {
      const source = part[1]?.trim()
      if (!source || !/\p{L}/u.test(source)) continue
      const position = start + part.index + part[1].indexOf(source)
      entries.push({ source })
      spans.push({ start: position, end: position + source.length, quote: literal[0] })
    }
  }
  if (!entries.length) return
  return {
    engine: 'SRPG Studio',
    entries,
    render(targets: string[]) {
      let result = ''
      let cursor = 0
      for (const [index, { start, end, quote }] of spans.entries()) {
        const value = targets[index]
        if (!value?.trim() || value === entries[index].source) continue
        if (/[\0\r\n\u2028\u2029]/.test(value)) throw new Error('controls')
        const escaped = value.replaceAll('\\', '\\\\').replaceAll(quote, '\\' + quote)
        result += text.slice(cursor, start) + escaped
        cursor = end
      }
      return result + text.slice(cursor)
    },
  }
}

// SDTS stores the script list separately from the project data. Only touch
// complete, length-prefixed UTF-16LE strings in that list. Leave the project opaque.
export function gameDts(path: string, bytes: Uint8Array) {
  const base = 168
  if (!/(?:^|[\\/])data\.dts$/i.test(path) || bytes.length < base) return
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (offset: number) => view.getUint32(offset, true)
  if (u32(0) !== 0x53544453 || u32(4) > 1) return
  const project = base + u32(20)
  let pos = base + u32(base - 4)
  if (project > bytes.length || pos + 4 > project) return
  const count = u32(pos)
  if (!count || count * 12 > project - pos - 4) return
  pos += 4

  const entries: { source: string; target?: string }[] = []
  const indices = new Map<string, number>()
  const tables: { start: number; end: number; text: string; translate: (values: string[]) => string }[] = []
  const decoder = new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true })
  function field(binary = false) {
    if (pos + 4 > project) throw new RangeError()
    const size = u32(pos)
    const start = pos + 4
    pos = start + size
    if (pos > project) throw new RangeError()
    if (binary) return bytes.subarray(start, pos)
    if (size < 2 || size % 2 || view.getUint16(pos - 2, true)) throw new RangeError()
    return bytes.subarray(start, pos - 2)
  }

  try {
    for (let i = 0; i < count; i++) {
      const name = decoder.decode(field())
      const start = pos
      const data = field()
      if (!/(?:^|[\\/_-])constants-stringtable\.js$/i.test(name)) continue
      const text = decoder.decode(data)
      if (text.includes('\0')) return
      const table = stringTable(text)
      if (!table) continue
      // Games can override the default dictionary with a second plugin copy.
      const ids = table.entries.map(entry => {
        const prior = indices.get(entry.source)
        if (prior !== undefined) return prior
        const index = entries.length
        entries.push(entry)
        indices.set(entry.source, index)
        return index
      })
      tables.push({ start, end: pos, text, translate: values => table.render(ids.map(id => values[id])) })
    }
    // Some releases append a list of material names and binary blobs here.
    if (pos + 4 <= project) {
      const materials = u32(pos)
      if (materials * 10 > project - pos - 4) return
      pos += 4
      for (let i = 0; i < materials; i++) {
        field()
        field(true)
      }
    }
  } catch {
    return
  }
  if (pos !== project || !entries.length) return
  return {
    engine: 'SRPG Studio',
    entries,
    render(targets: string[]) {
      const edits = tables.map(table => ({ ...table, value: table.translate(targets) }))
        .filter(edit => edit.value !== edit.text)
      if (!edits.length) return bytes
      const delta = edits.reduce((sum, edit) => sum + (edit.value.length - edit.text.length) * 2, 0)
      const result = new Uint8Array(bytes.length + delta)
      const output = new DataView(result.buffer)
      let from = 0
      let to = 0
      for (const { start, end, value } of edits) {
        result.set(bytes.subarray(from, start), to)
        to += start - from
        output.setUint32(to, value.length * 2 + 2, true)
        to += 4
        for (let i = 0; i < value.length; i++) output.setUint16(to + i * 2, value.charCodeAt(i), true)
        to += value.length * 2 + 2
        from = end
      }
      result.set(bytes.subarray(from), to)
      output.setUint32(20, project + delta - base, true)
      return result
    },
  }
}
