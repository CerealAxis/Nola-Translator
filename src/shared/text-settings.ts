import { z } from 'zod'
import type { GlossaryLibrary } from './glossary'
import { glossaryEntryKey } from './glossary-match'
import { parseTextSetting, type SceneRules, type TextProcessingConfig, type TextReplacementTable } from './text-processing'

const nameSchema = z.object({ original: z.string().min(1).max(200), name: z.string().min(1).max(200) })
export const configSchema = z.object({
  revision: z.number().int().nonnegative(),
  values: z.record(z.string(), z.unknown()),
})
export function parseValues(values: Record<string, unknown>): Record<string, unknown> {
  // Ignore retired preprocessing entries when loading an existing settings document.
  return Object.fromEntries(Object.entries(values)
    .filter(([key]) => !['rank', 'tables:replace'].includes(key)
      && (!key.startsWith('options:') || key === 'options:vndb'))
    .map(([key, value]) => [key, parseTextSetting(key, value)]))
}

export async function fetchVndbNames(id: string) {
  const names = new Map<string, string>()
  const signal = AbortSignal.timeout(12_000)
  for (let page = 1; page <= 100; page++) {
    const response = await fetch('https://api.vndb.org/kana/character', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filters: ['vn', '=', ['id', '=', id]], fields: 'name,original,aliases', results: 100, page }),
      signal,
    })
    if (!response.ok) throw new Error('vndb')
    const body = z.object({ more: z.boolean(), results: z.array(z.object({
      name: z.string(), original: z.string().nullable(), aliases: z.array(z.string()),
    })).max(100) }).parse(await response.json())
    for (const character of body.results) {
      for (const original of [character.original, ...character.aliases]) {
        if (original?.trim() && original !== character.name && nameSchema.safeParse({ original, name: character.name }).success && !names.has(original)) {
          names.set(original, character.name)
        }
      }
    }
    if (!body.more) return [...names].slice(0, 10000).map(([original, name]) => ({ original, name }))
  }
  throw new Error('vndb')
}

async function vndbLibraryId(id: string) {
  const bytes = new TextEncoder().encode('nola-vndb:' + id)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hash.slice(0, 8), hash.slice(8, 12), '8' + hash.slice(13, 16), '8' + hash.slice(17, 20), hash.slice(20, 32)].join('-')
}

export async function updateTextSettings(
  current: TextProcessingConfig, key: string, value: unknown,
  lookup: typeof fetchVndbNames = fetchVndbNames,
) {
  const parsed = parseTextSetting(key, value)
  let importedLibrary: GlossaryLibrary | undefined
  const values = { ...current.values, [key]: parsed }
  if (key === 'localRules' || key === 'hotwordLibraries') {
    const ids = new Set((parsed as { id: string }[]).map(item => item.id))
    const group = key === 'localRules' ? 'regex' : 'hotwords'
    for (const [name, value] of Object.entries(values)) {
      if (!name.startsWith('sceneRules:')) continue
      const rules = value as SceneRules
      values[name] = { ...rules, [group]: rules[group].filter(id => ids.has(id)) }
    }
  }
  if (key === 'options:vndb') {
    const options = parsed as { vndbId?: string; vndbTargets?: { replace: boolean; glossary: boolean } }
    const number = options.vndbId?.toLowerCase().replace(/^v/, '')
    const id = number ? 'v' + number : ''
    values[key] = { ...options, vndbId: id }
    const { replace, glossary } = options.vndbTargets ?? { replace: true, glossary: true }
    if (id && (replace || glossary)) {
      const names = await lookup(id)
      if (!names.length) throw new Error('vndb')
      const name = 'VNDB ' + id
      if (replace) {
        const tables = values['tables:replace-before'] as TextReplacementTable[] | undefined
        const current = tables ?? []
        const existing = current.find(table => table.id === 'vndb-' + id)
        const patterns = new Set(existing?.rules.map(rule => rule.pattern))
        const rules = names.filter(item => !patterns.has(item.original)).map(item => ({
          id: crypto.randomUUID(), pattern: item.original, replacement: item.name,
          regex: false, escape: false, caseSensitive: true, wholeWord: /^[\x00-\x7f]+$/.test(item.original),
        }))
        values['tables:replace-before'] = parseTextSetting('tables:replace-before', existing
          ? current.map(table => table === existing ? { ...table, rules: [...table.rules, ...rules] } : table)
          : [...current, { id: 'vndb-' + id, name, rules }])
      }
      if (glossary) {
        const entries = names.map(item => ({ id: crypto.randomUUID(), source: item.original.trim(), target: item.name.trim(),
          targetLanguage: '*', caseSensitive: true, enabled: true }))
        importedLibrary = { id: await vndbLibraryId(id), name, enabled: true, description: '', scope: { mode: 'global' },
          entries: [...new Map(entries.map(entry => [glossaryEntryKey(entry), entry])).values()] }
      }
    }
  }
  return { document: { revision: current.revision + 1, values }, importedLibrary }
}
