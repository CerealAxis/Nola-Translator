import { gameScript } from './game-scripts'

type AddScript = (path: string, data: Uint8Array) => void
type Repack = (changes: Map<string, Uint8Array>) => Promise<Uint8Array>

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const utf16 = new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true })
const tyranoScript = /(?:\[|@)_?tb_|tyrano/i
const encoder = new TextEncoder()
const scenario = /(?:^|\/)data\/scenario\/(?!system\/).+\.ks$/i

function check(condition: unknown): asserts condition {
  if (!condition) throw new RangeError('archive')
}

function join(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function slice(bytes: Uint8Array, offset: number, size: number) {
  check(offset >= 0 && size >= 0 && offset + size <= bytes.length)
  return bytes.subarray(offset, offset + size)
}

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
}

function u64(bytes: Uint8Array, at: number) {
  const value = Number(view(bytes).getBigUint64(at, true))
  check(Number.isSafeInteger(value))
  return value
}

function put64(bytes: Uint8Array, at: number, value: number) {
  view(bytes).setBigUint64(at, BigInt(value), true)
}

async function inflate(bytes: Uint8Array, size = bytes.length * 1032) {
  const chunks: Uint8Array[] = []
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('deflate'))
  await stream.pipeTo(new WritableStream({
    write(chunk: Uint8Array) {
      size -= chunk.length
      check(size >= 0)
      chunks.push(chunk)
    },
  }))
  return join(chunks)
}

function adler(bytes: Uint8Array) {
  let a = 1
  let b = 0
  for (const byte of bytes) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  return b * 65536 + a
}

function* xpChunks(data: Uint8Array) {
  let offset = 0
  while (offset < data.length) {
    const id = utf8.decode(slice(data, offset, 4))
    const body = slice(data, offset + 12, u64(data, offset + 4))
    yield [id, body] as const
    offset += body.length + 12
  }
}

async function xp3(bytes: Uint8Array, add: AddScript): Promise<Repack> {
  check([88, 80, 51, 13, 10, 32, 10, 26, 139, 103, 1].every((byte, i) => bytes[i] === byte))
  let pos = u64(bytes, 11)
  // KiriKiri Z can start with an empty continuation pointing at the real index.
  if (bytes[pos] === 128 && u64(bytes, pos + 1) === 0) pos = u64(bytes, pos + 9)
  check(bytes[pos] === 0 || bytes[pos] === 1)
  const size = u64(bytes, pos + 1)
  const expected = bytes[pos] ? u64(bytes, pos + 9) : size
  const index = bytes[pos] ? await inflate(slice(bytes, pos + 17, size), expected) : new Uint8Array(slice(bytes, pos + 9, size))
  check(index.length === expected)
  const names = new Set<string>()
  const scripts = new Map<string, (offset: number, data: Uint8Array) => void>()
  for (const [id, file] of xpChunks(index)) {
    check(id === 'File')
    const chunks = new Map(xpChunks(file))
    const info = chunks.get('info')
    const seg = chunks.get('segm')
    const hash = chunks.get('adlr')
    check(chunks.size === 3 && info && seg && hash && hash.length === 4 && view(info).getUint32(0, true) === 0)
    const name = utf16.decode(slice(info, 22, view(info).getUint16(20, true) * 2))
    check(!names.has(name) && seg.length % 28 === 0)
    names.add(name)
    if (!/\.ks$/i.test(name)) continue
    const parts: Uint8Array[] = []
    let remaining = u64(info, 4)
    check(seg.length > 0)
    for (let i = 0; i < seg.length; i += 28) {
      const compressed = view(seg).getUint32(i, true)
      const length = u64(seg, i + 12)
      check(compressed <= 1 && length <= remaining)
      const data = slice(bytes, u64(seg, i + 4), u64(seg, i + 20))
      const part = compressed ? await inflate(data, length) : data
      check(part.length === length)
      parts.push(part)
      remaining -= length
    }
    const content = join(parts)
    check(!remaining && adler(content) === view(hash).getUint32(0, true))
    add(name, content)
    scripts.set(name, (offset, data) => {
      put64(info, 4, data.length)
      put64(info, 12, data.length)
      for (let i = 0; i < seg.length; i += 28) {
        const from = Math.floor(i * data.length / seg.length)
        const length = Math.floor((i + 28) * data.length / seg.length) - from
        view(seg).setUint32(i, 0, true)
        put64(seg, i + 4, offset + from)
        put64(seg, i + 12, length)
        put64(seg, i + 20, length)
      }
      view(hash).setUint32(0, adler(data), true)
    })
  }
  const original = index.slice()
  return async changes => {
    index.set(original)
    const header = new Uint8Array(bytes.subarray(0, 19))
    let offset = bytes.length
    for (const [name, data] of changes) {
      scripts.get(name)?.(offset, data)
      offset += data.length
    }
    put64(header, 11, offset)
    const raw = new Uint8Array(9)
    put64(raw, 1, index.length)
    return join([header, bytes.subarray(19), ...changes.values(), raw, index])
  }
}

// Only accept the literal {filename: [(offset, size, b'')]} layout written by
// Ren'Py's archiver. No general pickle loader, object constructors or callbacks.
function rpaIndex(data: Uint8Array, key: number) {
  let pos = 0
  let memoCount = 0
  const empty = new Set<number>()
  const files = new Map<string, { offset: number; size: number }>()
  function take(size: number) {
    const result = slice(data, pos, size)
    pos += size
    return result
  }
  function next() {
    if (data[pos] === 0x95) {
      check(u64(data, pos + 1) <= data.length - pos - 9)
      pos += 9
    }
    return data[pos]
  }
  function eat(code: number) {
    if (next() !== code) return false
    pos++
    return true
  }
  function int32() {
    return view(take(4)).getUint32(0, true)
  }
  function memo(isEmpty = false) {
    if (eat(0x71)) check(take(1)[0] === memoCount)
    else if (eat(0x72)) check(int32() === memoCount)
    else if (!eat(0x94)) return
    if (isEmpty) empty.add(memoCount)
    memoCount++
  }
  function number() {
    if (eat(0x4b)) return take(1)[0]
    if (eat(0x4d)) return view(take(2)).getUint16(0, true)
    if (eat(0x4a)) return int32()
    check(eat(0x8a) && take(1)[0] === 5)
    const value = int32()
    check(take(1)[0] === 0)
    return value
  }
  check(eat(0x80) && [2, 3, 4, 5].includes(take(1)[0]) && eat(0x7d))
  memo()
  while (!eat(0x2e)) {
    const batch = eat(0x28)
    do {
      const short = eat(0x8c) || eat(0x55)
      check(short || eat(0x58) || eat(0x54))
      const path = utf8.decode(take(short ? take(1)[0] : int32()))
      check(!files.has(path))
      memo()
      check(eat(0x5d))
      memo()
      const offset = (number() ^ key) >>> 0
      const size = (number() ^ key) >>> 0
      if (!eat(0x86)) {
        if (eat(0x68)) check(empty.has(take(1)[0]))
        else if (eat(0x6a)) check(empty.has(int32()))
        else {
          check((eat(0x43) || eat(0x55)) && take(1)[0] === 0)
          memo(true)
        }
        check(eat(0x87))
      }
      memo()
      check(eat(0x61))
      files.set(path, { offset, size })
    } while (batch && !eat(0x75))
    if (!batch) check(eat(0x73))
  }
  check(pos === data.length)
  return files
}

// Read only data from Ren'Py's pickle stream. Globals, constructors and reduce
// calls are inert tokens, never resolved or invoked.
function dialogue(data: Uint8Array) {
  const stack: unknown[] = []
  const marks: number[] = []
  const memo = new Map<number, unknown>()
  const lines = new Set<string>()
  let pos = 0
  function take(n: number) {
    const part = slice(data, pos, n)
    pos += n
    return part
  }
  function int() { return view(take(4)).getUint32(0, true) }
  function pop() {
    check(stack.length)
    return stack.pop()
  }
  function marked() {
    const start = marks.pop()
    check(start !== undefined && start <= stack.length)
    return stack.splice(start)
  }
  function line() {
    const end = data.indexOf(10, pos)
    check(end >= pos)
    return utf8.decode(take(end - pos + 1).subarray(0, -1))
  }
  function add(text: unknown) {
    if (typeof text === 'string' && text.trim() && !text.includes('\0')) lines.add(text)
  }
  function assign(pairs: unknown[]) {
    const dict = stack.at(-1)
    check(pairs.length % 2 === 0)
    if (!(dict instanceof Map)) return
    for (let i = 0; i < pairs.length; i += 2) {
      if (pairs[i] === 'what' || pairs[i] === 'items') dict.set(pairs[i], pairs[i + 1])
    }
  }
  while (pos < data.length) {
    const op = data[pos++]
    switch (op) {
      case 0x80: check([2, 3, 4, 5].includes(data[pos++])); break
      case 0x95: check(u64(take(8), 0) <= data.length - pos); break
      case 0x94: memo.set(memo.size, stack.at(-1)); break
      case 0x71: case 0x72: memo.set(op === 0x71 ? data[pos++] : int(), stack.at(-1)); break
      case 0x68: case 0x6a: stack.push(memo.get(op === 0x68 ? data[pos++] : int())); break
      case 0x28: marks.push(stack.length); break
      case 0x4e: case 0x88: case 0x89: stack.push(null); break
      case 0x4b: case 0x4d: case 0x4a: case 0x47:
        take(op === 0x4b ? 1 : op === 0x4d ? 2 : op === 0x4a ? 4 : 8)
        stack.push(null)
        break
      case 0x8a: case 0x8b: case 0x43: case 0x42:
        take(op === 0x8a || op === 0x43 ? data[pos++] : int())
        stack.push(null)
        break
      case 0x8c: case 0x58: case 0x55: case 0x54:
        stack.push(utf8.decode(take(op === 0x8c || op === 0x55 ? data[pos++] : int())))
        break
      case 0x63: stack.push(line() + '.' + line()); break
      case 0x93: {
        const name = pop()
        const module = pop()
        stack.push(module === 'renpy.ast' && (name === 'Say' || name === 'Menu') ? 'renpy.ast.' + name : null)
        break
      }
      case 0x81: case 0x52: pop(); break // NEWOBJ, REDUCE: retain only the class tag.
      case 0x29: case 0x5d: case 0x8f: stack.push([]); break
      case 0x7d: stack.push(new Map()); break
      case 0x74: case 0x91: stack.push(marked()); break
      case 0x85: case 0x86: case 0x87: stack.push(stack.splice(-(op - 0x84))); break
      case 0x75: assign(marked()); break
      case 0x73: assign(stack.splice(-2)); break
      case 0x61: case 0x65: case 0x90: {
        const values = op === 0x61 ? [pop()] : marked()
        const list = stack.at(-1)
        if (Array.isArray(list)) for (const value of values) list.push(value)
        break
      }
      case 0x62: {
        const state = pop()
        const fields = Array.isArray(state) ? state[1] : state
        if (!(fields instanceof Map)) break
        if (stack.at(-1) === 'renpy.ast.Say') add(fields.get('what'))
        const items = fields.get('items')
        if (stack.at(-1) === 'renpy.ast.Menu' && Array.isArray(items)) {
          for (const item of items) if (Array.isArray(item)) add(item[0])
        }
        break
      }
      case 0x2e: check(stack.length === 1 && marks.length === 0); return lines
      default: throw new RangeError('unsupported RenPy script')
    }
  }
  throw new RangeError('incomplete RenPy script')
}

export async function compiledRenPy(bytes: Uint8Array) {
  if (bytes[0] === 0x78) return dialogue(await inflate(bytes))
  check(utf8.decode(slice(bytes, 0, 10)) === 'RENPY RPC2')
  const header = view(bytes)
  for (let pos = 10; pos + 12 <= bytes.length; pos += 12) {
    const slot = header.getUint32(pos, true)
    if (!slot) break
    if (slot === 1) {
      const data = slice(bytes, header.getUint32(pos + 4, true), header.getUint32(pos + 8, true))
      return dialogue(await inflate(data))
    }
  }
  throw new RangeError('missing RenPy script')
}

async function rpa(bytes: Uint8Array, add: AddScript): Promise<Repack> {
  const version = utf8.decode(slice(bytes, 0, 8))
  check(version === 'RPA-3.0 ' || version === 'RPA-2.0 ')
  const header = utf8.decode(slice(bytes, 0, version === 'RPA-3.0 ' ? 34 : 25))
  check(/^RPA-(?:3\.0 [\da-f]{16} [\da-f]{8}|2\.0 [\da-f]{16})\n$/i.test(header))
  const index = parseInt(header.slice(8, 24), 16)
  const key = version === 'RPA-3.0 ' ? parseInt(header.slice(25, 33), 16) : 0
  check(key <= 0x7fffffff)
  const files = rpaIndex(await inflate(slice(bytes, index, bytes.length - index)), key)
  for (const [path, { offset, size }] of files) {
    check(offset >= header.length && offset + size <= index)
    if (/\.rpy$/i.test(path) || (/\.rpyc$/i.test(path) && !files.has(path.slice(0, -1)))) {
      add(path, slice(bytes, offset, size))
    }
  }
  return async changes => {
    let offset = index
    const parts: Uint8Array[] = [Uint8Array.of(0x80, 2, 0x7d)]
    // A protocol-2 dictionary of integer pairs works with both RPA readers.
    for (const [path, file] of files) {
      const changed = changes.get(path)
      const name = encoder.encode(path)
      const record = new Uint8Array(19 + name.length)
      const cursor = 5 + name.length
      record[0] = 0x58
      view(record).setUint32(1, name.length, true)
      record.set(name, 5)
      record[cursor] = 0x5d
      record[cursor + 1] = record[cursor + 6] = 0x4a
      view(record).setUint32(cursor + 2, (changed ? offset : file.offset) ^ key, true)
      view(record).setUint32(cursor + 7, (changed?.length ?? file.size) ^ key, true)
      record.set([0x86, 0x61, 0x73], cursor + 11)
      parts.push(record)
      if (changed) offset += changed.length
    }
    parts.push(Uint8Array.of(0x2e))
    const stream = new Blob([join(parts)]).stream().pipeThrough(new CompressionStream('deflate'))
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer())
    const line = encoder.encode(version + offset.toString(16).padStart(16, '0') + header.slice(24))
    return join([line, bytes.subarray(line.length, index), ...changes.values(), compressed])
  }
}

async function nw(bytes: Uint8Array, add: AddScript): Promise<Repack> {
  check(view(bytes).getUint32(0, true) === 0x04034b50)
  const { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } = await import('@zip.js/zip.js')
  const archive = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false })
  const entries = await archive.getEntries()
  check(entries.some(entry => /(?:^|\/)tyrano\//i.test(entry.filename)))
  const names = new Set<string>()
  let size = 0
  for (const entry of entries) {
    const name = entry.filename
    size += entry.compressedSize
    check(!entry.encrypted && !entry.symlink && !names.has(name) && size <= bytes.length)
    check(!/^(?:\/|[a-z]:)|\\|(?:^|\/)\.\.(?:\/|$)/i.test(name))
    names.add(name)
    if (entry.directory || !scenario.test(name)) continue
    const chunks: Uint8Array[] = []
    let remaining = entry.uncompressedSize
    await entry.getData(new WritableStream<Uint8Array>({
      write(chunk) {
        remaining -= chunk.length
        check(remaining >= 0)
        chunks.push(chunk)
      },
    }), { checkCrc32: true, checkOverlappingEntry: true })
    check(remaining === 0)
    add(name, join(chunks))
  }
  return async changes => {
    const output = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
    for (const entry of entries) {
      const data = changes.get(entry.filename)
      if (entry.directory) await output.add(entry.filename, undefined, { entry })
      else {
        const raw = data ?? await entry.getData(new Uint8ArrayWriter(), { passThrough: true })
        await output.add(entry.filename, new Uint8ArrayReader(raw), { entry, passThrough: !data })
      }
    }
    return output.close()
  }
}

interface AsarNode {
  files?: Record<string, AsarNode>
  size?: number
  offset?: string
  integrity?: { algorithm: string; hash: string; blockSize: number; blocks: string[] }
}

async function sha256(data: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function asar(bytes: Uint8Array, add: AddScript): Promise<Repack> {
  const header = view(bytes)
  const start = header.getUint32(4, true) + 8
  const size = header.getUint32(12, true)
  check(header.getUint32(0, true) === 4 && header.getUint32(8, true) === start - 12)
  check(start === 16 + Math.ceil(size / 4) * 4 && start <= bytes.length)
  const json = utf8.decode(slice(bytes, 16, size))
  function scenarios(root: AsarNode) {
    const scripts = new Map<string, AsarNode>()
    let tyrano = false
    function scan(dir: AsarNode, prefix: string, depth: number) {
      check(depth <= 40)
      for (const [name, file] of Object.entries(dir.files ?? {})) {
        check(!/[\\/]/.test(name) && name !== '..' && name !== '.')
        const path = prefix + name
        if (file.files) {
          if (name.toLowerCase() === 'tyrano') tyrano = true
          scan(file, path + '/', depth + 1)
        } else if (scenario.test(path) && file.offset !== undefined) {
          scripts.set(path, file)
        }
      }
    }
    scan(root, '', 0)
    check(tyrano)
    return scripts
  }
  for (const [path, file] of scenarios(JSON.parse(json))) {
    check(typeof file.size === 'number' && file.offset && /^\d+$/.test(file.offset))
    const data = slice(bytes, start + Number(file.offset), file.size)
    if (file.integrity) {
      const { algorithm, hash, blockSize } = file.integrity
      check(algorithm === 'SHA256' && Number.isSafeInteger(blockSize) && blockSize >= 1024 && await sha256(data) === hash)
    }
    add(path, data)
  }
  return async changes => {
    const root = JSON.parse(json)
    const scripts = scenarios(root)
    let offset = bytes.length - start
    for (const [path, data] of changes) {
      const file = scripts.get(path)
      check(file)
      file.offset = String(offset)
      file.size = data.length
      offset += data.length
      if (file.integrity) {
        const { blockSize } = file.integrity
        file.integrity.hash = await sha256(data)
        file.integrity.blocks = []
        for (let i = 0; i < data.length; i += blockSize) {
          file.integrity.blocks.push(await sha256(data.subarray(i, i + blockSize)))
        }
      }
    }
    const content = encoder.encode(JSON.stringify(root))
    const result = new Uint8Array(16 + Math.ceil(content.length / 4) * 4)
    const fields = view(result)
    fields.setUint32(0, 4, true)
    fields.setUint32(4, result.length - 8, true)
    fields.setUint32(8, result.length - 12, true)
    fields.setUint32(12, content.length, true)
    result.set(content, 16)
    return join([result, bytes.subarray(start), ...changes.values()])
  }
}

// Old KAG releases can use Shift-JIS. Translated scripts need a Unicode BOM
// because the original code page cannot express arbitrary Chinese characters.
export function readGameScript(name: string, data: Uint8Array, encoding?: string) {
  let wide = data[0] === 255 && data[1] === 254
  let source: string
  const utf8Bom = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf
  const script = /\.ks$/i.test(name)
  // Tyrano scripts use UTF-8. Their ASCII markers survive legacy decoders.
  const tyrano = encoding && script && !wide && tyranoScript.test(new TextDecoder().decode(data))
  if (encoding && script && !wide && !utf8Bom && !tyrano) {
    source = new TextDecoder(encoding, { fatal: true }).decode(data)
    wide = encoding !== 'utf-8'
  } else try {
    source = (wide ? utf16 : utf8).decode(data)
  } catch (error) {
    if (wide || !script || utf8Bom || data[0] === 0xfe) throw error
    source = new TextDecoder('shift-jis', { fatal: true }).decode(data)
    if (!/[\u3040-\u30ff]/.test(source) || tyranoScript.test(source)) throw error
    wide = true
  }
  check(!source.includes('\0'))
  const bom = source.startsWith('\uFEFF')
  const body = bom ? source.slice(1) : source
  const parsed = gameScript(name, body)
  if (!parsed) return
  return {
    ...parsed,
    render(targets: string[]) {
      const text = parsed.render(targets)
      if (text === body) return data
      const result = (wide || bom ? '\uFEFF' : '') + text
      if (!wide) return encoder.encode(result)
      const encoded = new Uint8Array(result.length * 2)
      const output = view(encoded)
      for (let i = 0; i < result.length; i++) output.setUint16(i * 2, result.charCodeAt(i), true)
      return encoded
    },
  }
}

export async function gameVnPack(path: string, bytes: Uint8Array, encoding?: string, compiled?: (data: Uint8Array) => Promise<void>) {
  const ext = path.split('.').pop()?.toLowerCase()
  const parse = ext === 'xp3' ? xp3 : ext === 'rpa' ? rpa : ext === 'asar' ? asar : ext === 'nw' ? nw : undefined
  if (!parse) return
  const entries: { source: string; target?: string }[] = []
  const scripts: { name: string; write: (targets: string[]) => Uint8Array | undefined }[] = []
  const scriptsCompiled: Uint8Array[] = []
  let pack: Repack
  try {
    pack = await parse(bytes, (name, data) => {
      if (parse === rpa && /\.rpyc$/i.test(name)) {
        scriptsCompiled.push(data)
        return
      }
      const script = readGameScript(name, data, encoding)
      if (!script) return
      const start = entries.length
      for (const entry of script.entries) entries.push(entry)
      scripts.push({
        name,
        write(targets) {
          const result = script.render(targets.slice(start, start + script.entries.length))
          if (result !== data) return result
        },
      })
    })
  } catch {
    return
  }
  if (compiled) for (const data of scriptsCompiled) await compiled(data)
  if (!entries.length) return
  return {
    engine: parse === xp3 ? 'Kirikiri' : parse === rpa ? "Ren'Py" : 'TyranoBuilder',
    entries,
    async render(targets: string[]) {
      const changes = new Map<string, Uint8Array>()
      for (const { name, write } of scripts) {
        const data = write(targets)
        if (data) changes.set(name, data)
      }
      return changes.size ? pack(changes) : bytes
    },
  }
}
