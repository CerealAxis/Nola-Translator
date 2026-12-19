interface StringRange {
  start: number;
  content: number;
  end: number;
}

type Value = number | string | boolean | StringRange | Value[] | undefined

function packedLength(size: number) {
  if (size < 123) return Uint8Array.of(size ? size + 5 : 0)
  const length = Math.ceil((32 - Math.clz32(size)) / 8)
  const result = new Uint8Array(length + 1)
  result[0] = length
  for (let i = 0; i < length; i++) result[i + 1] = size >>> (i * 8)
  return result
}

export function gameRgss(path: string, bytes: Uint8Array) {
  const extension = /(?:^|[\\/])(?:map\d+|commonevents|troops)\.(rxdata|rvdata2?)$/i
    .exec(path)?.[1].toLowerCase()
  if (!extension || bytes[0] !== 4 || bytes[1] !== 8) return
  const xp = extension === 'rxdata'
  const engine = xp ? 'RPG Maker XP' : extension === 'rvdata' ? 'RPG Maker VX' : 'RPG Maker VX Ace'
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const entries: Array<{ source: string; target?: string }> = []
  const ranges: Array<StringRange & { index: number }> = []
  const symbols: string[] = []
  const choices = new Map<number, Array<number | undefined>>()
  let pos = 2
  let objectCount = 0
  let valueCount = 0

  function add(value: Value, index = entries.length) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    if (value.start < (ranges.at(-1)?.end ?? 0)) throw new RangeError()
    const source = decoder.decode(bytes.subarray(value.content, value.end))
    if (!source.trim()) return
    if (index === entries.length) entries.push({ source })
    if (entries[index]?.source !== source) return
    ranges.push({ ...value, index })
    return index
  }

  function command(code: Value, indent: Value, params: Value) {
    if (!Array.isArray(params) || typeof indent !== 'number') return
    // XP stores the first line in 101. VX and Ace use it for the face asset.
    if ((xp && code === 101) || code === 401 || code === 405) add(params[0])
    if (code === 102 && Array.isArray(params[0])) {
      choices.set(indent, params[0].map(value => add(value)))
    }
    if (code === 402 && typeof params[0] === 'number') {
      const index = choices.get(indent)?.[params[0]]
      if (index !== undefined) add(params[1], index)
    }
    if (code === 404) choices.delete(indent)
  }

  function byte() {
    if (pos >= bytes.length) throw new RangeError()
    return bytes[pos++]
  }

  function integer() {
    const first = (byte() << 24) >> 24
    if (!first) return 0
    if (Math.abs(first) > 4) return first - Math.sign(first) * 5
    let value = first < 0 ? -1 : 0
    for (let i = 0; i < Math.abs(first); i++) {
      value += (byte() - (first < 0 ? 255 : 0)) * 256 ** i
    }
    return value
  }

  function length() {
    const count = integer()
    if (count < 0 || count > bytes.length - pos) throw new RangeError()
    return count
  }

  function block() {
    const start = pos
    const size = length()
    const content = pos
    pos += size
    return { start, content, end: pos }
  }

  // Parse Marshal 4.8 structurally. User-defined dumps remain opaque byte blocks.
  function read(depth: number): Value {
    // Bound both deeply nested values and flat arrays of tiny objects.
    if (depth > 128 || ++valueCount > 2_000_000) throw new RangeError()
    const tag = String.fromCharCode(byte())
    const next = () => read(depth + 1)
    if (tag === '0') return
    if (tag === 'T' || tag === 'F') return tag === 'T'
    if (tag === 'i') return integer()
    if (tag === ':') {
      const { content, end } = block()
      const name = decoder.decode(bytes.subarray(content, end))
      symbols.push(name)
      return name
    }
    if (tag === ';') {
      const name = symbols[integer()]
      if (name === undefined) throw new RangeError()
      return name
    }
    if (tag === '@') {
      const index = integer()
      if (index < 0 || index >= objectCount) throw new RangeError()
      return
    }
    if (tag === 'I') {
      const value = next()
      let utf8 = true
      for (let i = length(); i > 0; i--) {
        const key = next()
        const flag = next()
        if ((key === 'E' && flag !== true) || key === 'encoding') utf8 = false
      }
      return utf8 ? value : undefined
    }

    objectCount++
    if (tag === '"') return block()
    if (tag === 'f' || tag === 'u') {
      if (tag === 'u') next()
      block()
      return
    }
    if (tag === '[') {
      const items: Value[] = []
      for (let i = length(); i > 0; i--) items.push(next())
      return items
    }
    if (tag === '{' || tag === '}') {
      for (let i = length(); i > 0; i--) {
        next()
        next()
      }
      if (tag === '}') next()
      return
    }
    if (tag === 'o') {
      const name = next()
      let code: Value
      let indent: Value
      let params: Value
      for (let i = length(); i > 0; i--) {
        const key = next()
        const value = next()
        if (key === '@code') code = value
        if (key === '@indent') indent = value
        if (key === '@parameters') params = value
      }
      if (name === 'RPG::EventCommand') command(code, indent, params)
      return
    }
    throw new TypeError()
  }

  try {
    read(0)
  } catch {
    return
  }
  if (pos !== bytes.length || !entries.length) return

  return {
    engine,
    entries,
    render(targets: string[]) {
      // Replace length-prefixed strings in place in the stream order, preserving link indices.
      const encoder = new TextEncoder()
      const parts: Uint8Array[] = []
      let start = 0
      for (const range of ranges) {
        const target = targets[range.index]
        if (!target?.trim() || target === entries[range.index].source) continue
        const encoded = encoder.encode(target)
        parts.push(bytes.subarray(start, range.start), packedLength(encoded.length), encoded)
        start = range.end
      }
      if (!start) return bytes
      parts.push(bytes.subarray(start))
      const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
      let offset = 0
      for (const part of parts) {
        output.set(part, offset)
        offset += part.length
      }
      return output
    },
  }
}
