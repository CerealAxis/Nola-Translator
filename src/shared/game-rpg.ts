const databaseFields: Record<string, string[]> = {
  actors: ['name', 'nickname', 'profile'],
  classes: ['name'],
  skills: ['name', 'description', 'message1', 'message2'],
  items: ['name', 'description'],
  weapons: ['name', 'description'],
  armors: ['name', 'description'],
  enemies: ['name'],
  states: ['name', 'message1', 'message2', 'message3', 'message4'],
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function rows(value: unknown) {
  return Array.isArray(value) ? value.filter(record) : []
}

export function gameRpg(path: string, text: string, pixelFont = false) {
  const pluginList = /(?:^|\/)js\/plugins\.js$/i.test(path)
  const file = pluginList ? 'plugins' : /(?:^|[\\/]data[\\/]|^data[\\/])([a-z0-9]+)\.json$/i.exec(path)?.[1].toLowerCase()
  if (!file || !(Object.hasOwn(databaseFields, file) ||
    /^(map\d+|commonevents|troops|system|project|plugins)$/.test(file))) return

  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = text.slice(bom.length)
  const declaration = pluginList && /^(?:\s*\/\/[^\r\n]*[\r\n]+)*\s*var\s+\$plugins\s*=\s*/.exec(body)?.[0]
  if (file === 'plugins' && !declaration) return
  let data: unknown
  try {
    data = JSON.parse(declaration ? body.slice(declaration.length).replace(/;\s*$/, '') : body)
  } catch {
    return
  }

  const entries: Array<{ source: string; target?: string }> = []
  const writes: Array<(targets: string[], language: string, family: string) => void> = []
  let systemFont = false
  function add<T extends object>(row: T, key: keyof T, index = entries.length) {
    const source = row[key]
    if (typeof source !== 'string' || !source.trim()) return
    if (index === entries.length) entries.push({ source })
    writes.push(targets => {
      const target = targets[index]
      Reflect.set(row, key, target?.trim() ? target : source)
    })
    return index
  }

  // Read literal UI parameters only. Leave expressions, filenames and plugin identifiers alone.
  function messages(parameters: unknown) {
    if (!record(parameters)) return
    for (const [key, value] of Object.entries(parameters)) {
      if (!/(?:text|message|label|caption|description|help|テキスト|メッセージ|説明|表示名)\s*\d*$/i.test(key) ||
          /(?:(?<!de)script|code|eval|formula|file|path|color|font|size|context)/i.test(key)) continue
      if (typeof value !== 'string' || !/\p{L}/u.test(value) ||
          /^(?:\s*["'[{]|true$|false$|https?:|(?:this|window)\.|\$game)|[;=]|(?:\.(?:png|ogg|js|json))$/i.test(value)) continue
      add(parameters, key)
    }
  }

  function commands(list: unknown) {
    const choices = new Map<number, Array<number | undefined>>()
    for (const { code, parameters, indent } of rows(list)) {
      if (!Array.isArray(parameters)) continue
      const depth = typeof indent === 'number' ? indent : 0
      if (code === 401 || code === 405) add(parameters, 0)
      else if (code === 101) add(parameters, 4)
      else if (code === 357) messages(parameters[3])
      else if (code === 320 || code === 324 || code === 325) add(parameters, 1)
      else if (code === 102 && Array.isArray(parameters[0])) {
        const options = parameters[0]
        choices.set(depth, options.map((_, i) => add(options, i)))
      } else if (code === 402) {
        // Branch labels repeat their choice text. Keep nested choices independent.
        const index = choices.get(depth)?.[parameters[0]]
        if (index !== undefined && entries[index]?.source === parameters[1]) add(parameters, 1, index)
      } else if (code === 404) choices.delete(depth)
    }
  }

  if (file === 'plugins') {
    for (const plugin of rows(data)) if (plugin.status === true) messages(plugin.parameters)
  } else if (file === 'project') {
    if (!record(data) || !record(data.gameInformation) || !Array.isArray(data.textList)) return
    const locale = data.gameInformation.mainLanguage
    if (typeof locale !== 'string') return
    add(data.gameInformation, 'title')
    add(data.gameInformation, 'description')
    const fontIds = new Map<number, number[]>()
    const pending = rows(data.textList).reverse()
    while (pending.length) {
      const item = pending.pop()
      if (item?.folder) pending.push(...rows(item.children).reverse())
      else if (record(item?.text)) {
        const index = add(item.text, locale)
        if (index !== undefined && typeof item.fontId === 'number') {
          const references = fontIds.get(item.fontId) ?? []
          references.push(index)
          fontIds.set(item.fontId, references)
        }
      }
    }
    if (fontIds.size) {
      const fonts = rows(data.fontList)
      while (fonts.length) {
        const font = fonts.pop()!
        if (font.folder) {
          fonts.push(...rows(font.children))
          continue
        }
        const references = typeof font.id === 'number' && fontIds.get(font.id)
        if (!references) continue
        systemFont = true
        const local = record(font.localeSettings) ? font.localeSettings[locale] : undefined
        const settings = record(local) ? [font, local] : [font]
        for (const setting of settings) {
          const original = { ...setting }
          writes.push((targets, language, family) => {
            const needed = family ? references.some(i => targets[i]?.trim())
              : pixelFont && language.startsWith('zh') && references.some(i => /\p{Script=Han}/u.test(targets[i]))
            Object.assign(setting, needed ? {
              imageFontFlag: false, fontName: family ? 'NolaTranslation' : 'SourceHanSansCN-Regular',
              ttfName: family || 'Source Han Sans CN',
              antialiasDisabled: false,
            } : original)
          })
        }
      }
    }
  } else if (file === 'system') {
    if (!record(data) || !record(data.terms)) return
    add(data, 'gameTitle')
    add(data, 'currencyUnit')
    for (const field of ['armorTypes', 'elements', 'equipTypes', 'skillTypes', 'weaponTypes']) {
      const items = data[field]
      if (Array.isArray(items)) items.forEach((_, i) => add(items, i))
    }
    for (const field of ['basic', 'commands', 'params']) {
      const items = data.terms[field]
      if (Array.isArray(items)) items.forEach((_, i) => add(items, i))
    }
    const messages = data.terms.messages
    if (record(messages)) for (const key of Object.keys(messages)) add(messages, key)
  } else if (file.startsWith('map')) {
    if (!record(data) || !Array.isArray(data.events)) return
    add(data, 'displayName')
    for (const event of rows(data.events)) {
      for (const page of rows(event.pages)) commands(page.list)
    }
  } else {
    for (const row of rows(data)) {
      if (file === 'commonevents') commands(row.list)
      else if (file === 'troops') {
        for (const page of rows(row.pages)) commands(page.list)
      } else if (typeof row.id === 'number') {
        for (const key of databaseFields[file]) add(row, key)
      }
    }
  }

  if (!entries.length) return
  return {
    engine: file === 'project' ? 'Pixel Game Maker MV' : 'RPG Maker MV/MZ',
    entries,
    systemFont,
    render(targets: string[], language = 'zh', family = '') {
      if (!targets.some((target, i) => target?.trim() && (target !== entries[i]?.source || !!family && systemFont))) return text
      for (const write of writes) write(targets, language, family)
      const json = JSON.stringify(data)
      if (declaration) return bom + declaration + json.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + ';\n'
      return bom + json
    },
  }
}
