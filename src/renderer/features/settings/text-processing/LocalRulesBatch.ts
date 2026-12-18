import { defaultLocalRules, localRulesSchema, type LocalRule } from '../../../../shared/text-processing'

export function newRule(): LocalRule {
  return {
    id: crypto.randomUUID(), mode: 'regex', enabled: true, name: '', pattern: '',
    flags: 'g', replacement: '', aliases: [], blacklist: [],
  }
}

export const builtIn = (rule: LocalRule) => defaultLocalRules.some(item => item.id === rule.id)
export const phrases = (text: string) => text.split(/[,，;；、|｜\r\n]+/).map(value => value.trim()).filter(Boolean)

// Quote literal separators and whitespace so a round trip preserves even a single-space replacement.
function encode(value: string) {
  if (value === value.trim() && !/^(?:#|\/\/|\[Aa\]|")|[\r\n,，;；、|｜=!]/.test(value)) return value
  return JSON.stringify(value).replace(/[,，;；、|｜=!]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
}

function decode(value: string): string {
  const trimmed = value.trim()
  return trimmed.startsWith('"') ? JSON.parse(trimmed) : trimmed
}

function formatRule(rule: LocalRule) {
  const prefix = rule.enabled ? '' : '# '
  const suffix = rule.blacklist.length ? ' ! ' + rule.blacklist.map(encode).join(', ') : ''
  const left = '/' + rule.pattern.replace(/\n/g, '\\n') + '/' + rule.flags + ' => '
  return prefix + left + encode(rule.replacement) + suffix
}

export function batchText(rules: LocalRule[]) {
  return rules.filter(item => !builtIn(item)).map(formatRule).join('\n')
}

function parseLine(line: string) {
  const rule = newRule()
  rule.enabled = !line.startsWith('#')
  const body = line.replace(/^#\s*/, '')
  let right: string
  const match = /^\/(.+)\/([a-z]*)\s*=>(.*)$/i.exec(body)
  if (match) {
    rule.pattern = match[1]
    rule.flags = match[2]
    right = match[3]
  } else {
    const separator = body.indexOf('=>')
    if (separator < 1) return
    rule.pattern = body.slice(0, separator).trim()
    right = body.slice(separator + 2)
  }
  const split = /(?:^|\s)!\s+/.exec(right)
  rule.replacement = decode(split ? right.slice(0, split.index) : right)
  if (split) rule.blacklist = phrases(right.slice(split.index + split[0].length)).map(decode)
  return rule
}

export function parseBatch(text: string, existing: LocalRule[]): LocalRule[] | number {
  const custom = existing.filter(item => !builtIn(item))
  const remaining = new Set(custom)
  const next: LocalRule[] = []
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || (line.startsWith('//') && !line.includes('=>'))) continue
    if (next.length === 1000) return index + 1
    try {
      const rule = parseLine(line)
      if (!rule || !localRulesSchema.safeParse([rule]).success) return index + 1
      const original = custom.find(item => remaining.has(item) && item.pattern === rule.pattern && item.flags === rule.flags)
        ?? custom.find(item => remaining.has(item) && item.pattern === rule.pattern)
      if (original) {
        rule.id = original.id
        rule.name = original.name
        remaining.delete(original)
      }
      next.push(rule)
    } catch {
      return index + 1
    }
  }

  // Leave built-ins where the user dragged them and replace just the custom slots.
  let i = 0
  const result: LocalRule[] = []
  for (const item of existing) {
    if (builtIn(item)) result.push(item)
    else if (next[i]) result.push(next[i++])
  }
  return result.concat(next.slice(i))
}
