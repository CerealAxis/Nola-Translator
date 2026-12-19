// RPG Maker 2000/2003 LCF chunks use big-endian base-128 integers.
// Extract messages into EasyRPG language packs so the original code page stays intact.
class Reader {
  private offset = 0
  private data: Uint8Array
  constructor(data: Uint8Array) { this.data = data }
  get more() { return this.offset < this.data.length }
  number() {
    let value = 0
    for (let i = 0; i < 5 && this.more; i++) {
      const byte = this.data[this.offset++]
      value = value * 128 + (byte & 127)
      if (byte < 128) return value
    }
    throw new Error('Invalid LCF integer')
  }
  bytes() {
    const size = this.number()
    if (size > this.data.length - this.offset) throw new Error('Incomplete LCF chunk')
    const start = this.offset
    this.offset += size
    return this.data.subarray(start, this.offset)
  }
  fields(visit: (key: number, value: Uint8Array) => void) {
    while (this.more) {
      const key = this.number()
      if (!key) break
      visit(key, this.bytes())
    }
  }
  records(visit: (key: number, value: Uint8Array) => void) {
    const count = this.number()
    for (let i = 0; i < count; i++) {
      this.number()
      this.fields(visit)
    }
  }
}

const terms: Record<number, string> = {
  0x72: 'new_game', 0x73: 'load_game', 0x75: 'exit_game', 0x80: 'lvl_short',
  0x92: 'save_game_message', 0x93: 'load_game_message', 0x94: 'file',
  0x97: 'exit_game_message', 0x98: 'yes', 0x99: 'no',
}
const encodings: Record<string, string> = {
  ja: 'shift-jis', zh: 'gbk', 'zh-Hant': 'big5', ko: 'euc-kr', ru: 'windows-1251',
}

export function gameLcf(path: string, bytes: Uint8Array, sourceLanguage: string, language: string, encoding?: string) {
  const file = new Reader(bytes)
  const database = /RPG_RT\.ldb$/i.test(path)
  const signature = new TextDecoder().decode(file.bytes())
  if (signature !== (database ? 'LcfDataBase' : 'LcfMapUnit')) return
  const decoder = new TextDecoder(encoding ?? encodings[sourceLanguage] ?? (sourceLanguage === 'auto' ? 'shift-jis' : 'windows-1252'))
  const messages = new Map<string, { source: string; context: string }>()
  function add(source: string, context = '') {
    if (source.trim() && !source.includes('\uFFFD')) messages.set(context + '\0' + source, { source, context })
  }
  function commands(data: Uint8Array) {
    const reader = new Reader(data)
    let lines: string[] = []
    while (reader.more) {
      const code = reader.number()
      if (code === 0) break
      reader.number() // indent
      const raw = reader.bytes()
      if (code !== 20110 && lines.length) {
        add(lines.join('\n'))
        lines = []
      }
      if (code === 10110 || code === 20110) lines.push(decoder.decode(raw))
      if (code === 10140) add(decoder.decode(raw).split('/').join('\n'))
      const parameters = reader.number()
      for (let i = 0; i < parameters; i++) reader.number()
    }
    if (lines.length) add(lines.join('\n'))
  }
  file.fields((id, data) => {
    if (!database) {
      if (id === 0x51) new Reader(data).records((field, pages) => {
        if (field === 5) new Reader(pages).records((key, value) => {
          if (key === 0x34) commands(value)
        })
      })
    } else if (id === 0x19) {
      new Reader(data).records((key, value) => { if (key === 0x16) commands(value) })
    } else if (id === 0x15) {
      new Reader(data).fields((key, value) => { if (terms[key]) add(decoder.decode(value), 'terms.' + terms[key]) })
    } else if (id === 11 || id === 13) {
      new Reader(data).records((key, value) => {
        if (key === 1) add(decoder.decode(value), id === 11 ? 'actors.name' : 'items.name')
      })
    }
  })
  const entries = [...messages.values()]
  const base = database ? 'RPG_RT.ldb' : path.split('/').pop()!.replace(/\.lmu$/i, '')
  return {
    engine: 'RPG Maker 2000/2003 · EasyRPG',
    entries,
    files(targets: string[], outputLanguage = language) {
      const root = path.slice(0, path.lastIndexOf('/') + 1) + 'Language/' + outputLanguage + '/'
      const catalogs = new Map<string, string[]>()
      entries.forEach(({ source, context }, index) => {
        if (!targets[index]?.trim()) return
        const name = root + base + (database && !context ? '.common' : '') + '.po'
        const items = catalogs.get(name) ?? ['msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"\n']
        items.push((context ? 'msgctxt ' + JSON.stringify(context) + '\n' : '') +
          'msgid ' + JSON.stringify(source) + '\nmsgstr ' + JSON.stringify(targets[index]) + '\n')
        catalogs.set(name, items)
      })
      return [...catalogs].map(([name, rows]) => ({ path: name, content: rows.join('\n') }))
    },
  }
}
