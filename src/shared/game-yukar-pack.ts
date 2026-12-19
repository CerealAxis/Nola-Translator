import { gameBakin, smileFont } from './game-bakin'

// Early SGB replaces the first eight bytes of a classic ZIP with YUKARPKG.
// Both SGBDAT v1 and BKNPAK v1 use the same byte transformations.
const maxResources = 32 * 1024 * 1024

function crc32(bytes: Uint8Array) {
  let crc = -1
  for (const b of bytes) {
    crc ^= b
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return ~crc >>> 0
}

async function inflate(bytes: Uint8Array, length: number) {
  const data = new Uint8Array(length)
  const stream = new Blob([new Uint8Array(bytes)]).stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  let offset = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (offset + value.length > length) {
      await reader.cancel()
      throw new RangeError()
    }
    data.set(value, offset)
    offset += value.length
  }
  if (offset !== length) throw new RangeError()
  return data
}

interface Member {
  local: number;
  start: number;
  end: number;
  central: number;
  resource?: ReturnType<typeof gameBakin>;
}

// BKNPAK v1 stores a ZIP before the bulk assets. Format reference:
// https://github.com/HNIdesu/BakinExtractor (HNIdesu, MIT).
const zipSteps = [0, 8, 7, 3, 5, 12, 11, 10, 9, 1, 2, 14, 4, 13, 6, 15]
const recordSteps = [2, 14, 4, 10, 6, 11, 3, 0, 9, 15, 7, 1, 13, 8, 12, 5]

function transform(data: Uint8Array, steps: number[], direction: 1 | -1, base = 0) {
  const output = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) {
    const idx = (base + i) & 15
    output[i] = data[i] + direction * idx * steps[idx]
  }
  return output
}

export async function gameYukarPack(path: string, bytes: Uint8Array) {
  if (bytes.length < 52) return
  const signature = new TextDecoder().decode(bytes.subarray(0, 8))
  if (/\.sgbpack$/i.test(path)) {
    if (signature === 'YUKARPKG') return readRecords(bytes, false, false)
    // SGBDAT format reference: https://aluigi.altervista.org/bms/sgbpack.bms
    if (signature !== 'SGBDAT\0\x01') return
    const zip = transform(bytes, zipSteps, -1)
    zip.set(bytes.subarray(0, 8))
    const records = await readRecords(zip, false, true)
    if (!records) return
    return {
      ...records,
      render(targets: string[]) {
        const updated = records.render(targets)
        if (updated === zip) return bytes
        const result = transform(updated, zipSteps, 1)
        result.set(bytes.subarray(0, 8))
        return result
      },
    }
  }
  if (!/\.rbpack$/i.test(path) || signature !== 'BKNPAK\0\x01') return
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = 16 + Number(header.getBigUint64(8, true))
  if (end > bytes.length || end > 96 * 1024 * 1024) return
  const sizes = [16, 17, 18 + bytes[17]].map(pos => pos + 5 + bytes[pos + 4])
  const sizeAt = sizes.find(pos => pos + 40 < end && header.getBigUint64(pos, true) === BigInt(end - pos))
  if (!sizeAt) return
  const zip = new Uint8Array(end - sizeAt)
  zip.set([80, 75, 3, 4, 20, 0, 0, 0])
  zip.set(transform(bytes.subarray(sizeAt + 8, end), zipSteps, -1, sizeAt + 8), 8)
  const records = await readRecords(zip, true, true)
  if (!records) return
  return {
    ...records,
    render(targets: string[]) {
      const updated = records.render(targets)
      if (updated === zip) return bytes
      const result = new Uint8Array(bytes.length + updated.length - zip.length)
      result.set(bytes.subarray(0, sizeAt))
      const head = new DataView(result.buffer)
      head.setBigUint64(8, BigInt(sizeAt + updated.length - 16), true)
      head.setBigUint64(sizeAt, BigInt(updated.length), true)
      result.set(transform(updated.subarray(8), zipSteps, 1, sizeAt + 8), sizeAt + 8)
      result.set(bytes.subarray(end), sizeAt + updated.length)
      return result
    },
  }
}

async function readRecords(bytes: Uint8Array, bakin: boolean, encoded: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (pos: number) => view.getUint16(pos, true)
  const u32 = (pos: number) => view.getUint32(pos, true)
  let footer = bytes.length - 22
  if (bakin) {
    while (footer > 0 && bytes.length - footer < 38 && u32(footer) !== 0x06054b50) footer--
  }
  const directory = u32(footer + 16)
  const count = u16(footer + 10)
  if (u32(footer) !== 0x06054b50 || u32(footer + 4) || footer + 22 + u16(footer + 20) !== bytes.length ||
    count !== u16(footer + 8) || directory + u32(footer + 12) !== footer) return

  const members: Member[] = []
  const entries: Array<{ source: string; target?: string }> = []
  let central = directory
  let budget = maxResources
  try {
    for (let i = 0; i < count; i++) {
      const local = u32(central + 42)
      const method = u16(central + 10)
      const size = u32(central + 20)
      const length = u32(central + 24)
      const nameSize = u16(central + 28)
      // No encryption, data descriptors, split archives or ZIP64.
      if (u32(central) !== 0x02014b50 || u16(central + 8) || u16(central + 34) ||
        (method !== 8 && method !== 0) || (!method && size !== length)) return
      if (local && (u32(local) !== 0x04034b50 || u16(local + 6))) return
      if (u16(local + 8) !== method || u32(local + 14) !== u32(central + 16) ||
        u32(local + 18) !== size || u32(local + 22) !== length || u16(local + 26) !== nameSize) return
      const name = bytes.subarray(central + 46, central + 46 + nameSize)
      if (!name.every((b, n) => bytes[local + 30 + n] === b)) return
      const start = local + 30 + nameSize + u16(local + 28)
      const end = start + size
      if (end > directory) return
      const member: Member = { local, start, end, central }
      members.push(member)
      central += 46 + nameSize + u16(central + 30) + u16(central + 32)
    }
    members.sort((a, b) => a.local - b.local)
    if (central !== footer || members.at(-1)?.end !== directory ||
      members.some((member, i) => member.local !== (i ? members[i - 1].end : 0))) return

    for (const member of members) {
      const { local, start, end } = member
      const name = new TextDecoder().decode(bytes.subarray(local + 30, local + 30 + u16(local + 26)))
      if (!(bakin ? /\.rbr$/i : /\.sgr$/i).test(name)) continue
      const length = u32(local + 22)
      budget -= length
      if (budget < 0) return
      const raw = bytes.subarray(start, end)
      const data = u16(local + 8) ? await inflate(raw, length) : raw
      if (crc32(data) !== u32(local + 14)) return
      const resource = gameBakin(name, encoded ? transform(data, recordSteps, -1) : data)
      if (!resource) continue
      member.resource = resource
      for (const entry of resource.entries) entries.push(entry)
    }
  } catch {
    return
  }
  if (!entries.length) return

  return {
    engine: bakin ? 'RPG Developer Bakin' : 'SMILE GAME BUILDER',
    entries,
    render(targets: string[]) {
      if (!targets.some((value, i) => value?.trim() && value !== entries[i]?.source)) return bytes
      const font = bakin ? undefined : smileFont(entries, targets)
      const index = new Uint8Array(bytes.subarray(directory, footer + 22))
      const table = new DataView(index.buffer)
      const parts: Uint8Array[] = []
      let size = 0
      let offset = 0
      for (const { local, central, start, end, resource } of members) {
        table.setUint32(central - directory + 42, size, true)
        const values = resource && targets.slice(offset, offset + resource.entries.length)
        offset += resource?.entries.length ?? 0
        const updateFont = font && resource && 'hasLatinFont' in resource && resource.hasLatinFont
        if (!resource || !values || (!updateFont && !values.some((value, i) => value?.trim() && value !== resource.entries[i].source))) {
          parts.push(bytes.subarray(local, end))
          size += end - local
          continue
        }
        // Only changed entries switch to ZIP's stored method. Preserve raw names and extras.
        const edited = resource.render(values, font)
        const data = encoded ? transform(edited, recordSteps, 1) : edited
        const header = new Uint8Array(bytes.subarray(local, start))
        const updated = new DataView(header.buffer)
        updated.setUint16(8, 0, true)
        updated.setUint32(14, crc32(data), true)
        updated.setUint32(18, data.length, true)
        updated.setUint32(22, data.length, true)
        index.set(header.subarray(8, 26), central - directory + 10)
        parts.push(header, data)
        size += header.length + data.length
      }
      table.setUint32(footer - directory + 16, size, true)
      // Align the following resource table to its original 16-byte phase.
      const padding = bakin ? (bytes.length - size - index.length) & 15 : 0
      const result = new Uint8Array(size + index.length + padding)
      table.setUint16(footer - directory + 20, padding, true)
      let pos = 0
      for (const part of parts) {
        result.set(part, pos)
        pos += part.length
      }
      result.set(index, pos)
      return result
    },
  }
}
