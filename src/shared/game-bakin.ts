// Layout widgets have nested offsets. Leave their storage and binding names intact.
function layoutLabels(bytes: Uint8Array) {
  const entries: { source: string; utf8Limit: number }[] = []
  const starts: number[] = []
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let zeros = 0
  for (let i = 39; i < bytes.length; i++) {
    if (!bytes[i]) { zeros++; continue }
    const length = bytes[i]
    const end = i + 1 + length
    const possible = zeros >= 16 && length < 128 && bytes[end] === 0
    zeros = 0
    if (!possible) continue
    const nameSize = bytes[end + 1]
    const nameEnd = end + 2 + nameSize
    if (!nameSize || nameSize > 80 || bytes[nameEnd] !== 0) continue
    try {
      const name = decoder.decode(bytes.subarray(end + 2, nameEnd))
      if (!/^[\w ]+ Text$/.test(name)) continue
      const source = decoder.decode(bytes.subarray(i + 1, end))
      if (!/\p{L}/u.test(source) || /[\0\\]/.test(source)) continue
      starts.push(i + 1)
      entries.push({ source, utf8Limit: length })
    } catch { continue }
  }
  if (!entries.length) return
  return {
    engine: 'RPG Developer Bakin',
    entries,
    render(targets: string[]) {
      const result = bytes.slice()
      const encoder = new TextEncoder()
      starts.forEach((start, i) => {
        if (!targets[i]?.trim() || targets[i] === entries[i].source) return
        const data = encoder.encode(targets[i])
        if (data.length > entries[i].utf8Limit) throw new RangeError('gameTextTooLong')
        result.fill(32, start, start + entries[i].utf8Limit)
        result.set(data, start)
      })
      return result
    },
  }
}

// SGB loads a named Windows font instead of the bundled font.ttf when gameFont is set.
export function smileFont(entries: { source: string }[], targets: string[]) {
  let han = false
  for (let i = 0; i < entries.length; i++) {
    const value = targets[i]
    if (!value || value === entries[i].source) continue
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value)) return 'Yu Gothic'
    if (/\p{Script=Hangul}/u.test(value)) return 'Malgun Gothic'
    if (/\p{Script=Han}/u.test(value)) han = true
  }
  return han ? 'Microsoft YaHei' : undefined
}

// Unpacked YUKAR v6 records. Each payload has a 32-bit size, a separate
// 16-bit record type and UTF-8 strings prefixed with a 7-bit encoded length.
export function gameBakin(path: string, bytes: Uint8Array) {
  const smile = /\.sgr$/i.test(path)
  if ((!smile && !/\.rbr$/i.test(path)) || bytes.length < 17) return
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const encoder = new TextEncoder()
  if (decoder.decode(bytes.subarray(0, 5)) !== 'YUKAR' || view.getUint32(5, true) !== 6) return
  if (/(?:^|[\\/])Layout\.rbr$/i.test(path) && bytes.length >= 39 && view.getUint16(21, true) === 0x2004 &&
      view.getUint32(17, true) === bytes.length - 23) return layoutLabels(bytes)
  if (smile && (![7, 9].includes(view.getUint16(11, true)) || view.getUint32(13, true) !== 6)) return
  const entries: { source: string; target?: string }[] = []
  const ranges: { chunk: number; start: number; end: number; section?: number; entry?: number }[] = []
  let hasLatinFont = false
  for (let chunk = 17; chunk < bytes.length;) {
    const end = chunk + 6 + view.getUint32(chunk, true)
    const kind = view.getUint16(chunk + 4, true)
    if (end > bytes.length) throw new RangeError()
    let cursor = chunk + 22
    function string(include: boolean, section?: number) {
      const start = cursor
      let length = 0
      for (let shift = 0; ; shift += 7) {
        if (cursor >= end || shift > 28) throw new RangeError()
        const next = bytes[cursor++]
        length += (next & 127) * 2 ** shift
        if (next < 128) break
      }
      cursor += length
      if (cursor > end) throw new RangeError()
      if (!include || !length) return
      const source = decoder.decode(bytes.subarray(cursor - length, cursor))
      if (!source.trim() || source.includes('\0')) return
      ranges.push({ chunk, start, end: cursor, section, entry: entries.length })
      entries.push({ source })
    }
    if (kind === 0x710) {
      string(false) // Event sheet name
      cursor += smile ? 4 : 6
      if (cursor + 4 > end) throw new RangeError()
      const count = view.getUint32(cursor, true)
      cursor += 4
      commands: for (let i = 0; i < count; i++) {
        if (cursor + 8 >= end) throw new RangeError()
        const command = view.getUint32(cursor, true)
        cursor += 8
        if (smile) {
          // SGB packs argument types into pairs of bits, least significant first.
          if (cursor + 4 > end) throw new RangeError()
          let packed = view.getUint32(cursor, true)
          cursor += 4
          for (let arg = 0; packed; arg++, packed >>>= 2) {
            switch (packed & 3) {
              case 1: cursor += 4; break
              case 2: cursor += 16; break
              case 3: string(command === 30 || (arg === 0 && [29, 43, 44].includes(command))); break
              default: break commands
            }
            if (cursor > end) throw new RangeError()
          }
          continue
        }
        const types = cursor
        while (cursor < end && bytes[cursor]) cursor++
        const stop = cursor++
        for (let arg = types; arg < stop; arg++) {
          switch (bytes[arg]) {
            case 1: case 8: cursor += 4; break
            case 2: cursor += 16; break
            case 3: case 4: string(arg === types && (command === 29 || command === 43)); break
            default: break commands // Unknown layout. Leave the remainder of this sheet intact.
          }
        }
        if (cursor > end) throw new RangeError()
      }
    } else if (smile && [0x100, 0x200, 0x400, 0x500, 0x600, 0x800].includes(kind)) {
      string(true)
      if (kind === 0x100 && /(?:^|[\\/])GameSettings\.sgr$/i.test(path)) {
        // SGB v6 stores the three title labels inside a separately sized section.
        for (let section = cursor; section + 176 <= end; section++) {
          const stop = section + 4 + view.getUint32(section, true)
          if (stop > end || stop < section + 176 || view.getUint32(section + 4, true) !== 2 ||
              bytes[section + 34] !== 35 || bytes[stop - 48] !== 7 || bytes[stop - 47] !== 35) continue
          cursor = section + 117
          const before = entries.length
          for (let i = 0; i < 3; i++) string(true, section)
          if (cursor === stop - 56) {
            // The title section is followed by terms, a GUID array, more terms and three GUIDs.
            cursor = stop
            try {
              for (let i = 0; i < 16; i++) string(false)
              cursor += 4 + view.getUint32(cursor, true) * 16
              for (let i = 0; i < 17; i++) string(false)
              cursor += 48
              const start = cursor
              string(false)
              const font = decoder.decode(bytes.subarray(start + 1, cursor))
              // Leave custom fonts, native CJK families and the default bundled font alone.
              if (/^(?:Sylfaen|Times New Roman|Arial|Calibri|Cambria|Verdana|Tahoma|Segoe UI|Georgia|Courier New|Comic Sans MS)$/i.test(font)) {
                hasLatinFont = true
                ranges.push({ chunk, start, end: cursor })
              }
            } catch {
              // Older settings may end before the font field.
            }
            break
          }
          ranges.length = entries.length = before
        }
      }
      if (kind === 0x800) cursor += 32 // model and effect IDs
      if (kind === 0x400 || kind === 0x500 || kind === 0x800) string(true)
    } else if (kind === 0xc00 && /(?:^|[\\/])NItem\.rbr$/i.test(path)) {
      string(true)
      if (bytes[cursor] === 0 && bytes[cursor + 1] === 0) {
        cursor += 18
        string(true)
      }
    } else if ((kind === 0xd00 && /(?:^|[\\/])NSkill\.rbr$/i.test(path)) ||
      (kind === 0xe00 && /(?:^|[\\/])Attribute\.rbr$/i.test(path)) ||
      (kind === 0xf00 && /(?:^|[\\/])Condition\.rbr$/i.test(path))) {
      string(true)
    } else if (kind === 0x100 && /(?:^|[\\/])GameSettings\.rbr$/i.test(path)) {
      string(true)
      if (view.getUint16(11, true) === 74) {
        // Bakin 74 stores menu terms after the starting party and variable definitions.
        const before = entries.length
        function word() {
          if (cursor + 4 > end) throw new RangeError()
          cursor += 4
          return view.getUint32(cursor - 4, true)
        }
        function terms(count: number) {
          for (let i = 0; i < count; i++) string(true)
        }
        try {
          cursor += 2
          const party = word()
          cursor += party * 16
          const members = word()
          cursor += members * 20 + 28
          const variableBytes = word()
          const variablesEnd = cursor + variableBytes
          for (let i = word(); i > 0; i--) {
            const size = word()
            cursor += size
          }
          if (cursor !== variablesEnd) throw new RangeError()
          cursor += 96
          terms(9) // currency, inn and shop
          if (word() !== 17) throw new RangeError()
          terms(17)
          cursor += 16
          terms(89) // menus and battle messages
          cursor += 160
          if (word() !== 144 || bytes[cursor + 25] !== 7 || bytes[cursor + 100] !== 7) {
            throw new RangeError()
          }
          cursor += 144
          terms(16) // options
          cursor += 4
          terms(17) // title labels, state messages, level and experience
        } catch {
          // Variants with a different settings layout still have a readable title.
          entries.length = ranges.length = before
        }
      }
    }
    chunk = end
  }
  if (!entries.length) return
  return {
    engine: smile ? 'SMILE GAME BUILDER' : 'RPG Developer Bakin',
    entries,
    hasLatinFont,
    render(targets: string[], font = hasLatinFont ? smileFont(entries, targets) : undefined) {
      const parts: Uint8Array[] = []
      const sizes = new Map<number, number>()
      const sections = new Map<number, number>()
      let offset = 0
      let size = 0
      let last = -1
      let header = 0
      ranges.forEach(({ chunk, start, end, section, entry }) => {
        const target = entry === undefined ? font : targets[entry]
        if (!target?.trim() || (entry !== undefined && target === entries[entry].source)) return
        if (chunk !== last) {
          last = chunk
          header = size + chunk - offset
          sizes.set(header, view.getUint32(chunk, true))
        }
        const data = encoder.encode(target)
        const prefix = []
        for (let n = data.length; ; n >>>= 7) {
          prefix.push(n < 128 ? n : 128 | (n & 127))
          if (n < 128) break
        }
        parts.push(bytes.subarray(offset, start), Uint8Array.from(prefix), data)
        sizes.set(header, sizes.get(header)! + prefix.length + data.length - (end - start))
        if (section !== undefined) {
          const inner = sections.get(section) ?? size + section - offset
          sections.set(section, inner)
          const length = sizes.get(inner) ?? view.getUint32(section, true)
          sizes.set(inner, length + prefix.length + data.length - (end - start))
        }
        size += start - offset + prefix.length + data.length
        offset = end
      })
      if (!parts.length) return bytes
      parts.push(bytes.subarray(offset))
      const result = new Uint8Array(size + bytes.length - offset)
      let pos = 0
      for (const part of parts) {
        result.set(part, pos)
        pos += part.length
      }
      const output = new DataView(result.buffer)
      sizes.forEach((length, index) => output.setUint32(index, length, true))
      return result
    },
  }
}
