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

// Field IDs and PO contexts follow liblcf's LDB schema and EasyRPG Player.
const databaseFields: Record<number, Record<number, string>> = {
  11: { 1: 'actors.name', 2: 'actors.title' },
  12: { 1: 'skills.name', 2: 'skills.description', 3: 'skills.using_message1', 4: 'skills.using_message2' },
  13: { 1: 'items.name', 2: 'items.description' },
  14: { 1: 'enemies.name' },
  17: { 1: 'attributes.name' },
  18: { 1: 'states.name', 51: 'states.message_actor', 52: 'states.message_enemy',
    53: 'states.message_already', 54: 'states.message_affected', 55: 'states.message_recovery' },
  30: { 1: 'classes.name' },
}
const terms: Record<number, string> = {
  0x5c: 'possessed_items', 0x5d: 'equipped_items', 0x5f: 'gold',
  0x65: 'battle_fight', 0x66: 'battle_auto', 0x67: 'battle_escape', 0x68: 'command_attack',
  0x69: 'command_defend', 0x6a: 'command_item', 0x6b: 'command_skill', 0x6c: 'menu_equipment',
  0x6e: 'menu_save', 0x70: 'menu_quit', 0x72: 'new_game', 0x73: 'load_game', 0x75: 'exit_game',
  0x76: 'status', 0x77: 'row', 0x78: 'order', 0x79: 'wait_on', 0x7a: 'wait_off',
  0x7b: 'level', 0x7c: 'health_points', 0x7d: 'spirit_points', 0x7e: 'normal_status',
  0x7f: 'exp_short', 0x80: 'lvl_short', 0x81: 'hp_short', 0x82: 'sp_short', 0x83: 'sp_cost',
  0x84: 'attack', 0x85: 'defense', 0x86: 'spirit', 0x87: 'agility', 0x88: 'weapon',
  0x89: 'shield', 0x8a: 'armor', 0x8b: 'helmet', 0x8c: 'accessory',
  0x92: 'save_game_message', 0x93: 'load_game_message', 0x94: 'file',
  0x97: 'exit_game_message', 0x98: 'yes', 0x99: 'no',
}
const battleTerms = [
  'encounter', 'special_combat', 'escape_success', 'escape_failure', 'victory', 'defeat',
  'exp_received', 'gold_recieved_a', 'gold_recieved_b', 'item_recieved', 'attacking', 'enemy_critical',
  'actor_critical', 'defending', 'observing', 'focus', 'autodestruction', 'enemy_escape', 'enemy_transform',
  'enemy_damaged', 'enemy_undamaged', 'actor_damaged', 'actor_undamaged', 'skill_failure_a', 'skill_failure_b',
  'skill_failure_c', 'dodge', 'use_item', 'hp_recovery', 'parameter_increase', 'parameter_decrease',
  'enemy_hp_absorbed', 'actor_hp_absorbed', 'resistance_increase', 'resistance_decrease', 'level_up',
  'skill_learned', 'battle_start', 'miss',
]
battleTerms.forEach((term, i) => { terms[i + 1] = term })
for (let i = 0; i < 3; i++) {
  const shop = ['greeting', 'regreeting', 'buy', 'sell', 'leave', 'buy_select', 'buy_number',
    'purchased', 'sell_select', 'sell_number', 'sold']
  shop.forEach((term, j) => { terms[0x29 + i * 13 + j] = 'shop_' + term + (i + 1) })
}
for (const [i, set] of ['a', 'b'].entries()) {
  const inn = ['greeting_1', 'greeting_2', 'greeting_3', 'accept', 'cancel']
  inn.forEach((term, j) => { terms[0x50 + i * 5 + j] = 'inn_' + set + '_' + term })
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
    } else if (databaseFields[id]) {
      new Reader(data).records((key, value) => {
        const context = databaseFields[id][key]
        if (context) add(decoder.decode(value), context)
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
