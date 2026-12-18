import { promptQuote } from './text-processing'
import type { GlossaryContext, GlossaryDocument, GlossaryEntry, GlossaryHit, GlossaryLibrary, GlossaryMatch, GlossaryScope, GlossaryTerm, GlossaryTestRequest } from './glossary'

export const normalizeGlossarySource = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim()
export const foldGlossarySource = (value: string) => value.toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ')
export const glossaryEntryKey = (entry: Pick<GlossaryEntry, 'source' | 'targetLanguage' | 'caseSensitive' | 'note'>) => JSON.stringify([
  entry.targetLanguage, entry.caseSensitive, entry.caseSensitive ? normalizeGlossarySource(entry.source) : foldGlossarySource(normalizeGlossarySource(entry.source)),
  ...(entry.note?.trim() ? [entry.note.trim()] : []),
])
export function glossaryNames(form: NonNullable<GlossaryEntry['forms']>[number]) {
  return [form.text, ...(form.aliases ?? [])]
}

export function glossaryDirections(entry: GlossaryEntry, targetLanguage?: string): GlossaryEntry[] {
  if (!entry.forms) return [entry]
  const { forms, excluded, ...base } = entry
  const skipped = excluded && new Set(excluded.map(pair => glossaryEntryKey({ ...pair, caseSensitive: entry.caseSensitive, note: entry.note })))
  const directions = new Map<string, GlossaryEntry>()
  for (const to of forms) {
    if (targetLanguage && to.language !== targetLanguage) continue
    const target = to.text
    for (const from of forms) {
      if (from.language === to.language) continue
      for (const source of glossaryNames(from)) {
        const pair = { ...base, source, target, targetLanguage: to.language }
        const key = glossaryEntryKey(pair)
        if (!skipped?.has(key)) directions.set(key, pair)
      }
    }
  }
  return Array.from(directions.values())
}

const blocksWord = (char: string | undefined) => !!char && /[\p{L}\p{N}\p{M}\p{Pc}]/u.test(char)
  && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(char)

export function glossaryScopeMatches(scope: GlossaryScope, context: GlossaryContext): boolean {
  if (scope.mode === 'global') return true
  return scope.targets.some(target => {
    if (target.kind === 'website') {
      if (!context.pageUrl) return false
      let url: URL
      try { url = new URL(context.pageUrl) } catch { return false }
      if (!['https:', 'http:'].includes(url.protocol)) return false
      return target.patterns.length === 0 || target.patterns.some(pattern => {
        const slash = pattern.indexOf('/')
        const host = (slash < 0 ? pattern : pattern.slice(0, slash)).toLowerCase()
        const rawPath = slash < 0 ? '' : pattern.slice(slash)
        const path = rawPath.endsWith('/*') ? rawPath.slice(0, -2) : rawPath
        const matchesHost = host.startsWith('*.') ? url.host === host.slice(2) || url.host.endsWith(`.${host.slice(2)}`) : url.host === host
        return matchesHost && (!path || url.pathname === path || url.pathname.startsWith(path.endsWith('/') ? path : `${path}/`))
      })
    }
    if (target.kind !== context.scenario) return false
    return !('ids' in target) || target.ids === '*' || (!!context.projectId && target.ids.includes(context.projectId))
  })
}

interface Candidate { entry: GlossaryEntry; library: GlossaryLibrary; libraryOrder: number; entryOrder: number }
interface Trie { next: Map<string, Trie>; values: Candidate[]; nearby?: Candidate[] }
const node = (): Trie => ({ next: new Map(), values: [] })

// Grapheme boundaries preserve original offsets through NFC and multi-character case folds.
function indexedText(raw: string) {
  const units: Array<{ char: string; start: number; end: number }> = []
  for (const segment of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(raw)) {
    const value = segment.segment.normalize('NFC')
    if (/^\s+$/u.test(value)) {
      if (units.at(-1)?.char === ' ') units[units.length - 1].end = segment.index + segment.segment.length
      else units.push({ char: ' ', start: segment.index, end: segment.index + segment.segment.length })
    } else {
      for (const char of foldGlossarySource(value)) units.push({ char, start: segment.index, end: segment.index + segment.segment.length })
    }
  }
  return units
}

// Keep approximate terms advisory. Only search uncovered text, with the first two letters fixed.
function oneEdit(a: string, b: string) {
  let i = 2
  while (i < a.length && a[i] === b[i]) i++
  if (a.length !== b.length) return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
  return i < a.length && (a.slice(i + 1) === b.slice(i + 1)
    || a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
}

function nearbyHits(trie: Trie, raw: string, units: ReturnType<typeof indexedText>, exact: GlossaryHit[]) {
  const hits: GlossaryHit[] = []
  let cursor = 0
  for (let i = 0; i + 5 <= units.length && hits.length < 4; i++) {
    const start = units[i].start
    while (cursor < exact.length && exact[cursor].end <= start) cursor++
    const limit = exact[cursor]?.start ?? raw.length
    if (start >= limit || blocksWord(units[i].char) && blocksWord(units[i - 1]?.char)) continue
    const candidates = trie.next.get(units[i].char)?.next.get(units[i + 1].char)?.nearby
    if (!candidates || candidates.length > 128) continue
    const found = new Map<string, GlossaryHit>()
    for (const { entry, library } of candidates) {
      const source = normalizeGlossarySource(entry.source)
      const word = foldGlossarySource(source)
      const min = blocksWord(word[0]) ? 6 : 5
      for (const length of [word.length, word.length - 1, word.length + 1]) {
        const last = i + length - 1
        if (length < min || last >= units.length || units[last].end > limit
          || (blocksWord(word.at(-1)) ? blocksWord(units[last + 1]?.char) : word.at(-1) !== units[last].char)) continue
        const end = units[last].end
        const actual = raw.slice(start, end)
        const value = foldGlossarySource(normalizeGlossarySource(actual))
        if (actual.length > 200 || value.length !== length || !/^\p{L}[\p{L} -]*\p{L}$/u.test(value) || !oneEdit(word, value)) continue
        const term: GlossaryTerm = { source, nearMatch: actual, target: entry.target, caseSensitive: false,
          mode: 'fixed', ...(entry.note && { note: entry.note }) }
        found.set(JSON.stringify(term), { entryId: entry.id, libraryId: library.id, start, end, actual, term })
      }
    }
    if (found.size === 1) {
      const hit = [...found.values()][0]
      hits.push(hit)
      while (units[i + 1]?.start < hit.end) i++
    }
  }
  return hits
}

export function resolveGlossaryTerms(document: GlossaryDocument, request: GlossaryTestRequest, enforceRequestBudget = true): GlossaryMatch {
  const empty = { terms: [], hits: [], signature: '' }
  if (!document.enabled || request.selection.mode === 'off') return empty
  const trie = node()
  let hasNearby = false
  for (const [libraryOrder, library] of document.libraries.entries()) {
    if (!library.enabled || !glossaryScopeMatches(library.scope, request.context)
      || (request.selection.mode === 'selected' && !request.selection.libraryIds.includes(library.id))) continue
    for (const [entryOrder, entry] of library.entries.flatMap(row => glossaryDirections(row, request.targetLanguage)).entries()) {
      if (!entry.enabled || (entry.targetLanguage !== '*' && entry.targetLanguage !== request.targetLanguage)) continue
      const candidate = { entry, library, libraryOrder, entryOrder }
      const word = foldGlossarySource(normalizeGlossarySource(entry.source))
      let branch = trie
      for (const char of word) {
        let next = branch.next.get(char)
        if (!next) { next = node(); branch.next.set(char, next) }
        branch = next
      }
      branch.values.push(candidate)
      if (entry.target && !entry.caseSensitive && word.length >= (blocksWord(word[0]) ? 6 : 5)
        && word.length <= 48 && /^\p{L}[\p{L} -]*\p{L}$/u.test(word) && word.length === Array.from(word).length) {
        const prefix = trie.next.get(word[0])!.next.get(word[1])!
        hasNearby = true
        prefix.nearby ??= []
        prefix.nearby.push(candidate)
      }
    }
  }
  const units = indexedText(request.text)
  const hits: GlossaryHit[] = []
  for (let start = 0; start < units.length; start++) {
    if (start > 0 && units[start - 1].start === units[start].start) continue
    let branch: Trie | undefined = trie
    let accepted: { candidates: Candidate[]; end: number } | undefined
    for (let end = start; end < units.length; end++) {
      branch = branch.next.get(units[end].char)
      if (!branch) break
      if (end + 1 < units.length && units[end + 1].start === units[end].start) continue
      const actual = normalizeGlossarySource(request.text.slice(units[start].start, units[end].end))
      const valid = branch.values.filter(({ entry }) => {
        const source = normalizeGlossarySource(entry.source)
        const edges = Array.from(source)
        return (!entry.caseSensitive || source === actual)
          && !(blocksWord(edges[0]) && blocksWord(units[start - 1]?.char))
          && !(blocksWord(edges.at(-1)) && blocksWord(units[end + 1]?.char))
      }).sort((a, b) => Number(b.entry.targetLanguage !== '*') - Number(a.entry.targetLanguage !== '*')
        || Number(b.entry.caseSensitive) - Number(a.entry.caseSensitive) || b.libraryOrder - a.libraryOrder || a.entryOrder - b.entryOrder)
      if (valid.length) accepted = { candidates: valid, end }
    }
    if (!accepted) continue
    const first = accepted.candidates[0].entry
    const end = units[accepted.end].end
    const actual = request.text.slice(units[start].start, end)
    for (const { entry, library } of accepted.candidates) {
      if (entry !== first && (!first.target || !entry.target || !(first.note || entry.note)
        || entry.targetLanguage !== first.targetLanguage || entry.caseSensitive !== first.caseSensitive)) continue
      const term: GlossaryTerm = { source: entry.target ? normalizeGlossarySource(entry.source) : actual, target: entry.target,
        caseSensitive: entry.caseSensitive, mode: entry.target ? 'fixed' : 'keep', ...(entry.note && { note: entry.note }) }
      hits.push({ entryId: entry.id, libraryId: library.id, start: units[start].start, end, actual, term })
    }
    start = accepted.end
  }
  const nearby = hasNearby ? nearbyHits(trie, request.text, units, hits) : []
  if (nearby.length) {
    hits.push(...nearby)
    hits.sort((a, b) => a.start - b.start)
  }
  const terms = [...new Map(hits.map(hit => [JSON.stringify(hit.term), hit.term])).entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, term]) => term)
  const signature = terms.length ? JSON.stringify({ matcher: 2, renderer: 2, terms }) : ''
  if (enforceRequestBudget && (terms.length > 256 || new TextEncoder().encode(signature).length > 32768)) throw new Error('glossaryBudgetExceeded')
  return { terms, hits, signature }
}

export function glossaryPrompt(terms: readonly GlossaryTerm[]): string {
  const groups = new Map<string, Set<string>>()
  for (const term of [...terms].sort((a, b) => Number(!!a.nearMatch) - Number(!!b.nearMatch))) {
    const source = (term.nearMatch ? promptQuote(term.nearMatch) + ' ≈ ' : '') + promptQuote(term.source)
    const target = promptQuote(term.target || term.source) + (term.note ? '（' + promptQuote(term.note) + '）' : '')
    if (!groups.has(source)) groups.set(source, new Set())
    groups.get(source)!.add(target)
  }
  let block = ''
  let count = 0
  for (const [source, choices] of groups) {
    const line = (block ? '\n' : '【术语表】\n') + source + ' → ' + [...choices].join(' / ')
    if (count + choices.size > 16 || Array.from(block + line).length > 1024) continue
    block += line
    count += choices.size
  }
  return block
}
