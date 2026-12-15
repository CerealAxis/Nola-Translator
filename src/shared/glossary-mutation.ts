import { glossaryDocumentSchema, type GlossaryDocument, type GlossaryMutation } from './glossary'
import { glossaryDirections, glossaryEntryKey } from './glossary-match'

// Allow a downloaded set alongside the disabled built-ins without increasing the engine limit.
const maxActiveDirections = 90000
const maxStoredDirections = 2 * maxActiveDirections

function matchingContent(document: GlossaryDocument): string {
  return JSON.stringify({ enabled: document.enabled, libraries: document.libraries.map(({ name: _name, version: _version, description: _description, ...library }) => library) })
}
export function validateGlossaryIdentities(document: GlossaryDocument): void {
  if (new Set(document.libraries.map(library => library.id)).size !== document.libraries.length) throw new Error('duplicate')
  const ids = new Set<string>()
  let stored = 0
  let active = 0
  for (const library of document.libraries) {
    const keys = new Set<string>()
    for (const entry of library.entries) {
      if (ids.has(entry.id)) throw new Error('duplicate')
      ids.add(entry.id)
      for (const pair of glossaryDirections(entry)) {
        stored++
        if (library.enabled && entry.enabled) active++
        if (stored > maxStoredDirections || active > maxActiveDirections || keys.size >= maxActiveDirections) {
          throw new Error('capReached')
        }
        const key = glossaryEntryKey(pair)
        if (keys.has(key)) throw new Error('duplicate')
        keys.add(key)
      }
    }
  }
}

export function applyGlossaryMutation(current: GlossaryDocument, request: GlossaryMutation): GlossaryDocument {
  if (request.expectedRevision !== current.revision) throw new Error('conflict')
  const document = structuredClone(current)
  const command = request.command
  if (command.action === 'setEnabled') document.enabled = command.enabled
  else if (command.action === 'saveLibrary' || command.action === 'mergeLibrary') {
    const library = document.libraries.find(item => item.id === command.library.id)
    if (!library) {
      if (document.libraries.length >= 50) throw new Error('capReached')
      document.libraries.push(command.action === 'mergeLibrary' ? command.library : { ...command.library, entries: [] })
    } else if (command.action === 'mergeLibrary') {
      const existing = new Set(library.entries.flatMap(entry => glossaryDirections(entry)).map(glossaryEntryKey))
      library.entries.push(...command.library.entries.filter(entry => !existing.has(glossaryEntryKey(entry))))
    } else {
      Object.assign(library, command.library)
    }
  } else if (command.action === 'reorderLibraries') {
    if (new Set(command.libraryIds).size !== document.libraries.length || command.libraryIds.length !== document.libraries.length) throw new Error('invalid')
    document.libraries = command.libraryIds.map(id => {
      const library = document.libraries.find(item => item.id === id)
      if (!library) throw new Error('notFound')
      return library
    })
  } else {
    const library = document.libraries.find(item => item.id === command.libraryId)
    if (!library) throw new Error('notFound')
    if (command.action === 'deleteLibrary') document.libraries = document.libraries.filter(item => item !== library)
    else if (command.action === 'saveTerm') {
      const index = library.entries.findIndex(entry => entry.id === command.entry.id)
      if (index < 0) library.entries.push(command.entry)
      else library.entries[index] = command.entry
    } else if (command.action === 'importTerms') {
      library.entries = command.mode === 'replace' ? command.entries : [...library.entries, ...command.entries]
    } else {
      const ids = new Set(command.entryIds)
      const selected = library.entries.filter(entry => ids.has(entry.id))
      if (selected.length !== ids.size) throw new Error('notFound')
      const replacement = command.action === 'replaceTerms' ? command.entries : []
      library.entries = library.entries.flatMap(entry =>
        entry === selected[0] ? replacement : ids.has(entry.id) ? [] : [entry])
    }
  }
  document.revision++
  if (matchingContent(current) !== matchingContent(document)) document.matchingRevision++
  const parsed = glossaryDocumentSchema.parse(document)
  validateGlossaryIdentities(parsed)
  return parsed
}
