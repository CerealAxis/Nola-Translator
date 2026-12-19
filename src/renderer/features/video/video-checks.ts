import type { VideoCue } from '../../../shared/video-translation'
import { missing } from '../../../shared/video-subtitles'
import type { GlossaryDocument } from '../../../shared/glossary'
import { resolveGlossaryTerms } from '../../../shared/glossary-match'
import { protectTranslation, type WordRulesDocument } from '../../../shared/word-rules'

export function checkRows(cues: VideoCue[], source: string, target: string, words: WordRulesDocument, glossary?: GlossaryDocument, libraryIds: string[] = []) {
  return cues.map((row, i) => {
    const issues: ('review' | 'failed' | 'repeat' | 'missing' | 'sourceEmpty' | 'blank' | 'overlap')[] = []
    const terms: string[] = []
    if (row.protected || row.ignored) return { issues, terms }
    const prior = cues[i - 1]
    if (row.failed) issues.push('failed')
    if (row.review) issues.push('review')
    if (!row.source.trim()) issues.push('sourceEmpty')
    if (missing(row)) issues.push(row.target ? 'blank' : 'missing')
    if (prior?.end > row.start) issues.push('overlap')
    if (prior && row.target.trim() && row.source.trim() !== prior.source.trim() && row.target.trim() === prior.target.trim()) issues.push('repeat')
    if (row.target) {
      const protection = protectTranslation(words, row.source, source, { scenario: 'video' })
      for (const hit of protection.hits) if (!row.target.includes(hit.actual)) terms.push(hit.actual)
      if (glossary) {
        const matched = resolveGlossaryTerms(glossary, { text: protection.matchText, targetLanguage: target, context: { scenario: 'video' }, selection: { mode: 'selected', libraryIds } }, false)
        const groups = new Map<number, { names: string[]; details: string[] }>()
        for (const hit of matched.hits) {
          if (hit.term.nearMatch) continue
          const library = glossary.libraries.find(item => item.id === hit.libraryId)
          const entry = library?.entries.find(item => item.id === hit.entryId)
          const aliases = entry?.forms?.find(form => form.language === target)?.aliases ?? []
          const value = hit.term.mode === 'keep' ? hit.actual : hit.term.target
          const group = groups.get(hit.start) ?? { names: [], details: [] }
          group.names.push(value, ...aliases)
          group.details.push([library?.name, hit.actual + ' → ' + [value, ...aliases].join(' / '), hit.term.note].filter(Boolean).join(' · '))
          groups.set(hit.start, group)
        }
        for (const group of groups.values()) if (!group.names.some(name => row.target.includes(name))) terms.push(...group.details)
      }
    }
    if (terms.length && !row.review) issues.push('review')
    return { issues, terms }
  })
}
