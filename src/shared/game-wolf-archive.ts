interface WolfResource {
  engine: string
  entries: Array<{ source: string; target?: string }>
  wolfSettings?: boolean
  render(targets: string[], language?: string): Uint8Array
}

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function integer(data: DataView, offset: number) {
  const value = Number(data.getBigUint64(offset, true))
  if (!Number.isSafeInteger(value)) throw new RangeError()
  return value
}

// DXArchive stores the frequency deltas MSB first, followed by LSB-first codes.
function huffman(bytes: Uint8Array) {
  let bit = 0
  function read(width: number) {
    if (bit + width > bytes.length * 8) throw new RangeError()
    let value = 0
    while (width--) {
      value = value * 2 + ((bytes[Math.floor(bit / 8)] >> (7 - bit % 8)) & 1)
      bit++
    }
    return value
  }
  const length = read(read(6) + 1)
  const stored = read(read(6) + 1)
  if (length > stored * 8 || stored > bytes.length) throw new RangeError()
  const weights: number[] = []
  for (let i = 0; i < 256; i++) {
    const width = (read(3) + 1) * 2
    const sign = read(1) ? -1 : 1
    const weight = (weights[i - 1] ?? 0) + sign * read(width)
    if (weight < 0 || weight > 65535) throw new RangeError()
    weights.push(weight)
  }
  bit = Math.ceil(bit / 8) * 8
  if (bit / 8 + stored !== bytes.length) throw new RangeError()

  const queue = weights.map((_, i) => i)
  const children: number[] = []
  while (queue.length > 1) {
    queue.sort((a, b) => weights[b] - weights[a] || b - a)
    const left = queue.pop()!
    const right = queue.pop()!
    children.push(left, right)
    queue.push(weights.length)
    weights.push(weights[left] + weights[right])
  }
  const output = new Uint8Array(length)
  for (let i = 0; i < length; i++) {
    let node = queue[0]
    while (node >= 256) {
      if (bit >= bytes.length * 8) throw new RangeError()
      node = children[(node - 256) * 2 + ((bytes[Math.floor(bit / 8)] >> (bit % 8)) & 1)]
      bit++
    }
    output[i] = node
  }
  return output
}

function expand(bytes: Uint8Array, length: number) {
  const data = view(bytes)
  if (data.getUint32(0, true) !== length || data.getUint32(4, true) !== bytes.length) throw new RangeError()
  const escape = bytes[8]
  // Validate all back references before allocating the declared size.
  function decode(output?: Uint8Array) {
    let out = 0
    let pos = 9
    while (pos < bytes.length) {
      const literal = bytes[pos++]
      if (literal !== escape || bytes[pos] === escape) {
        if (literal === escape) pos++
        if (output) output[out] = literal
        out++
        continue
      }
      let code = bytes[pos++]
      if (code > escape) code--
      const width = (code & 3) + 1
      const count = 4 + (code >> 3) + (code & 4 ? bytes[pos++] * 32 : 0)
      if (width > 3 || pos + width > bytes.length) throw new RangeError()
      let distance = 1
      for (let i = 0; i < width; i++) distance += bytes[pos++] << (i * 8)
      if (distance > out || out + count > length) throw new RangeError()
      if (output) {
        for (let i = 0; i < count; i++) output[out + i] = output[out + i - distance]
      }
      out += count
    }
    if (out !== length) throw new RangeError()
  }
  decode()
  const output = new Uint8Array(length)
  decode(output)
  return output
}

export function gameWolfArchive(
  bytes: Uint8Array,
  parse: (name: string, data: Uint8Array) => WolfResource | undefined,
): WolfResource | undefined {
  if (bytes.length < 64 || view(bytes).getUint32(0, true) !== 0x00085844) return
  const header = view(bytes)
  const flags = header.getUint32(44, true)
  // DXA v8 must explicitly mark the archive as unencrypted.
  if (flags !== 1 && flags !== 3) return
  const base = integer(header, 8)
  const end = integer(header, 16)
  const files = integer(header, 24)
  const dirs = integer(header, 32)
  const size = header.getUint32(4, true)
  if (base < 64 || base > end || end >= bytes.length || dirs >= size || files >= dirs ||
      (dirs - files) % 72 || (size - dirs) % 32) return
  const tail = bytes.subarray(end)
  const index = flags === 3 ? tail : expand(huffman(tail), size)
  if (index.length !== size) return
  const table = view(index)
  const edge = bytes[48] * 1024
  const resources: Array<{
    record: number; start: number; end: number; resource?: WolfResource; data?: Uint8Array
  }> = []
  const decoder = new TextDecoder(header.getUint32(40, true) === 932 ? 'shift-jis' : 'utf-8')
  function fileName(record: number) {
    const offset = integer(table, record)
    const start = offset + 4 + 4 * table.getUint16(offset, true)
    const stop = index.indexOf(0, start)
    if (stop < start || stop >= files) throw new RangeError()
    return decoder.decode(index.subarray(start, stop))
  }
  const parents = new Map<number, string>()
  for (let dir = dirs; dir < size; dir += 32) {
    const self = files + integer(table, dir)
    const count = integer(table, dir + 16)
    const first = files + integer(table, dir + 24)
    if (self >= dirs || (self - files) % 72 || !(table.getUint32(self + 8, true) & 16)) return
    if (first + count * 72 > dirs || (first - files) % 72) return
    const folder = dir === dirs ? '' : fileName(self)
    for (let i = 0; i < count; i++) {
      const record = first + i * 72
      if (parents.has(record)) return
      parents.set(record, folder)
    }
  }
  // Read Game.dat before maps so a reopened legacy package uses the saved code page.
  const recordsByType: number[] = []
  for (let record = files; record < dirs; record += 72) {
    if (table.getUint32(record + 8, true) & 16) continue
    if (/^Game\.dat$/i.test(fileName(record))) recordsByType.unshift(record)
    else recordsByType.push(record)
  }
  for (const record of recordsByType) {
    const start = base + integer(table, record + 40)
    const length = integer(table, record + 48)
    const lz = table.getBigInt64(record + 56, true) !== -1n
    const huff = table.getBigInt64(record + 64, true) !== -1n
    const packed = lz ? integer(table, record + 56) : length
    const coded = huff ? integer(table, record + 64) : packed
    const middle = huff && bytes[48] !== 255 ? Math.max(0, packed - 2 * edge) : 0
    const stop = start + coded + middle
    if (stop > end) return
    const name = fileName(record)
    const folder = parents.get(record)
    if (folder === undefined) return
    const member = { record, start, end: stop }
    const events = /^(?:CommonEvent|Game)\.dat$/i.test(name) && (!folder || /^BasicData$/i.test(folder))
    if (!events && (!/\.mps$/i.test(name) || /^AutoBackup/i.test(folder))) {
      resources.push(member)
      continue
    }
    let data = bytes.subarray(start, start + coded)
    if (huff) {
      const outer = huffman(data)
      if (outer.length + middle !== packed) return
      if (middle) {
        data = new Uint8Array(packed)
        data.set(outer.subarray(0, edge))
        data.set(bytes.subarray(start + coded, stop), edge)
        data.set(outer.subarray(edge), edge + middle)
      } else data = outer
    }
    if (lz) data = expand(data, length)
    const resource = parse((folder || 'BasicData') + '/' + name, data)
    resources.push(resource ? { ...member, resource, data } : member)
  }
  resources.sort((a, b) => a.start - b.start || a.end - b.end)
  if (resources.some((file, i) => i && resources[i - 1].end > file.start)) return
  // A standalone audio or graphics pack is readable even when there are no text entries.
  const entries = resources.flatMap(file => file.resource?.entries ?? [])
  return {
    engine: 'WOLF RPG Editor',
    entries,
    wolfSettings: resources.some(file => file.resource?.wolfSettings),
    render(targets, language) {
      const directory = new Uint8Array(index)
      const records = view(directory)
      let next = 0
      let cursor = base
      let changed = false
      const parts = resources.map(({ record, start, end, resource, data }) => {
        let part = bytes.subarray(start, end)
        if (resource) {
          const output = resource.render(targets.slice(next, next + resource.entries.length), language)
          next += resource.entries.length
          if (output !== data) {
            changed = true
            part = output
            records.setBigUint64(record + 48, BigInt(part.length), true)
            directory.fill(255, record + 56, record + 72)
          }
        }
        records.setBigUint64(record + 40, BigInt(cursor - base), true)
        const offset = cursor
        cursor += Math.ceil(part.length / 4) * 4
        return { part, offset }
      })
      if (!changed) return bytes
      const output = new Uint8Array(cursor + size)
      output.set(bytes.subarray(0, base))
      for (const { part, offset } of parts) output.set(part, offset)
      output.set(directory, cursor)
      view(output).setBigUint64(16, BigInt(cursor), true)
      view(output).setUint32(44, 3, true)
      return output
    },
  }
}
