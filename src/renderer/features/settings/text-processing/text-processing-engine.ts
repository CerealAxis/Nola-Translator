import type { FeatureOptions, Rule, RuleTable } from './text-processing-preview'

function unescapeText(value: string): string {
  return value
    .replaceAll('\\n', '\n')
    .replaceAll('\\r', '\r')
    .replaceAll('\\t', '\t')
    .replaceAll('\\\\', '\\')
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function parseInlineRegex(pattern: string): { body: string; flags: string } | null {
  if (!pattern.startsWith('/') || pattern.length < 2) return null
  const lastSlash = pattern.lastIndexOf('/')
  if (lastSlash <= 0) return null
  const body = pattern.slice(1, lastSlash)
  const rawFlags = pattern.slice(lastSlash + 1)
  if (!/^[gimsuvy]*$/.test(rawFlags)) return null
  const flags = rawFlags.includes('g') ? rawFlags : 'g' + rawFlags
  return { body, flags }
}

export function applyRuleList(text: string, rules: readonly Rule[]): string {
  let result = text
  for (const rule of rules) {
    if (!rule.pattern) continue
    const inline = !rule.regex ? parseInlineRegex(rule.pattern) : null
    if (inline) {
      try {
        result = result.replace(new RegExp(inline.body, inline.flags), rule.replacement)
      } catch {
        // Skip invalid user regex during live preview.
      }
      continue
    }
    const rawPattern = rule.escape ? unescapeText(rule.pattern) : rule.pattern
    const rawReplacement = rule.escape ? unescapeText(rule.replacement) : rule.replacement
    const base = rule.regex ? rawPattern : escapeRegExp(rawPattern)
    const pattern = rule.wholeWord ? `\\b(?:${base})\\b` : base
    const flags = rule.caseSensitive ? 'g' : 'gi'
    try {
      const regex = new RegExp(pattern, flags)
      result = rule.regex
        ? result.replace(regex, rawReplacement)
        : result.replace(regex, () => rawReplacement)
    } catch {
      // Skip invalid user regex during live preview.
    }
  }
  return result
}

function dedupChars(text: string, count: number, keepSingle: boolean): string {
  const chars = Array.from(text)
  let out = ''
  for (let start = 0; start < chars.length;) {
    let end = start + 1
    while (chars[end] === chars[start]) end++
    const length = end - start
    if (count < 2) {
      if (keepSingle || length > 1) out += chars[start]
    } else {
      const copies = Math.floor(length / count) + (keepSingle ? length % count : 0)
      out += chars[start].repeat(copies)
    }
    start = end
  }
  return out
}

function dedupBlock(text: string, count: number): string {
  if (count < 2) return text.slice(0, (text + text).indexOf(text, 1))
  const chars = Array.from(text)
  if (!chars.length || chars.length % count) return text
  const unit = chars.slice(0, chars.length / count).join('')
  return unit.repeat(count) === text ? unit : text
}

function dedupSegments(text: string): string {
  const chars = Array.from(text)
  let out = ''
  let start = 0
  while (start < chars.length) {
    let size = 2
    while (start + size * 2 <= chars.length) {
      let matched = 0
      while (matched < size && chars[start + matched] === chars[start + size + matched]) matched++
      if (matched === size) break
      size++
    }
    if (start + size * 2 > chars.length) {
      out += chars[start++]
      continue
    }
    const part = chars.slice(start, start + size).join('')
    out += part
    start += 2 * size
    while (chars.slice(start, start + size).join('') === part) start += size
  }
  return out
}

function dedupGrow(text: string): string {
  if (!/(.)\1/su.test(text)) return text
  const chars = Array.from(text)
  const parts: string[] = []
  let end = chars.length
  let runStart = end
  while (end) {
    if (end <= runStart) {
      runStart = end - 1
      while (runStart && chars[runStart - 1] === chars[end - 1]) runStart--
    }
    let start = end - 1
    let next = start
    const minimum = Math.max(2, end - runStart)
    for (let width = Math.floor((Math.sqrt(8 * end + 1) - 1) / 2); width > minimum; width--) {
      const base = end - width
      let cursor = base
      let size = width - 1
      for (; size > 0; size--) {
        cursor -= size
        let i = 0
        while (i < size && chars[cursor + i] === chars[base + i]) i++
        if (i < size) break
      }
      if (size) continue
      start = base
      next = cursor
      break
    }
    parts.push(chars.slice(start, end).join(''))
    end = next
  }
  return parts.reverse().join('')
}

let shiftJisChars: Set<string> | undefined

function filterShiftJis(text: string): string {
  if (!shiftJisChars) {
    // TextDecoder uses Windows-31J. Restrict it to JIS X 0208 and restore its mappings.
    const decoder = new TextDecoder('shift_jis')
    const bytes = new Uint8Array(2)
    const chars = new Set('¥‾〜‖−¢£¬')
    for (let lead = 0x81; lead <= 0xea; lead++) {
      if (lead === 0x87 || (lead > 0x9f && lead < 0xe0)) continue
      bytes[0] = lead
      for (let trail = 0x40; trail <= 0xfc; trail++) {
        bytes[1] = trail
        const ch = decoder.decode(bytes)
        if (!ch.includes('\uFFFD') && !'～∥－￠￡￢'.includes(ch)) chars.add(ch)
      }
    }
    shiftJisChars = chars
  }
  return text.replace(/[^\x00-\x7f\uff61-\uff9f]/gu, ch => shiftJisChars?.has(ch) ? ch : '')
}

const lineBreak = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/

export function runPreprocessingPreview(
  input: string,
  order: readonly string[],
  enabled: Record<string, boolean>,
  optionsById: Record<string, FeatureOptions | undefined>,
  replaceTables: readonly RuleTable[],
): string {
  let text = input
  for (const id of order) {
    if (!enabled[id]) continue
    const options = optionsById[id]
    switch (id) {
      case 'normalize':
        text = text.normalize((options?.form as 'NFC' | 'NFD' | 'NFKC' | 'NFKD' | undefined) ?? 'NFKC')
        break
      case 'controls':
        text = text.replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
        break
      case 'breaks':
        text = text.split(lineBreak).filter(Boolean).join(' ')
        break
      case 'lines': {
        const lines = text.split(lineBreak)
        if (lines.at(-1) === '') lines.pop()
        const count = Math.max(1, Number(options?.count ?? 1) || 1)
        if (lines.length > count) {
          text = (options?.keepEnd ?? true ? lines.slice(-count) : lines.slice(0, count)).join('\n')
        }
        break
      }
      case 'tags':
        text = text.replace(/<.*?>/g, '')
        break
      case 'braces':
        text = text.replace(/\{([\p{L}\p{N}_]+).*?\}(.*?)\{\/\1\}/gu, '$2')
          .replace(/\{([^}]*?)[:/].*?\}/g, '$1').replace(/\{.*?\}/g, '')
        break
      case 'shift-jis':
        text = filterShiftJis(text)
        break
      case 'quotes': {
        const found = text.match(/「[^」]*」/g)
        if (found?.length) text = found.join('')
        break
      }
      case 'ascii-punctuation':
        text = text.replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g, '')
        break
      case 'digits':
        text = text.replace(/[0-9]/g, '')
        break
      case 'letters':
        text = text.replace(/[A-Za-z]/g, '')
        break
      case 'replace':
        for (const table of replaceTables) text = applyRuleList(text, table.rules)
        break
      case 'repeat-chars':
        text = dedupChars(text, Number(options?.count ?? 1) || 1, options?.keepSingle ?? true)
        break
      case 'repeat-block':
        text = dedupBlock(text, Number(options?.count ?? 1) || 1)
        break
      case 'repeat-segments':
        text = dedupSegments(text)
        break
      case 'repeat-suffix':
        text = Array.from(dedupGrow(Array.from(text).reverse().join(''))).reverse().join('')
        break
      case 'repeat-prefix':
        text = dedupGrow(text)
        break
      default:
        break
    }
  }
  return text
}
