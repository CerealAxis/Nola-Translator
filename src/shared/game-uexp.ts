// Cooked UE4 TextProperty with a base history, empty namespace and generated localization key.
// Keep each property's serialized size fixed so export offsets in the companion .uasset stay valid.
export function gameUexp(path: string, bytes: Uint8Array) {
  if (!/\.uexp$/i.test(path) || /(?:^|\/)Engine\//i.test(path)) return
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const i32 = (p: number) => data.getInt32(p, true)
  const entries: { source: string; fixedBytes: number }[] = []
  const indexes = new Map<string, number>()
  const fields: { start: number; end: number; key: number; index: number }[] = []
  const ascii = new TextDecoder()
  const wide = new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true })
  for (let pos = bytes.indexOf(33, 19); pos >= 0 && pos + 41 < bytes.length; pos = bytes.indexOf(33, pos + 1)) {
    if (i32(pos) !== 33 || bytes[pos + 36] !== 0) continue
    const namespace = bytes[pos - 5] === 1 ? 5 : 4
    const start = pos - namespace
    if (i32(start) !== namespace - 4 || bytes[pos - 1] || bytes[start - 1] || i32(start - 5) !== 0) continue
    const count = i32(pos + 37)
    const end = pos + 41 + (count < 0 ? -2 * count : count)
    if (!count || end > bytes.length || end - pos > 65536 || bytes[end - 1] ||
        i32(start - 14) !== end - start + 5 || i32(start - 10) || bytes[start - 6]) continue
    const key = ascii.decode(bytes.subarray(pos + 4, pos + 36))
    if (!/^[A-F0-9]{32}$/.test(key)) continue
    const raw = bytes.subarray(pos + 41, end - (count < 0 ? 2 : 1))
    if (count < 0 ? bytes[end - 2] : raw.some(c => c > 127)) continue
    const source = (count < 0 ? wide : ascii).decode(raw)
    if (!/\p{L}/u.test(source) || source.includes('\0')) continue
    const id = key + ':' + source
    let index = indexes.get(id)
    if (index === undefined) {
      index = entries.length
      indexes.set(id, index)
      entries.push({ source, fixedBytes: end - start - 45 })
    } else {
      entries[index].fixedBytes = Math.min(entries[index].fixedBytes, end - start - 45)
    }
    fields.push({ start, end, key: pos, index })
    pos = end - 1
  }
  if (!entries.length) return
  return {
    engine: 'Unreal Engine 4',
    entries,
    render(targets: string[]) {
      const result = bytes.slice()
      const out = new DataView(result.buffer)
      for (const { start, end, key, index } of fields) {
        const target = targets[index]
        if (!target?.trim() || target === entries[index].source) continue
        const width = /[^\x00-\x7f]/.test(target) ? 2 : 1
        // Unreal accepts either an empty FString or a single null for the empty namespace.
        const available = end - start - 4 - 41
        const extra = width === 1 ? Number(available > target.length + 1) : available % 2
        const units = (available - extra) / width
        if (target.includes('\0') || target.length + 1 > units) throw new RangeError('gameTextTooLong')
        result.fill(0, start, end)
        out.setInt32(start, extra, true)
        const to = start + 4 + extra
        result.set(bytes.subarray(key, key + 37), to)
        out.setInt32(to + 37, width === 2 ? -units : units, true)
        for (let i = 0; i < units - 1; i++) {
          const code = i < target.length ? target.charCodeAt(i) : 32
          if (width === 2) out.setUint16(to + 41 + 2 * i, code, true)
          else result[to + 41 + i] = code
        }
      }
      return result
    },
  }
}
