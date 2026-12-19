const maxBody = 32 * 1024 * 1024

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

// WOLF stores a single raw LZ4 block after the uncompressed and stored sizes.
function unpack(bytes: Uint8Array) {
  const size = view(bytes).getUint32(0, true)
  if (size > maxBody || view(bytes).getUint32(4, true) !== bytes.length - 8) throw new RangeError()
  const data = new Uint8Array(size)
  let pos = 8
  let out = 0
  function length(n: number) {
    if (n === 15) {
      while (bytes[pos] === 255) {
        n += 255
        pos++
      }
      if (pos >= bytes.length) throw new RangeError()
      n += bytes[pos++]
    }
    return n
  }
  while (pos < bytes.length) {
    const token = bytes[pos++]
    const literals = length(token >> 4)
    if (pos + literals > bytes.length) throw new RangeError()
    data.set(bytes.subarray(pos, pos + literals), out)
    pos += literals
    out += literals
    if (pos === bytes.length) break
    const distance = view(bytes).getUint16(pos, true)
    pos += 2
    const count = length(token & 15) + 4
    if (!distance || distance > out || out + count > size) throw new RangeError()
    for (let i = 0; i < count; i++) data[out + i] = data[out + i - distance]
    out += count
  }
  if (out !== size) throw new RangeError()
  return data
}

// A literal-only LZ4 block keeps the original file version and command layout.
function pack(header: Uint8Array, data: Uint8Array) {
  const extra = data.length < 15 ? 0 : 1 + Math.floor((data.length - 15) / 255)
  const block = new Uint8Array(header.length + 9 + extra + data.length)
  block.set(header)
  view(block).setUint32(header.length, data.length, true)
  view(block).setUint32(header.length + 4, data.length + extra + 1, true)
  const token = header.length + 8
  block[token] = Math.min(15, data.length) << 4
  if (extra) {
    block.fill(255, token + 1, token + extra)
    block[token + extra] = (data.length - 15) % 255
  }
  block.set(data, token + extra + 1)
  return block
}

export function gameWolf(path: string, bytes: Uint8Array, sourceLanguage: string, targetLanguage: string) {
  const map = /\.mps$/i.test(path)
  const title = /(?:^|[\\/])BasicData[\\/]Game\.dat$/i.test(path)
  if (!map && !title && !/(?:^|[\\/])CommonEvent\.dat$/i.test(path)) return
  const header = bytes.subarray(0, map ? 25 : 11)
  const flag = header[map ? 16 : 6]
  if (flag !== 0 && flag !== 0x55) return
  const unicode = flag === 0x55
  // Legacy WOLF uses the game's original code page. Only ASCII transfers across locales.
  if (!unicode && !/^(?:en|es|fr|de|pt|it|nl|id)(?:-|$)/i.test(targetLanguage)) return
  const signature = map ? '\0'.repeat(10) + 'WOLFM\0' : '\0W\0\0OL'
  if (!header.length || !header.slice(0, signature.length).every((b, i) => b === signature.charCodeAt(i))) return
  if (title) {
    if (header[7] !== 70 || header[8] !== 77 || header[9] !== 0 || bytes.length < 20) return
    const data = view(bytes)
    const offset = 18 + data.getUint32(10, true)
    if (offset + 4 > bytes.length || data.getUint32(offset - 4, true) < 1) return
    const size = data.getUint32(offset, true)
    const end = offset + 4 + size
    if (size < 2 || size > 1024 || bytes[end - 1] !== 0) return
    const charset = unicode ? 'utf-8' : sourceLanguage === 'en' ? 'windows-1252' : 'shift-jis'
    const source = new TextDecoder(charset, { fatal: true }).decode(bytes.subarray(offset + 4, end - 1))
    if (!source.trim() || source.includes('\0')) return
    return {
      engine: 'WOLF RPG Editor',
      entries: [{ source }],
      render([target]: string[]) {
        if (!target?.trim() || source === target) return bytes
        if (target.includes('\0') || (!unicode && /[^\x00-\x7f]/.test(target))) throw new RangeError()
        const encoded = new TextEncoder().encode(target + '\0')
        if (encoded.length > 1024) throw new RangeError()
        const result = new Uint8Array(bytes.length + encoded.length - size)
        result.set(bytes.subarray(0, offset))
        view(result).setUint32(offset, encoded.length, true)
        result.set(encoded, offset + 4)
        result.set(bytes.subarray(end), offset + 4 + encoded.length)
        return result
      },
    }
  }
  if (!map && (header[7] !== 70 || header[8] !== 67 || header[9] !== 0)) return
  if (map && (header.length !== 25 || header[17] || header[18] || header[19])) return
  const version = map ? view(header).getUint32(20, true) : header[10]
  if (map ? ![100, 103].includes(version) : ![0x8f, 0x93, 0xcc].includes(version)) return
  const compressed = map ? version === 103 : version !== 0x8f
  const charset = unicode ? 'utf-8' : sourceLanguage === 'en' ? 'windows-1252' : 'shift-jis'
  const decoder = new TextDecoder(charset, { fatal: true })
  const entries: Array<{ source: string; target?: string }> = []
  const ranges: Array<{ start: number; end: number }> = []
  let body: Uint8Array
  let pos = 0

  function skip(size: number) {
    if (size < 0 || size > body.length - pos) throw new RangeError()
    pos += size
  }
  function byte() {
    skip(1)
    return body[pos - 1]
  }
  function expect(marker: number) {
    if (byte() !== marker) throw new RangeError()
  }
  function word() {
    skip(4)
    return view(body).getUint32(pos - 4, true)
  }
  function string(translate = false) {
    const start = pos
    const size = word()
    skip(size)
    if (size && body[pos - 1] !== 0) throw new RangeError()
    if (!translate || size < 2) return
    const source = decoder.decode(body.subarray(start + 4, pos - 1))
    if (source.trim() && !source.includes('\0')) {
      entries.push({ source })
      ranges.push({ start, end: pos })
    }
  }
  function route() {
    skip(6)
    for (let i = word(); i > 0; i--) {
      skip(1)
      skip(byte() * 4)
      expect(1)
      expect(0)
    }
  }
  function commands() {
    for (let i = word(); i > 0; i--) {
      const words = byte()
      const code = word()
      skip((words - 1) * 4 + 1)
      for (let j = byte(); j > 0; j--) string(code === 101 || code === 102)
      const movement = byte()
      if (movement > 1) throw new RangeError()
      if (movement === 1 || code === 201) route()
      if (compressed) skip(byte())
    }
  }
  function mapEvents() {
    string()
    skip(4)
    const width = word()
    const height = word()
    const events = word()
    if (compressed) skip(4)
    const layers = compressed ? word() : 3
    const empty = view(body).getUint32(pos, true) === 0xffffffff && body[pos + 4] === 0x6f
    skip(empty ? 4 : width * height * layers * 4)
    for (let i = 0; i < events; i++) {
      expect(0x6f)
      if (word() !== 0x3039) throw new RangeError()
      skip(4)
      string()
      skip(8)
      const pages = word()
      if (word() !== 0) throw new RangeError()
      for (let j = 0; j < pages; j++) {
        expect(0x79)
        skip(4)
        string()
        skip(41)
        route()
        commands()
        skip(word())
        expect(0x7a)
      }
      expect(0x70)
    }
    expect(0x66)
  }
  function commonEvents() {
    for (let i = word(); i > 0; i--) {
      expect(0x8e)
      skip(15)
      string()
      commands()
      string()
      string()
      expect(0x8f)
      for (let j = word(); j > 0; j--) string()
      skip(word())
      for (let j = word(); j > 0; j--) {
        for (let k = word(); k > 0; k--) string()
      }
      for (let j = word(); j > 0; j--) skip(word() * 4)
      skip(24)
      if (byte() === 0x8f) continue
      skip(4)
      for (let j = 0; j < 100; j++) string()
      const marker = byte()
      if (marker === 0x8f || marker === 0x90) continue
      if (marker !== 0x91) throw new RangeError()
      string()
      const tail = byte()
      if (tail === 0x91) continue
      if (tail !== 0x92) throw new RangeError()
      string()
      skip(4)
      expect(0x92)
    }
    if (byte() < 0x89) throw new RangeError()
  }
  try {
    const payload = bytes.subarray(header.length)
    body = compressed ? unpack(payload) : payload
    if (map) mapEvents()
    else commonEvents()
  } catch {
    return
  }
  if (pos !== body.length || !entries.length) return

  return {
    engine: 'WOLF RPG Editor',
    entries,
    render(targets: string[]) {
      const encoder = new TextEncoder()
      const parts: Uint8Array[] = []
      let start = 0
      ranges.forEach(({ start: offset, end }, index) => {
        const target = targets[index]
        if (!target?.trim() || target === entries[index].source) return
        if (target.includes('\0') || (!unicode && /[^\x00-\x7f]/.test(target))) {
          throw new RangeError('Unsupported WOLF text encoding')
        }
        const translated = encoder.encode(target + '\0')
        const size = new Uint8Array(4)
        view(size).setUint32(0, translated.length, true)
        parts.push(body.subarray(start, offset), size, translated)
        start = end
      })
      if (!start) return bytes
      parts.push(body.subarray(start))
      const size = parts.reduce((n, part) => n + part.length, 0)
      if (size > maxBody) throw new RangeError()
      const output = new Uint8Array(size + (compressed ? 0 : header.length))
      let offset = 0
      if (!compressed) {
        output.set(header)
        offset = header.length
      }
      for (const part of parts) {
        output.set(part, offset)
        offset += part.length
      }
      return compressed ? pack(header, output) : output
    },
  }
}
