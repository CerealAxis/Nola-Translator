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
    return { magic, index, end, version, header: tail === 172 ? 50 : 53 }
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
    if (pos > end) throw new RangeError()
    if (!length) return ''
    if (bytes[pos - 1] || (width === 2 && bytes[pos - 2])) throw new RangeError()
    return (width === 2 ? utf16 : utf8).decode(bytes.subarray(start, pos - width))
  }
  const mount = string()
  const count = view.getUint32(pos, true)
  pos += 4
  if (count * (header + 4) > end - pos) return
  const members = []
  const spans: Array<{ offset: number; end: number }> = []
  for (let i = 0; i < count; i++) {
    const path = string()
    const record = pos
    pos += header
    if (!path || path.includes('\0') || pos > end) return
    const offset = Number(view.getBigUint64(record, true))
    const size = Number(view.getBigUint64(record + 8, true))
    const rawSize = Number(view.getBigUint64(record + 16, true))
    const method = header === 50 ? bytes[record + 24] : view.getUint32(record + 24, true)
    const blocks = method ? view.getUint32(pos - 5, true) : 0
    if (method) pos += 4 + blocks * 16
    const start = offset + pos - record
    if (pos > end || start + size > index || bytes[pos - 5] || !Number.isSafeInteger(rawSize)) return
    if (method ? !blocks : size !== rawSize || view.getUint32(pos - 4, true)) return
    // Local and directory headers are identical except for the offset field.
    if (view.getBigUint64(offset, true) !== 0n) return
    for (let j = 8; j < pos - record; j++) if (bytes[offset + j] !== bytes[record + j]) return
    spans.push({ offset, end: start + size })
    if (/\.locres$/i.test(path) && !/(?:^|[\\/])Engine[\\/]/i.test(mount + path)) {
      const slot = magic + 44 + Number(info.version === 9) + 32 * (method - 1)
      const codec = !method ? '' : info.version < 8 ? ['', 'zlib', 'gzip'][method]
        : utf8.decode(bytes.subarray(slot, slot + 32)).split('\0')[0].toLowerCase()
      if (method && codec !== 'zlib' && codec !== 'gzip') return
      members.push({ path, record, offset, start, size, rawSize, blocks, codec, next: pos })
    }
  }
  if (pos !== end) return
  spans.sort((a, b) => a.offset - b.offset)
  if (spans.some((span, i) => i > 0 && span.offset < spans[i - 1].end)) return
  return { ...info, members }
}

export async function gameUePak(path: string, bytes: Uint8Array) {
  if (!/\.pak$/i.test(path)) return
  try {
    const table = await directory(bytes)
    if (!table) return
    const { index, end, magic, header, members } = table
    const entries: Array<{ source: string; target?: string }> = []
    const parts: Array<typeof members[number] & {
      data: Uint8Array;
      part: NonNullable<ReturnType<typeof gameLocres>>;
      first: number;
    }> = []
    for (const member of members) {
      const packed = bytes.subarray(member.start, member.start + member.size)
      const hash = await sha1(packed)
      if (hash.some((byte, i) => byte !== bytes[member.record + header - 25 + i])) return
      let data = packed
      if (member.blocks) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
        const blockSize = view.getUint32(member.next - 4, true)
        if (!blockSize || Math.ceil(member.rawSize / blockSize) !== member.blocks ||
            member.rawSize > member.size * 1032) return
        data = new Uint8Array(member.rawSize)
        const base = table.version >= 5 ? member.offset : 0
        let cursor = member.start
        let written = 0
        for (let i = 0; i < member.blocks; i++) {
          const at = member.record + header - 1 + 16 * i
          const begin = base + Number(view.getBigUint64(at, true))
          const stop = base + Number(view.getBigUint64(at + 8, true))
          if (begin !== cursor || stop <= begin || stop > member.start + member.size) return
          const stream = new Blob([new Uint8Array(bytes.subarray(begin, stop))]).stream()
            .pipeThrough(new DecompressionStream(member.codec === 'gzip' ? 'gzip' : 'deflate'))
          const expected = Math.min(member.rawSize, written + blockSize)
          await stream.pipeTo(new WritableStream({
            write(chunk) {
              if (written + chunk.length > expected) throw new RangeError()
              data.set(chunk, written)
              written += chunk.length
            },
          }))
          if (written !== expected) return
          cursor = stop
        }
        if (cursor !== member.start + member.size || written !== member.rawSize) return
      }
      const part = gameLocres(member.path, data)
      if (!part) continue
      parts.push({ ...member, data, part, first: entries.length })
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
          // Only changed catalogs become uncompressed. Preserve all other payload offsets.
          const move = member.blocks > 0 || data.length > member.size
          changes.push({ data, offset: move ? index + extra : member.offset, member })
          if (move) extra += header + data.length
        }
        if (!changes.length) return bytes
        const removed = changes.reduce((n, { member }) => n + member.next - member.record - header, 0)
        const output = new Uint8Array(bytes.length + extra - removed)
        const view = new DataView(output.buffer)
        output.set(bytes.subarray(0, index))
        let cursor = index
        let dest = index + extra
        for (const { member, offset, data } of changes) {
          output.set(bytes.subarray(cursor, member.record), dest)
          dest += member.record - cursor
          cursor = member.next
          view.setBigUint64(dest, BigInt(offset), true)
          view.setBigUint64(dest + 8, BigInt(data.length), true)
          view.setBigUint64(dest + 16, BigInt(data.length), true)
          output.set(await sha1(data), dest + header - 25)
          view.setBigUint64(offset, 0n, true)
          output.set(output.subarray(dest + 8, dest + header), offset + 8)
          output.set(data, offset + header)
          dest += header
        }
        output.set(bytes.subarray(cursor), dest)
        const footer = magic + extra - removed
        view.setBigUint64(footer + 8, BigInt(index + extra), true)
        view.setBigUint64(footer + 16, BigInt(end - index - removed), true)
        output.set(await sha1(output.subarray(index + extra, end + extra - removed)), footer + 24)
        return output
      },
    }
  } catch {
    return undefined
  }
}
