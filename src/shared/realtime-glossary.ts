import type { GlossaryDocument } from './glossary'
import { glossaryDirections } from './glossary-match'

export function realtimeGlossarySnapshot(document: GlossaryDocument, ids: Set<string>) {
  const libraries = document.libraries.filter(library => ids.has(library.id))
    .map(library => library.entries.filter(entry => entry.enabled).flatMap(entry => glossaryDirections(entry)).map(({ source, target, caseSensitive, targetLanguage, note }) =>
      ({ libraryId: library.id, source, target, caseSensitive, targetLanguage, ...(note && { note }), mode: target ? 'fixed' : 'keep' })))
    .filter(entries => entries.length > 0)
  return { revision: document.matchingRevision, libraries }
}
