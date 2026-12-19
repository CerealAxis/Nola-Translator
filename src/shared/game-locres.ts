const magic = [
  0x0e, 0x14, 0x74, 0x75, 0x67, 0x4a, 0x03, 0xfc,
  0x4a, 0x15, 0x90, 0x9d, 0xc3, 0x37, 0x7f, 0x1b,
]

// Unreal FString lengths include the terminator. Negative counts denote UTF-16 code units.
function encodeString(text: string) {
  if (text.includes('\0')) throw new RangeError('Invalid Unreal text')
  const wide = /[^\x00-\x7f]/.test(text)
  const length = text.length + 1
  const bytes = new Uint8Array(4 + length * (wide ? 2 : 1))
  const view = new DataView(bytes.buffer)
  view.setInt32(0, wide ? -length : length, true)
  for (let i = 0; i < text.length; i++) {
    if (wide) view.setUint16(4 + i * 2, text.charCodeAt(i), true)
    else bytes[4 + i] = text.charCodeAt(i)
  }
  return bytes
}

export function gameLocres(path: string, bytes: Uint8Array) {
  if (!/\.locres$/i.test(path) || bytes.length < 17) return
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tagged = magic.every((byte, i) => bytes[i] === byte)
  const version = tagged ? bytes[16] : 0
  if (version > 3) return
  const entries: Array<{ source: string; target?: string }> = []
  const ranges: Array<{ start: number; end: number }> = []
  const utf16 = new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true })
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let pos = tagged ? 17 : 0
  function number() {
    const value = view.getInt32(pos, true)
    pos += 4
    return value
  }
  function count() {
    const value = number()
    if (value < 0 || value > (bytes.length - pos) / 4) throw new RangeError()
    return value
  }
  function string(include: boolean) {
    const start = pos
    const length = number()
    if (length === 0) return
    const wide = length < 0
    pos += wide ? -length * 2 : length
    if (pos > bytes.length || bytes[pos - 1] || (wide && bytes[pos - 2])) throw new RangeError()
    if (!include) return
    const content = bytes.subarray(start + 4, pos - (wide ? 2 : 1))
    const source = (wide ? utf16 : utf8).decode(content)
    if (!source.trim() || source.includes('\0')) return
    entries.push({ source })
    ranges.push({ start, end: pos })
  }
  function key() {
    if (version >= 2) pos += 4 // namespace or key hash
    string(false)
  }

  try {
    // Legacy resources inline each translation. Newer versions share a trailing string table.
    const table = version ? number() : bytes.length
    if (version && (number() !== 0 || table < pos || table + 4 > bytes.length)) return
    let remaining = version >= 2 ? count() : undefined
    const namespaces = count()
    const slots = version ? view.getInt32(table, true) : 0
    if (slots < 0 || slots > (bytes.length - table) / 4) return
    const references = new Uint32Array(slots)
    for (let n = 0; n < namespaces; n++) {
      key()
      const keys = count()
      if (remaining !== undefined) remaining -= keys
      for (let i = 0; i < keys; i++) {
        key()
        pos += 4 // original source hash
        if (version) {
          const index = number()
          if (index < 0 || index >= references.length) return
          references[index]++
        } else {
          string(true)
        }
      }
    }
    if (pos !== table || remaining) return
    if (version) {
      pos += 4
      for (const refs of references) {
        string(refs > 0)
        if (version >= 2 && number() !== refs) return
      }
    }
    if (pos !== bytes.length || !entries.length) return
  } catch {
    return
  }

  return {
    engine: 'Unreal Engine',
    entries,
    render(targets: string[]) {
      // The table starts after the index. Changing value sizes leaves all references valid.
      const parts: Uint8Array[] = []
      let offset = 0
      ranges.forEach(({ start, end }, i) => {
        const value = targets[i]
        if (!value?.trim() || value === entries[i].source) return
        parts.push(bytes.subarray(offset, start), encodeString(value))
        offset = end
      })
      if (!offset) return bytes
      parts.push(bytes.subarray(offset))
      const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
      let cursor = 0
      for (const part of parts) {
        result.set(part, cursor)
        cursor += part.length
      }
      return result
    },
  }
}
