import { selectGameCatalogs } from './game-localization'
import { unityLocale, unityText } from './game-unity-text'

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const encode = new TextEncoder()
const align = (length: number, boundary: number) => Math.ceil(length / boundary) * boundary

interface Asset {
  record: number;
  start: number;
  end: number;
  classId: number;
}

// SerializedFile has a big-endian header and a separately tagged metadata/payload byte order.
function directory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const version = view.getUint32(8)
  if (version < 17 || (version > 23 && version !== 26) || view.getUint8(16) !== 0) return
  const wide = version >= 22
  const fileSize = wide ? Number(view.getBigUint64(24)) : view.getUint32(4)
  const base = wide ? Number(view.getBigUint64(32)) : view.getUint32(12)
  let pos = wide ? 48 : 20
  const limit = pos + view.getUint32(wide ? 20 : 0)
  if (fileSize !== bytes.length || limit > base || base >= fileSize) return
  function take(size: number) {
    const start = pos
    pos += size
    if (pos > limit) throw new RangeError()
    return start
  }
  const u32 = () => view.getUint32(take(4), true)
  const endVersion = bytes.indexOf(0, pos)
  if (endVersion <= pos || endVersion - pos > 80 || endVersion >= limit) return
  pos = endVersion + 1
  if (u32() === 0xfffffffe) return // Editor-only fields precede the object name on NoTarget.
  const hasTree = bytes[take(1)]
  if (hasTree > 1 || (version >= 23 && !hasTree)) return
  const typeCount = u32()
  if (typeCount > (limit - pos) / 23) return
  const classes: number[] = []
  for (let i = 0; i < typeCount; i++) {
    const classId = u32()
    classes.push(classId)
    take(3 + 16 + (classId === 114 ? 16 : 0))
    if (!hasTree) continue
    if (version >= 23) {
      // Each tree has a structure hash and a byte count (zero for external type trees).
      take(16)
      take(u32())
    } else {
      const nodes = u32()
      const strings = u32()
      take(nodes * (version >= 19 ? 32 : 24) + strings)
    }
    if (version >= 21) take(u32() * 4)
  }
  if (!classes.includes(49)) return
  const count = u32()
  if (count > 500000) return
  const objects: Asset[] = []
  for (let i = 0; i < count; i++) {
    pos = align(pos, 4)
    take(8) // Preserve the PathID used by all references.
    const record = pos
    const start = base + (wide ? Number(view.getBigUint64(take(8), true)) : u32())
    const end = start + u32()
    const classId = classes[u32()]
    if (end > fileSize || classId === undefined) return
    objects.push({ record, start, end, classId })
  }
  objects.sort((a, b) => a.start - b.start || a.end - b.end)
  if (objects.some((asset, i) => i > 0 && asset.start < objects[i - 1].end)) return
  return { objects, view, base, wide }
}

function textAsset(bytes: Uint8Array, view: DataView, asset: Asset) {
  const { start, end } = asset
  const nameLength = view.getUint32(start, true)
  const lengthField = start + 4 + align(nameLength, 4)
  if (!nameLength || lengthField + 4 > end) return
  const name = utf8.decode(bytes.subarray(start + 4, start + 4 + nameLength))
  const size = view.getUint32(lengthField, true)
  const offset = lengthField + 4
  if (!size || (end - offset !== size && end - offset !== align(size, 4))) return
  const script = utf8.decode(bytes.subarray(offset, offset + size))
  const bom = script.startsWith('\uFEFF') ? '\uFEFF' : ''
  const lang = unityLocale(name)
  const catalog = lang && 'StreamingAssets/Localization/' + lang + '.json'
  return { name, catalog, lengthField, bom, text: script.slice(bom.length), padded: end % 4 === 0 }
}

function serialized(bytes: Uint8Array, source: string, target: string) {
  const table = directory(bytes)
  if (!table) return
  const { objects, view, base, wide } = table
  const texts = objects.flatMap(asset => {
    if (asset.classId !== 49) return []
    try {
      const text = textAsset(bytes, view, asset)
      return text ? [{ asset, ...text }] : []
    } catch {
      // TextAsset also holds arbitrary binary data.
      return []
    }
  })
  const selected = selectGameCatalogs(texts.map(item => item.catalog || ''), source, target)
  const entries: Array<{ source: string; target?: string }> = []
  const updates = new Map<Asset, (targets: string[], language: string) => Uint8Array | undefined>()
  let engine = 'Unity'
  for (const { asset, name, catalog, text, lengthField, bom, padded } of texts) {
    if (catalog && !selected.has(catalog)) continue
    let part
    try {
      part = unityText(name, text, source, target)
    } catch {
      continue
    }
    if (!part) continue
    if (part.engine === 'RPG Maker Unite') engine = part.engine
    const first = entries.length
    if (first + part.entries.length > 200000) return
    for (const entry of part.entries) entries.push(entry)
    updates.set(asset, (targets, language) => {
      const values = targets.slice(first, first + part.entries.length)
      if (!values.some(value => value?.trim())) return
      const output = part.render(values, language)
      if (output === text) return
      const data = encode.encode(bom + output)
      const prefix = lengthField - asset.start
      const result = new Uint8Array(prefix + 4 + (padded ? align(data.length, 4) : data.length))
      result.set(bytes.subarray(asset.start, lengthField))
      new DataView(result.buffer).setUint32(prefix, data.length, true)
      result.set(data, prefix + 4)
      return result
    })
  }
  if (!entries.length) return
  return {
    engine, entries,
    render(targets: string[], language = target) {
      const changes = new Map<Asset, Uint8Array>()
      let size = bytes.length
      for (const [asset, write] of updates) {
        const data = write(targets, language)
        if (!data) continue
        changes.set(asset, data)
        size += align(data.length - (asset.end - asset.start), 8)
      }
      if (!changes.size) return bytes
      // Preserve all uninterpreted objects and metadata. Each changed object's storage is
      // rounded to the original 8-byte grid, independently of its logical byte count.
      const result = new Uint8Array(size)
      const out = new DataView(result.buffer)
      result.set(bytes.subarray(0, base))
      if (wide) out.setBigUint64(24, BigInt(size))
      else out.setUint32(4, size)
      let cursor = base
      let shift = 0
      for (const asset of objects) {
        const { start, end, record } = asset
        const data = changes.get(asset)
        if (wide) out.setBigUint64(record, BigInt(start - base + shift), true)
        else out.setUint32(record, start - base + shift, true)
        if (!data) continue
        out.setUint32(record + (wide ? 8 : 4), data.length, true)
        result.set(bytes.subarray(cursor, start), cursor + shift)
        result.set(data, start + shift)
        cursor = end
        shift += align(data.length - (end - start), 8)
      }
      result.set(bytes.subarray(cursor), cursor + shift)
      return result
    },
  }
}

export function gameUnityAssets(path: string, bytes: Uint8Array, source: string, target: string) {
  try {
    if (/(?:\.assets|(?:^|[\\/])level\d+)$/i.test(path)) return serialized(bytes, source, target)
    const name = path.match(/(?:^|[\\/])RPGMaker[\\/]Storage[\\/].*[\\/]([^\\/]+)\.json$/i)?.[1]
    if (!name) return
    const raw = utf8.decode(bytes)
    const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
    const part = unityText(name, raw.slice(bom.length), source, target)
    if (part?.engine !== 'RPG Maker Unite') return
    return {
      engine: part.engine, entries: part.entries,
      render: (targets: string[], language = target) => targets.some(value => value?.trim())
        ? encode.encode(bom + part.render(targets, language)) : bytes,
    }
  } catch {
    return undefined
  }
}
