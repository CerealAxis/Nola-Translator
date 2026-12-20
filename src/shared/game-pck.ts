import { Md5 } from 'ts-md5'
import { gameAgm, isGameSceneText } from './game-agm'
import { gameLocalization } from './game-localization'

interface Part {
  entries: Array<{ source: string; target?: string }>;
  render(targets: string[], language?: string): Uint8Array;
}

interface Member {
  path: string;
  record: number;
  start: number;
  size: number;
  part?: Part;
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const encoder = new TextEncoder()

class Reader {
  bytes: Uint8Array
  view: DataView
  pos = 0
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  }
  take(size: number) {
    const start = this.pos
    this.pos += size
    if (size < 0 || this.pos > this.bytes.length) throw new RangeError()
    return start
  }
  u32() {
    return this.view.getUint32(this.take(4), true)
  }
  u64() {
    const low = this.u32()
    if (this.u32() !== 0) throw new RangeError()
    return low
  }
  count() {
    const count = this.u32()
    if (count > this.bytes.length - this.pos) throw new RangeError()
    return count
  }
  string() {
    const start = this.take(this.u32())
    let end = this.pos
    while (end > start && !this.bytes[end - 1]) --end
    return decoder.decode(this.bytes.subarray(start, end))
  }
}

// Godot core/io/resource_format_binary.cpp uses its own Variant tags, distinct from Variant::Type.
const sizes: Record<number, number> = {
  1: 0, 2: 4, 3: 4, 4: 4, 10: 8, 11: 16, 12: 12, 13: 16, 14: 16, 15: 24, 16: 36, 17: 48,
  18: 24, 20: 16, 23: 4, 40: 8, 41: 8, 42: 0, 43: 0, 45: 8, 46: 16, 47: 12, 50: 16, 51: 16, 52: 64,
}
const elementSizes: Record<number, number> = { 32: 4, 33: 4, 35: 12, 36: 16, 37: 8, 48: 8, 49: 8, 53: 16 }

function variant(r: Reader, depth = 0): string | undefined {
  if (depth > 32) throw new RangeError()
  const tag = r.u32()
  if (tag === 5) return r.string()
  if (sizes[tag] !== undefined) r.take(sizes[tag])
  else if (elementSizes[tag]) r.take(r.u32() * elementSizes[tag])
  else if (tag === 31) r.take(Math.ceil(r.u32() / 4) * 4)
  else if (tag === 44) r.string()
  else if (tag === 34) {
    for (let n = r.count(); n; --n) r.string()
  } else if (tag === 22) {
    const path = r.u32()
    for (let n = (path & 0xffff) + (path >>> 16 & 0x7fff); n; --n) {
      const id = r.u32()
      if (id >>> 31) r.take(id & 0x7fffffff)
    }
  } else if (tag === 24) {
    const kind = r.u32()
    if (kind === 1) {
      r.string()
      r.string()
    } else if (kind === 2 || kind === 3) r.take(4)
    else if (kind !== 0) throw new RangeError()
  } else if (tag === 26 || tag === 30) {
    for (let n = r.count() * (tag === 26 ? 2 : 1); n; --n) variant(r, depth + 1)
  } else throw new RangeError()
  return undefined
}

// Godot OptimizedTranslation uses the SMAZ codebook. See public/smaz-license.txt.
const codebook = [
  " ", "the", "e", "t", "a", "of", "o", "and", "i", "n", "s", "e ",
  "r", " th", " t", "in", "he", "th", "h", "he ", "to", "\r\n", "l", "s ",
  "d", " a", "an", "er", "c", " o", "d ", "on", " of", "re", "of ", "t ",
  ", ", "is", "u", "at", "   ", "n ", "or", "which", "f", "m", "as", "it",
  "that", "\n", "was", "en", "  ", " w", "es", " an", " i", "\r", "f ", "g",
  "p", "nd", " s", "nd ", "ed ", "w", "ed", "http://", "for", "te", "ing", "y ",
  "The", " c", "ti", "r ", "his", "st", " in", "ar", "nt", ",", " to", "y",
  "ng", " h", "with", "le", "al", "to ", "b", "ou", "be", "were", " b", "se",
  "o ", "ent", "ha", "ng ", "their", "\"", "hi", "from", " f", "in ", "de", "ion",
  "me", "v", ".", "ve", "all", "re ", "ri", "ro", "is ", "co", "f t", "are",
  "ea", ". ", "her", " m", "er ", " p", "es ", "by", "they", "di", "ra", "ic",
  "not", "s, ", "d t", "at ", "ce", "la", "h ", "ne", "as ", "tio", "on ", "n t",
  "io", "we", " a ", "om", ", a", "s o", "ur", "li", "ll", "ch", "had", "this",
  "e t", "g ", "e\r\n", " wh", "ere", " co", "e o", "a ", "us", " d", "ss", "\n\r\n",
  "\r\n\r", "=\"", " be", " e", "s a", "ma", "one", "t t", "or ", "but", "el", "so",
  "l ", "e s", "s,", "no", "ter", " wa", "iv", "ho", "e a", " r", "hat", "s t",
  "ns", "ch ", "wh", "tr", "ut", "/", "have", "ly ", "ta", " ha", " on", "tha",
  "-", " l", "ati", "en ", "pe", " re", "there", "ass", "si", " fo", "wa", "ec",
  "our", "who", "its", "z", "fo", "rs", ">", "ot", "un", "<", "im", "th ",
  "nc", "ate", "><", "ver", "ad", " we", "ly", "ee", " n", "id", " cl", "ac",
  "il", "</", "rt", " wi", "div", "e, ", " it", "whi", " ma", "ge", "x", "e c",
  "men", ".com",
]

function expand(bytes: Uint8Array, size: number) {
  if (bytes.length === size) return bytes
  if (size > bytes.length * 8) throw new RangeError()
  const out = new Uint8Array(size)
  let pos = 0
  for (let i = 0; i < bytes.length;) {
    const token = bytes[i++]
    if (token < 254) {
      const word = codebook[token]
      for (let j = 0; j < word.length; j++) out[pos++] = word.charCodeAt(j)
    } else {
      const count = token === 254 ? 1 : bytes[i++] + 1
      if (i + count > bytes.length) throw new RangeError()
      out.set(bytes.subarray(i, i + count), pos)
      pos += count
      i += count
    }
  }
  if (pos !== size) throw new RangeError()
  return out
}

function translationTable(r: Reader, names: string[], properties: number): Part | undefined {
  const entries: Part['entries'] = []
  const ranges: { start: number; end: number }[] = []
  for (let i = 0; i < properties; i++) {
    if (names[r.u32()] !== 'messages') {
      variant(r)
      continue
    }
    if (r.u32() !== 26) return
    for (let n = r.count(); n; n--) {
      variant(r) // Leave source keys and their string types unchanged.
      if (![5, 44].includes(r.u32())) return
      const start = r.pos
      const source = r.string()
      if (!source.trim()) continue
      entries.push({ source })
      ranges.push({ start, end: r.pos })
    }
  }
  if (!entries.length || r.u32() !== 0x43525352 || r.pos !== r.bytes.length) return
  return {
    entries,
    render(targets) {
      const changed = ranges.map(({ start, end }, i) => {
        const value = targets[i]
        if (!value?.trim() || value === entries[i].source) return r.bytes.subarray(start, end)
        const data = encoder.encode(value + '\0')
        return binary(data.length, data)
      })
      const length = ranges.reduce((total, { start, end }, i) => total + changed[i].length - (end - start), r.bytes.length)
      const output = new Uint8Array(length)
      let offset = 0
      let cursor = 0
      ranges.forEach(({ start, end }, i) => {
        output.set(r.bytes.subarray(offset, start), cursor)
        cursor += start - offset
        output.set(changed[i], cursor)
        cursor += changed[i].length
        offset = end
      })
      output.set(r.bytes.subarray(offset), cursor)
      return output
    },
  }
}

function optimizedTranslation(r: Reader, names: string[], properties: number): Part | undefined {
  let table = 0
  let length = 0
  let strings = 0
  let size = 0
  for (let i = 0; i < properties; i++) {
    const name = names[r.u32()]
    if (name === 'bucket_table') {
      if (r.u32() !== 32 || table) return
      length = r.u32() * 4
      table = r.take(length)
    } else if (name === 'strings') {
      if (r.u32() !== 31 || strings) return
      size = r.u32()
      strings = r.take(Math.ceil(size / 4) * 4)
    } else variant(r)
  }
  if (!table || !strings || table + length > strings || r.u32() !== 0x43525352 || r.pos !== r.bytes.length) return
  const bytes = r.bytes
  const entries: Part['entries'] = []
  const records: { field: number; data: Uint8Array; raw: number; index: number }[] = []
  r.pos = table
  while (r.pos < table + length) {
    const count = r.count()
    r.take(4)
    if (count > (table + length - r.pos) / 16) return
    for (let i = 0; i < count; ++i) {
      r.take(4) // Keep the key hash and bucket order intact.
      const field = r.pos
      const offset = r.u32()
      const stored = r.u32()
      const raw = r.u32()
      if (offset + stored > size || stored > raw) return
      const data = bytes.subarray(strings + offset, strings + offset + stored)
      const text = expand(data, raw)
      if (text.at(-1) !== 0) return
      const source = decoder.decode(text.subarray(0, -1))
      const index = source.trim() ? entries.push({ source }) - 1 : -1
      records.push({ field, data, raw, index })
    }
  }
  if (!entries.length || r.pos !== table + length) return
  return {
    entries,
    render(targets) {
      const parts = records.map(({ data, index }) => {
        const target = targets[index]
        return target?.trim() && target !== entries[index].source ? encoder.encode(target + '\0') : data
      })
      const total = parts.reduce((n, part) => n + part.length, 0)
      if (total > 0xffffffff) throw new RangeError()
      const output = binary(bytes.subarray(0, strings - 4), total, new Uint8Array(Math.ceil(total / 4) * 4),
        bytes.subarray(strings + Math.ceil(size / 4) * 4))
      const view = new DataView(output.buffer)
      let pos = 0
      records.forEach(({ field, raw, data }, i) => {
        const part = parts[i]
        view.setUint32(field, pos, true)
        view.setUint32(field + 4, part.length, true)
        view.setUint32(field + 8, part === data ? raw : part.length, true)
        output.set(part, strings + pos)
        pos += part.length
      })
      return output
    },
  }
}

function binaryResource(bytes: Uint8Array): Part | undefined {
  const r = new Reader(bytes)
  if (r.u32() !== 0x43525352 || r.u32() || r.u32()) return
  const major = r.u32()
  r.take(4)
  const version = r.u32()
  if (![1, 3, 4].includes(major) || version < 3 || version > 6) return
  const type = r.string()
  if (!['PackedScene', 'OptimizedTranslation', 'Translation'].includes(type) || r.u64()) return
  const flags = r.u32()
  if (flags & ~11) return
  r.take(52)
  if (flags & 8) r.string()
  const names = Array.from({ length: r.count() }, () => r.string())
  if (type === 'PackedScene' && !names.includes('_bundled')) return
  for (let n = r.count(); n; --n) {
    r.string()
    r.string()
    if (flags & 2) r.take(8)
  }
  let root = 0
  for (let n = r.count(); n; --n) {
    r.string()
    const offset = r.u64()
    if (offset <= root) return
    root = offset
  }
  // The root resource must be last so growing its variant array cannot move other resources.
  if (root < r.pos || root >= bytes.length) return
  r.pos = root
  if (r.string() !== type) return
  const properties = r.count()
  if (type === 'Translation') return translationTable(r, names, properties)
  if (type === 'OptimizedTranslation') return optimizedTranslation(r, names, properties)
  const labels: string[] = []
  const values: Array<string | undefined> = []
  let countOffset = 0
  let insert = 0
  let nodes = 0
  let nodesEnd = 0
  let nodeCount = 0
  for (let p = 0; p < properties; ++p) {
    const property = names[r.u32()]
    if (property !== '_bundled') {
      variant(r)
      continue
    }
    if (r.u32() !== 26) return
    for (let n = r.count(); n; --n) {
      const key = variant(r)
      if (key === 'names') {
        if (r.u32() !== 34) return
        for (let i = r.count(); i; --i) labels.push(r.string())
      } else if (key === 'variants') {
        if (r.u32() !== 30) return
        countOffset = r.pos
        for (let i = r.count(); i; --i) values.push(variant(r))
        insert = r.pos
      } else if (key === 'node_count') {
        if (r.u32() !== 3) return
        nodeCount = r.count()
      } else if (key === 'nodes') {
        if (r.u32() !== 32) return
        nodes = r.take(r.u32() * 4)
        nodesEnd = r.pos
      } else if (key === 'version') {
        if (r.u32() !== 3 || r.u32() > 3) return
      } else variant(r)
    }
  }
  if (!nodes || !insert || !nodeCount || r.u32() !== 0x43525352 || r.pos !== bytes.length) return
  const references: number[] = []
  const entries: Part['entries'] = []
  r.pos = nodes
  for (let i = 0; i < nodeCount; ++i) {
    r.take(8)
    const type = labels[r.u32()]
    r.take(8)
    for (let n = r.count(); n; --n) {
      const key = labels[r.u32()]
      const source = values[r.u32()]
      if (type && key && source && isGameSceneText(type, key, source)) {
        entries.push({ source })
        references.push(r.pos - 4)
      }
    }
    r.take(r.u32() * 4)
    if (r.pos > nodesEnd) return
  }
  if (!entries.length || r.pos !== nodesEnd) return
  return {
    entries,
    render(targets) {
      // Variant values may be shared with scripts or signal arguments. Redirect only UI properties.
      const added = new Map<number, Uint8Array>()
      let extra = 0
      references.forEach((position, index) => {
        const value = targets[index]
        if (!value?.trim() || value === entries[index].source) return
        const encoded = encoder.encode(value)
        added.set(position, encoded)
        extra += encoded.length + 9
      })
      if (!extra) return bytes
      const result = new Uint8Array(bytes.length + extra)
      result.set(bytes.subarray(0, insert))
      result.set(bytes.subarray(insert), insert + extra)
      const out = new DataView(result.buffer)
      out.setUint32(countOffset, values.length + added.size, true)
      let next = values.length
      let cursor = insert
      for (const [position, value] of added) {
        out.setUint32(position < insert ? position : position + extra, next++, true)
        out.setUint32(cursor, 5, true)
        out.setUint32(cursor + 4, value.length + 1, true)
        result.set(value, cursor + 8)
        cursor += value.length + 9
      }
      return result
    },
  }
}

function textPart(path: string, bytes: Uint8Array, target: string): Part | undefined {
  const text = decoder.decode(bytes)
  if (text.includes('\0')) return
  const part = gameAgm(path, text) ?? gameLocalization(path, text, target)
  if (!part) return
  return {
    entries: part.entries,
    render(targets, language) {
      const output = part.render(targets, language)
      return output === text ? bytes : encoder.encode(output)
    },
  }
}

function checksum(bytes: Uint8Array) {
  const hash = new Md5().appendByteArray(bytes).end(true) as Int32Array
  return new Uint8Array(hash.buffer, hash.byteOffset, 16)
}

function binary(...fields: Array<number | Uint8Array>) {
  const result = new Uint8Array(fields.reduce<number>((size, field) => size + (typeof field === 'number' ? 4 : field.length), 0))
  const out = new DataView(result.buffer)
  let pos = 0
  for (const field of fields) {
    if (typeof field === 'number') {
      out.setUint32(pos, field, true)
      pos += 4
    } else {
      result.set(field, pos)
      pos += field.length
    }
  }
  return result
}

const fontPath = 'res://nola-fallback.res'
const latinFont = /(?:^|\/)(?:Arial|Roboto|Open[ _-]?Sans|Inter|Lato|Montserrat|Ubuntu|DejaVuSans|LiberationSans|NotoSans)(?:[-_ ]?(?:Regular|Bold|Medium|Light|SemiBold|Italic|BoldItalic))?\.ttf(?:\.import)?$/i

function resourceString(text: string) {
  const bytes = encoder.encode(text + '\0')
  return binary(bytes.length, bytes)
}

function fontResource(font: Uint8Array, major: number, original?: string) {
  const magic = 0x43525352
  const type = resourceString('FontFile')
  const root = original ? resourceString('FontVariation') : type
  const header = binary(magic, 0, 0, major, 0, 3, root, 0, 0, 1, new Uint8Array(52))
  const data = resourceString('data')
  const body = binary(type, 1, 0, 31, font.length)
  const padding = new Uint8Array((-font.length) & 3)
  if (!original) {
    const table = binary(header, 1, data, 0, 1, 0)
    return binary(table, table.length + 8, 0, body, font, padding, magic)
  }
  // Keep the imported font as base_font. Only missing glyphs use the embedded fallback.
  const table = binary(header, 3, data, resourceString('base_font'), resourceString('fallbacks'),
    1, type, resourceString(original), 2, resourceString('local://NolaCJK'))
  const start = table.length + 20
  const end = start + body.length + font.length + padding.length
  return binary(table, start, 0, 0, end, 0, body, font, padding,
    root, 2, 1, 24, 3, 0, 2, 30, 1, 24, 2, 0, magic)
}

function projectFont(bytes: Uint8Array) {
  const r = new Reader(bytes)
  if (r.u32() !== 0x47464345) return
  const count = r.count()
  const setting = 'gui/theme/custom_font'
  for (let i = 0; i < count; ++i) {
    const key = r.string()
    if (key.startsWith(setting + '.')) return
    const size = r.u32()
    if (key === setting) {
      if (r.u32() !== 4) return
      const start = r.pos
      const ref = r.string()
      if (r.pos - start + 4 <= size && /^(?:uid|res):\/\//.test(ref)) return ref
      return
    }
    r.take(size)
  }
  if (r.pos !== bytes.length) return
  const key = encoder.encode(setting)
  const path = encoder.encode(fontPath)
  // project.binary uses marshalled Variant::STRING (4), not the RSRC string tag (5).
  const value = binary(4, path.length, path, new Uint8Array((-path.length) & 3))
  return binary(bytes.subarray(0, 4), count + 1, bytes.subarray(8), key.length, key, value.length, value)
}

function applyFont(bytes: Uint8Array, members: Member[], paths: Set<string>, changes: Map<Member, Uint8Array>, font: Uint8Array, major: number, replace: boolean) {
  const format = font.length >= 12 ? new Reader(font).u32() : 0
  if (format !== 0x00000100 && format !== 0x4f54544f) return
  const project = members.find(member => member.path === 'project.binary')
  let setting: string | Uint8Array | undefined
  if (project) {
    const data = bytes.subarray(project.start, project.start + project.size)
    if (!checksum(data).every((byte, i) => byte === bytes[project.record + 16 + i])) return
    try {
      setting = projectFont(data)
    } catch {
      return
    }
    if (setting instanceof Uint8Array) changes.set(project, setting)
  }
  for (const member of members) {
    if (!/\.(?:ttf|otf)\.import$/i.test(member.path) && !latinFont.test(member.path)) continue
    const data = bytes.subarray(member.start, member.start + member.size)
    if (!checksum(data).every((byte, i) => byte === bytes[member.record + 16 + i])) continue
    try {
      if (/\.import$/i.test(member.path)) {
        if (typeof setting !== 'string') continue
        const text = decoder.decode(data)
        if (!/^type="FontFile"$/m.test(text) || !/^importer="font_data_dynamic"$/m.test(text)) continue
        if (setting !== 'res://' + member.path.slice(0, -7) && setting !== text.match(/^uid="([^"]+)"$/m)?.[1]) continue
        const original = text.match(/^path="(res:\/\/\.godot\/imported\/[^"\r\n]+\.fontdata)"$/m)?.[1]
        if (!original || !paths.has(original.slice(6))) continue
        const mapped = (replace ? text : text.replace(/^type="FontFile"$/m, 'type="FontVariation"'))
          .replace(/^path="[^"\r\n]+"$/m, 'path="' + fontPath + '"')
        changes.set(member, encoder.encode(mapped))
        return fontResource(font, major, replace ? undefined : original)
      } else if (format === 0x00000100 && new Reader(data).u32() === format) {
        // Unlike imported fonts, each raw TTF requires a separate copy in the pack.
        changes.set(member, font)
      }
    } catch {
      continue
    }
  }
  if (setting instanceof Uint8Array) return fontResource(font, major)
}

function readPack(bytes: Uint8Array, target: string) {
  const r = new Reader(bytes)
  if (r.u32() !== 0x43504447) return
  const version = r.u32()
  const major = r.u32()
  if (version < 1 || version > 4 || (version === 1 ? major !== 3 : major !== 1 && major !== 4)) return
  r.take(8)
  // V1/V2 put the index before data. V3/V4 store an index offset after the file base.
  if (version >= 2 && (r.u32() & ~2)) return
  const base = version >= 2 ? r.u64() : 0
  const directory = version >= 3 ? r.u64() : version === 2 ? 96 : 84
  if (version >= 3 && (base < 40 || directory < base)) return
  r.pos = directory
  const members: Member[] = []
  const paths = new Set<string>()
  for (let n = r.count(); n; --n) {
    const path = r.string().replace(/^res:\/\//, '')
    if (!path || /[\0\\:]|(?:^|\/)\.\.?(?:\/|$)/.test(path) || paths.has(path)) return
    paths.add(path)
    const record = r.pos
    const start = base + r.u64()
    const size = r.u64()
    r.take(16)
    if (version !== 1 && r.u32() !== 0) return
    members.push({ path, record, start, size })
  }
  const allPaths = [...paths]
  const agm = allPaths.some(path => /^AGMaker\//i.test(path))
    || (paths.has('project_info.json') && allPaths.some(path => path.endsWith('.vs')))
  if (major === 1 && !agm) return
  const engine = agm ? 'ACTION GAME MAKER' : 'Godot ' + major
  const entries: Part['entries'] = []
  let previousEnd = version >= 3 ? base : r.pos
  const dataEnd = version >= 3 ? directory : bytes.length
  members.sort((a, b) => a.start - b.start || a.size - b.size)
  for (const member of members) {
    const { start, size, path, record } = member
    if (start < previousEnd || start + size > dataEnd) return
    previousEnd = start + size
    if (!/\.(?:po|csv|tsv|tscn|scn|translation)$/i.test(path)) continue
    if (/\.(?:csv|tsv)$/i.test(path) && paths.has(path + '.import')) continue
    if (/^(?:addons|debug|AGMaker\/templates)\//i.test(path)) continue
    const data = bytes.subarray(start, start + size)
    try {
      member.part = /\.(?:scn|translation)$/i.test(path) ? binaryResource(data) : textPart(path, data, target)
    } catch {
      continue
    }
    if (!member.part) continue
    if (!checksum(data).every((byte, i) => byte === bytes[record + 16 + i])) return
    for (const entry of member.part.entries) entries.push(entry)
  }
  if (!entries.length) return
  const systemFont = version >= 2 && !paths.has(fontPath.slice(6)) && !paths.has(fontPath.slice(6) + '.remap')
    && members.some(member => member.path === 'project.binary' || latinFont.test(member.path))
  return {
    engine, entries, systemFont,
    render(targets: string[], font?: Uint8Array, language = target, replace = false) {
      let index = 0
      const changes = new Map<Member, Uint8Array>()
      for (const member of members) {
        if (!member.part) continue
        const end = index + member.part.entries.length
        const output = member.part.render(targets.slice(index, end), language)
        index = end
        if (output.buffer !== bytes.buffer) changes.set(member, output)
      }
      let extra: Uint8Array | undefined
      if (systemFont && font && (replace || /^zh\b/i.test(language)
        && entries.some(({ source }, i) => targets[i] !== source && /\p{Script=Han}/u.test(targets[i])))) {
        extra = applyFont(bytes, members, paths, changes, font, major, replace)
      }
      if (!changes.size && !extra) return bytes
      let growth = 0
      for (const [member, data] of changes) growth += Math.ceil((data.length - member.size) / 16) * 16
      const extraSize = extra ? Math.ceil(extra.length / 16) * 16 : 0
      const name = encoder.encode(version === 2 ? fontPath : fontPath.slice(6))
      const padded = Math.ceil(name.length / 4) * 4
      const recordSize = extra ? 40 + padded : 0
      const result = new Uint8Array(bytes.length + growth + recordSize + extraSize)
      const out = new DataView(result.buffer)
      let cursor = 0
      let shift = version === 2 ? recordSize : 0
      if (shift) {
        result.set(bytes.subarray(0, r.pos))
        cursor = r.pos
        out.setUint32(24, base + shift, true)
      }
      for (const member of members) {
        const data = changes.get(member)
        if (!data) continue
        result.set(bytes.subarray(cursor, member.start), cursor + shift)
        result.set(data, member.start + shift)
        cursor = member.start + member.size
        shift += Math.ceil((data.length - member.size) / 16) * 16
      }
      result.set(bytes.subarray(cursor, dataEnd), cursor + shift)
      const directoryShift = version >= 3 ? growth + extraSize : 0
      if (version >= 3) {
        result.set(bytes.subarray(directory, r.pos), directory + directoryShift)
        result.set(bytes.subarray(r.pos), r.pos + directoryShift + recordSize)
        out.setUint32(32, directory + directoryShift, true)
      }
      if (extra) {
        result.set(extra, dataEnd + shift)
        out.setUint32(directory + directoryShift, members.length + 1, true)
        result.set(binary(padded, name, new Uint8Array(padded - name.length),
          dataEnd + growth - base, 0, extra.length, 0, checksum(extra), 0), r.pos + directoryShift)
      }
      shift = 0
      for (const member of members) {
        const record = member.record + directoryShift
        out.setUint32(record, member.start + shift - base, true)
        const data = changes.get(member)
        if (!data) continue
        out.setUint32(record + 8, data.length, true)
        result.set(checksum(data), record + 16)
        shift += Math.ceil((data.length - member.size) / 16) * 16
      }
      return result
    },
  }
}

export function gamePck(path: string, bytes: Uint8Array, target: string) {
  try {
    if (/\.pck$/i.test(path)) return readPack(bytes, target)
    if (/\.(?:scn|translation)$/i.test(path)) {
      const scene = binaryResource(bytes)
      if (scene) return { engine: 'Godot', entries: scene.entries, render: (targets: string[]) => scene.render(targets) }
    }
  } catch {
    return undefined
  }
}
