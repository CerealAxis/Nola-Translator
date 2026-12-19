import { selectGameCatalogs } from './game-localization'
import { gameLocres } from './game-locres'

const utf8 = new TextDecoder('utf-8', { fatal: true })
const utf16 = new TextDecoder('utf-16le', { fatal: true })
const sha1 = async (data: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest('SHA-1', new Uint8Array(data)))

// Legacy FPakInfo puts the magic after the encryption fields. Version 8 shipped
// with two compression-name table sizes and two different method field widths.
function footer(view: DataView) {
  for (const tail of [44, 172, 204, 205]) {
    const magic = view.byteLength - tail
    if (magic < 17 || view.getUint32(magic, true) !== 0x5a6f12e1) continue
    const version = view.getUint32(magic + 4, true)
    if (tail === 44 ? version < 4 || version > 7 : version !== (tail === 205 ? 9 : 8)) continue
    if (version === 9 && view.getUint8(magic + 44)) return
    const end = magic - (version >= 7 ? 17 : 1)
    for (let i = end; i < magic; i++) if (view.getUint8(i)) return
    const index = Number(view.getBigUint64(magic + 8, true))
    if (index + Number(view.getBigUint64(magic + 16, true)) !== end) return
    return { magic, index, end, header: tail === 172 ? 50 : 53 }
  }
}

async function directory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const info = footer(view)
  if (!info) return
  const { magic, index, end, header } = info
  const hash = await sha1(bytes.subarray(index, end))
  if (hash.some((byte, i) => byte !== bytes[magic + 24 + i])) return
  let pos = index
  function string() {
    const length = view.getInt32(pos, true)
    const start = pos + 4
    const width = length < 0 ? 2 : 1
    pos = start + Math.abs(length) * width
    if (pos > end || Math.abs(length) > 65536) throw new RangeError()
    if (!length) return ''
    if (bytes[pos - 1] || (width === 2 && bytes[pos - 2])) throw new RangeError()
    return (width === 2 ? utf16 : utf8).decode(bytes.subarray(start, pos - width))
  }
  const mount = string()
  const count = view.getUint32(pos, true)
  pos += 4
  if (count > 500000 || count * (header + 4) > end - pos) return
  const members = []
  const spans: Array<{ offset: number; end: number }> = []
  for (let i = 0; i < count; i++) {
    const path = string()
    const record = pos
    pos += header
    if (!path || path.includes('\0') || pos > end) return
    const offset = Number(view.getBigUint64(record, true))
    const size = Number(view.getBigUint64(record + 8, true))
    const start = offset + header
    if (start + size > index || size !== Number(view.getBigUint64(record + 16, true))) return
    const method = header === 50 ? bytes[record + 24] : view.getUint32(record + 24, true)
    if (method || bytes[pos - 5] || view.getUint32(pos - 4, true)) return
    // Local and directory headers are identical except for the offset field.
    if (view.getBigUint64(offset, true) !== 0n) return
    for (let j = 8; j < header; j++) if (bytes[offset + j] !== bytes[record + j]) return
    spans.push({ offset, end: start + size })
    if (/\.locres$/i.test(path) && !/(?:^|[\\/])Engine[\\/]/i.test(mount + path)) {
      members.push({ path, record, offset, start, size })
    }
  }
  if (pos !== end) return
  spans.sort((a, b) => a.offset - b.offset)
  if (spans.some((span, i) => i > 0 && span.offset < spans[i - 1].end)) return
  return { ...info, members }
}

export async function gameUePak(path: string, bytes: Uint8Array, source: string, target: string) {
  if (!/\.pak$/i.test(path)) return
  try {
    const table = await directory(bytes)
    if (!table) return
    const { index, end, magic, header, members } = table
    const selected = selectGameCatalogs(members.map(item => item.path), source, target)
    const entries: Array<{ source: string; target?: string }> = []
    const parts: Array<typeof members[number] & {
      data: Uint8Array;
      part: NonNullable<ReturnType<typeof gameLocres>>;
      first: number;
    }> = []
    for (const member of members) {
      if (!selected.has(member.path)) continue
      const data = bytes.subarray(member.start, member.start + member.size)
      const hash = await sha1(data)
      if (hash.some((byte, i) => byte !== bytes[member.start - 25 + i])) return
      const part = gameLocres(member.path, data)
      if (!part) continue
      parts.push({ ...member, data, part, first: entries.length })
      if (entries.length + part.entries.length > 200000) return
      for (const entry of part.entries) entries.push(entry)
    }
    if (!entries.length) return
    return {
      engine: 'Unreal Engine', entries,
      async render(targets: string[]) {
        const changes = []
        let extra = 0
        for (const member of parts) {
          const { first, part } = member
          const data = part.render(targets.slice(first, first + part.entries.length))
          if (data === member.data) continue
          // Move growing resources to the old index boundary. Other payloads keep their alignment.
          const grow = data.length > member.size
          changes.push({ data, offset: grow ? index + extra : member.offset, record: member.record })
          if (grow) extra += header + data.length
        }
        if (!changes.length) return bytes
        const output = new Uint8Array(bytes.length + extra)
        output.set(bytes.subarray(0, index))
        output.set(bytes.subarray(index), index + extra)
        const view = new DataView(output.buffer)
        for (const { record, offset, data } of changes) {
          const entry = record + extra
          view.setBigUint64(entry, BigInt(offset), true)
          view.setBigUint64(entry + 8, BigInt(data.length), true)
          view.setBigUint64(entry + 16, BigInt(data.length), true)
          output.set(await sha1(data), entry + header - 25)
          view.setBigUint64(offset, 0n, true)
          output.set(output.subarray(entry + 8, entry + header), offset + 8)
          output.set(data, offset + header)
        }
        view.setBigUint64(magic + extra + 8, BigInt(index + extra), true)
        output.set(await sha1(output.subarray(index + extra, end + extra)), magic + extra + 24)
        return output
      },
    }
  } catch {
    return undefined
  }
}
