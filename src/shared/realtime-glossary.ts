import type { GlossaryContext, GlossaryDocument } from './glossary'
import { glossaryDirections, glossaryScopeMatches } from './glossary-match'

export function realtimeGlossarySnapshot(document: GlossaryDocument, context: GlossaryContext = { scenario: 'realtime' }) {
  const libraries = document.enabled ? document.libraries
    .filter(library => library.enabled && glossaryScopeMatches(library.scope, context))
    .map(library => library.entries.filter(entry => entry.enabled).flatMap(entry => glossaryDirections(entry)).map(({ source, target, caseSensitive, targetLanguage, note }) =>
      ({ source, target, caseSensitive, targetLanguage, ...(note && { note }), mode: target ? 'fixed' : 'keep' })))
    .filter(entries => entries.length > 0) : []
  return { revision: document.matchingRevision, libraries }
}
