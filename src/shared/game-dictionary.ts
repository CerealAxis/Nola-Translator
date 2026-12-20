// Keep engine directives, substitution variables, line breaks and indentation out of the model input.
const directive = /(?:^@\d+\b|\[img(?:=[^\]]+)?\][^\[\]\r\n]*\[\/img\]|\\\[[^\r\n\]]*\\\]|\\(?:[a-z]+(?:\[[^\]\r\n]*\])?|[.!|^{}$><\\])|(?:\$!{0,2}|@)?\{[^{}\r\n]*\}|\[[^\]\r\n]+\]|<\/?[a-z][^<>\r\n]*>|%(?:\d+\$)?[\d.]*[sdif]|%\d+|\r?\n[ \t]*)/gi

export function validGameText(source: string, target: string) {
  const before = source.match(directive) ?? []
  const after = target.match(directive) ?? []
  return !/\0|\r(?!\n)/.test(target) &&
    before.length === after.length && before.every((part, i) => part === after[i])
}

function suspicious(original: string, result: string) {
  return !result || result.length > Math.max(80, original.length * 4) ||
    /【待处理内容】|优先采用术语表|同词多译时|只输出(?:当前)?译文|不输出备注|只(?:需)?要输出翻译后的结果|only output the translated result/i.test(result)
}

// Keep short menu labels within their original fields.
export function repairGameLabel(source: string, translated: string, target: string, maxBytes?: number) {
  if (target !== 'zh' || !translated.trim()) return translated
  const label = source.trim()
  if (!/^(?:译文|翻译结果|translation)\s*[:：]/i.test(label)) {
    translated = translated.replace(/^\s*(?:译文|翻译结果|translation)\s*[:：]\s*/i, '')
  }
  if (/^(quit|exit)$/i.test(label) && /^(好的|好|确定|quit|exit)[。！.!]?$/i.test(translated.trim())) {
    translated = '退出'
  }
  if (label.toLowerCase() === translated.trim().toLowerCase() || /^(decrease|increase)$/i.test(label) && /^[升降]号$/.test(translated.trim())) {
    const menu: Record<string, string> = {
      start: '开始', resume: '继续', 'new game': '新游戏', 'load game': '加载游戏', 'save game': '保存游戏',
      'main menu': '主菜单', settings: '设置', options: '选项', credits: '制作人员', volume: '音量',
      increase: '增加', decrease: '减少', back: '返回', cancel: '取消', continue: '继续',
    }
    const key = label.toLowerCase()
    if (Object.hasOwn(menu, key)) translated = menu[key]
  }
  const difficulty = /^(イージー|ノーマル|ハード|ベリーイージー|ベリーハード|エキスパート|カジュアル)モード$/.exec(label)
  if (difficulty) {
    const names: Record<string, string> = {
      イージー: '简单', ノーマル: '普通', ハード: '困难', ベリーイージー: '极易', ベリーハード: '极难',
      エキスパート: '专家', カジュアル: '休闲',
    }
    if (!/简单|轻松|普通|正常|一般|标准|困难|高难|专家|休闲|极易|极难/.test(translated) ||
        suspicious(label, translated) || !validGameText(label, translated)) return names[difficulty[1]] + '模式'
  }
  if (maxBytes !== undefined && new TextEncoder().encode(translated.trim()).length > maxBytes) {
    const compact: Record<string, string> = {
      play: '玩', start: '开始', options: '选项', settings: '设置', credits: '致谢', quit: '退', exit: '退',
      continue: '继续', load: '读', save: '存', back: '返', cancel: '取消', yes: '是', no: '否',
    }
    const key = label.toLowerCase()
    if (Object.hasOwn(compact, key)) return compact[key]
  }
  return translated
}

export function gameBatchInput(source: string) {
  const text = source.trim()
  const lines = text.split(/\r?\n/).map(line => line.trim())
  if (!/\p{L}/u.test(lines[0]) || lines.some(line => !line || line.match(directive) || line.includes('\r'))) return
  if (lines.length > 1) return lines.join('\n')
  return text.match(/^"(.+)"$/)?.[1] ?? text
}

export function parseGameBatch(inputs: string[], result: string) {
  const lines = result.trim().split(/\r?\n/)
  const translations = []
  let offset = 0
  for (const [index, input] of inputs.entries()) {
    const match = /^\s*\[(\d+)\]\s*(.+)$/.exec(lines[offset++] ?? '')
    if (!match || Number(match[1]) !== index + 1) return
    const translated = [match[2].trim()]
    for (const [n, source] of input.split('\n').entries()) {
      if (n) translated.push(lines[offset++]?.trim() ?? '')
      if (suspicious(source, translated[n]) || !validGameText(source, translated[n])) return
    }
    translations.push(translated.join('\n'))
  }
  if (offset === lines.length) return translations
}

export async function translateGameText(source: string, translate: (text: string) => Promise<string>) {
  const parts = source.split(new RegExp('(' + directive.source + ')', 'gi'))
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i]
    if (!/\p{L}/u.test(part)) continue
    // Give the model complete dialogue before falling back to individual lines.
    let end = i
    while (/^\r?\n/.test(parts[end + 1]) && parts[end + 2]?.trim()) end += 2
    if (end > i) {
      const lines = parts.slice(i, end + 1).filter((_, index) => index % 2 === 0).map(line => line.trim())
      const result = (await translate(lines.join('\n'))).trim().split(/\r?\n/).map(line => line.trim())
      if (result.length === lines.length && result.every((line, n) => !suspicious(lines[n], line) && validGameText(lines[n], line))) {
        lines.forEach((line, n) => { parts[i + 2 * n] = parts[i + 2 * n].replace(line, () => result[n]) })
        i = end
        continue
      }
    }
    const original = part.trim()
    const inner = original.match(/^"(.+)"$/)?.[1] ?? original
    const translated = (await translate(inner)).trim()
    if (suspicious(inner, translated) || !validGameText(inner, translated)) return ''
    parts[i] = part.replace(inner, () => translated)
  }
  return parts.join('')
}
