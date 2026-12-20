import { gameWolfArchive } from './game-wolf-archive'

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

// WOLF stores a single raw LZ4 block after the uncompressed and stored sizes.
function unpack(bytes: Uint8Array) {
  const size = view(bytes).getUint32(0, true)
  if (size > (bytes.length - 8) * 255 || view(bytes).getUint32(4, true) !== bytes.length - 8) throw new RangeError()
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

const codePages: Record<string, string> = {
  ja: 'shift-jis', auto: 'shift-jis', zh: 'gbk', 'zh-CN': 'gbk', 'zh-Hans': 'gbk',
  'zh-Hant': 'big5', 'zh-TW': 'big5', 'zh-HK': 'big5', ko: 'euc-kr', ru: 'windows-1251',
}

export function wolfCodePage(bytes: Uint8Array) {
  if (bytes.length < 32 || ![0, 87, 0, 0, 79, 76, 0, 70, 77, 0].every((b, i) => bytes[i] === b)) return
  if (view(bytes).getUint32(10, true) < 18) return
  return ['', 'shift-jis', 'euc-kr', 'big5', 'gbk', 'windows-1252', 'windows-1252'][bytes[31]]
}

// The legacy Chinese renderer cannot display halfwidth kana or these Japanese punctuation marks.
function chineseDisplay(text: string) {
  return text.replace(/[\uff61-\uff9f]+/g, value => value.normalize('NFKC'))
    .replaceAll('・', '·').replaceAll('♪', '～')
}

// TextEncoder only writes UTF-8. Invert the browser's code page for legacy game files.
const codeTables = new Map<string, Map<string, number>>()
function legacyText(text: string, charset: string, language: string) {
  let codes = codeTables.get(charset)
  if (!codes) {
    codes = new Map()
    const decoder = new TextDecoder(charset)
    const pair = new Uint8Array(2)
    const single = pair.subarray(1)
    const multibyte = ['shift_jis', 'gbk', 'big5', 'euc-kr'].includes(charset)
    for (let n = 0; n <= (multibyte ? 0xfeff : 0xff); n++) {
      if (n === 256) n = 0x8140
      pair[0] = n >> 8
      pair[1] = n
      const char = decoder.decode(n < 256 ? single : pair)
      if (char === '\ufffd' || codes.has(char) || [...char].length !== 1) continue
      codes.set(char, n)
    }
    codeTables.set(charset, codes)
  }
  const encoded = new Uint8Array(text.length * 2)
  let pos = 0
  for (const char of text) {
    const code = codes.get(char)
    if (code === undefined) throw new RangeError(`WOLF RPG Editor · ${language} · ${charset} · ${char}`)
    if (code > 255) encoded[pos++] = code >> 8
    encoded[pos++] = code
  }
  return encoded.subarray(0, pos)
}

export function gameWolf(
  path: string, bytes: Uint8Array, sourceLanguage: string, targetLanguage: string, encoding?: string,
) {
  try {
    let charset = encoding ?? codePages[sourceLanguage] ?? 'windows-1252'
    const parse = (name: string, data: Uint8Array) => {
      if (!encoding && /(?:^|[\\/])Game\.dat$/i.test(name)) charset = wolfCodePage(data) || charset
      return wolfFile(name, data, charset, targetLanguage)
    }
    return /\.wolf$/i.test(path) ? gameWolfArchive(bytes, parse) : parse(path, bytes)
  } catch {
    return
  }
}

function wolfFile(path: string, bytes: Uint8Array, charset: string, targetLanguage: string) {
  if (/(?:^|[\\/])AutoBackup\d*[\\/]/i.test(path)) return
  const map = /\.mps$/i.test(path)
  const title = /(?:^|[\\/])BasicData[\\/]Game\.dat$/i.test(path)
  if (!map && !title && !/(?:^|[\\/])CommonEvent\.dat$/i.test(path)) return
  const header = bytes.subarray(0, map ? 25 : title ? 10 : 11)
  const flag = header[map ? 16 : title ? 9 : 6]
  if (flag !== 0 && flag !== 0x55) return
  const unicode = flag === 0x55
  const signature = map ? '\0'.repeat(10) + 'WOLFM\0' : '\0W\0\0OL'
  if (!header.length || !header.slice(0, signature.length).every((b, i) => b === signature.charCodeAt(i))) return
  if (title && (header[6] || header[7] !== 70 || header[8] !== 77)) return
  if (!map && !title && (header[7] !== 70 || header[8] !== 67 || header[9] !== 0)) return
  if (map && (header.length !== 25 || header[17] || header[18] || header[19])) return
  const version = map ? view(header).getUint32(20, true) : header[10]
  if (!title && (map ? ![100, 103].includes(version) : ![0x8f, 0x93, 0xcc].includes(version))) return
  const compressed = !title && (map ? version === 103 : version !== 0x8f)
  const decoder = new TextDecoder(unicode ? 'utf-8' : charset, { fatal: true })
  const wolfSettings = decoder.encoding === 'shift_jis'
  const entries: Array<{ source: string; target?: string }> = []
  const ranges: Array<{ start: number; end: number; index: number; source: string }> = []
  const payload = bytes.subarray(header.length)
  const body = compressed ? unpack(payload) : payload
  let fileSizeOffset = 0
  let fontRange: { start: number; end: number } | undefined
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
  function string(translate = false, picture = false) {
    const start = pos
    const size = word()
    skip(size)
    if (size && body[pos - 1] !== 0) throw new RangeError()
    if (!translate || size < 2) return
    const decoded = decoder.decode(body.subarray(start + 4, pos - 1))
    const source = title && !unicode ? decoded.replace(/ +$/, '') : decoded
    if (!source.trim() || source.includes('\0')) return
    const decoration = picture && !/\p{L}/u.test(source.replace(/\\[a-z]+|<[a-z]+>/gi, ''))
    if (decoration && !wolfSettings) return
    ranges.push({ start, end: pos, index: decoration ? -1 : entries.length, source })
    if (!decoration) entries.push({ source })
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
      // Only type 2 pictures render a text string. Other modes take asset names or variables.
      const picture = code === 150 && words > 1 && (body[pos] & 0x70) === 0x20
      skip((words - 1) * 4 + 1)
      const count = byte()
      for (let j = 0; j < count; j++) {
        string(code === 101 || code === 102 || (picture && j === 0), picture)
      }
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
  if (title) {
    skip(word())
    const count = word()
    for (let i = 0; i < count; i++) {
      const start = pos
      string(i === 0 || (unicode && [8, 11, 12].includes(i)))
      if (i === 3) fontRange = { start, end: pos }
    }
    fileSizeOffset = pos
    if (word() !== bytes.length - 1) return
  } else {
    if (map) mapEvents()
    else commonEvents()
    if (pos !== body.length) return
  }
  if (!entries.length && !(wolfSettings && (fontRange || ranges.length))) return

  return {
    engine: 'WOLF RPG Editor',
    entries,
    wolfSettings,
    render(targets: string[], language = targetLanguage) {
      const chinese = wolfSettings && /^zh(?:-|$)/i.test(language)
      const outputEncoding = chinese ? 'gbk' : decoder.encoding
      const encoder = new TextEncoder()
      const parts: Uint8Array[] = []
      let start = 0
      function replace({ start: offset, end }: { start: number; end: number }, target: string) {
        if (target.includes('\0')) throw new RangeError('Invalid WOLF text')
        let translated = outputEncoding === 'utf-8' || !/[^\x00-\x7f]/.test(target)
          ? encoder.encode(target + '\0')
          : legacyText(target + '\0', outputEncoding, language)
        // 2.2961 can fail at startup if the title or font shifts subsequent settings.
        const originalLength = end - offset - 4
        if (title && !unicode && translated.length < originalLength) {
          const padded = new Uint8Array(originalLength)
          padded.set(translated)
          if (offset !== fontRange?.start) padded.fill(32, translated.length - 1, originalLength - 1)
          translated = padded
        }
        const size = new Uint8Array(4)
        view(size).setUint32(0, translated.length, true)
        parts.push(body.subarray(start, offset), size, translated)
        start = end
      }
      ranges.forEach(range => {
        const { index, source } = range
        const target = targets[index]?.trim() ? targets[index] : source
        if (!chinese && target === source) return
        replace(range, chinese ? chineseDisplay(target) : target)
      })
      if (chinese && fontRange) {
        const available = fontRange.end - fontRange.start - 5
        const family = ['Microsoft YaHei', 'SimHei'].find(name => name.length <= available)
        if (family) replace(fontRange, family)
      }
      if (!start) return bytes
      parts.push(body.subarray(start))
      const size = parts.reduce((n, part) => n + part.length, 0)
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
      if (title) {
        if (chinese && view(bytes).getUint32(10, true) >= 18) output[31] = 4
        const offset = header.length + fileSizeOffset + output.length - bytes.length
        view(output).setUint32(offset, output.length - 1, true)
      }
      return compressed ? pack(header, output) : output
    },
  }
}
