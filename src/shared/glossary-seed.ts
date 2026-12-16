import { z } from 'zod'
import { compareVersions } from './version'
import gameGlossaries from './game-glossaries.json'
import { glossaryDocumentSchema, glossaryLibrarySchema } from './glossary'
import { glossaryDirections, glossaryEntryKey } from './glossary-match'

export const savedSchema = z.object({
  separateMeetingScope: z.boolean().optional(),
  gameGlossariesAdded: z.boolean().optional(),
  mapNotesAdded: z.boolean().optional(),
  mapAliasesAdded: z.boolean().optional(),
  deletedGameLibraries: z.array(z.string().uuid()).optional(),
  document: glossaryDocumentSchema,
  operations: z.array(z.object({ id: z.string().uuid(), request: z.string() })).max(100),
}).strict()

export const bundles = gameGlossaries.map(item => glossaryLibrarySchema.parse(item))
const originalGames = new Set(['Counter-Strike 2', 'VALORANT', 'Delta Force'])

// The two beta exports both used 1.0.0. Only replace unchanged built-in rows.
// A user may have edited or deleted terms without changing their library version.
const beforeMapNotes = new Set([
  'e80d7f2b58970fbe960316e508c5a0ceb25c431cf9b2841ac60dd2ddc30f9ae8',
  '38dcfc9f4e0dc0766b8f2328a945af6c813149120e112de1d6bd36eb259a019e',
  '473820ea3aa0956a95fc50a5c1e096980eb425f298f62b97290d8ae3d2fcbdfa',
  '929d467ceccc7656215a0e45c82d94b45045c0f6ba0c64afd361e2534b5d1af6',
  'f7b68dfc78fbf61cbe72bf100dc63b6cf4385f0622c19dcbe9570623ced61094',
  'c6402725cb5688edf31d4b797d478a2e304d5c2c6636b4173bfa3bce64538610',
])

export async function syncGameLibraries(state: z.infer<typeof savedSchema>) {
  const { libraries } = state.document
  const deleted = new Set(state.deletedGameLibraries)
  let count = libraries.reduce((sum, library) => sum + library.entries.length, 0)
  for (const bundle of bundles) {
    const library = libraries.find(item => item.id === bundle.id)
    if (!library) {
      if (state.gameGlossariesAdded && originalGames.has(bundle.name)) deleted.add(bundle.id)
      if (deleted.has(bundle.id) || libraries.length >= 50 || count + bundle.entries.length > 24000) continue
      libraries.push(structuredClone(bundle))
      count += bundle.entries.length
      continue
    }
    // Retire the old three-game seed format once, even though both betas use 1.0.0.
    const legacy = state.gameGlossariesAdded && originalGames.has(bundle.name) && (!library.version || library.version === '1.0.0')
    if (!legacy && compareVersions(bundle.version!, library.version ?? '0.0.0') <= 0) {
      if (state.mapNotesAdded || library.version !== '1.0.0' || library.entries.some(entry => entry.note)) continue
      const seed = library.entries.filter(entry => entry.id[14] === '5')
      const bytes = new TextEncoder().encode(JSON.stringify(seed, ['id', 'source', 'target', 'sourceLanguage',
        'targetLanguage', 'forms', 'language', 'text', 'aliases', 'excluded', 'caseSensitive']))
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
      if (!beforeMapNotes.has(digest) || seed.some(entry => !entry.enabled)) {
        const notes = new Map(bundle.entries.map(entry => [entry.id, entry]))
        for (const entry of seed) {
          const original = notes.get(entry.id)
          if (original?.note && original.source === entry.source && original.target === entry.target) entry.note = original.note
        }
        if (library.enabled) state.document.matchingRevision++
        continue
      }
    }

    // Built-in terms have namespace UUIDs. The editor and importer create random UUIDs.
    const custom = library.entries.filter(entry => entry.id[14] !== '5')
    const reserved = new Set(custom.flatMap(entry => glossaryDirections(entry).map(glossaryEntryKey)))
    const disabled = new Set(library.entries.filter(entry => !entry.enabled).map(entry => entry.id))
    const updated = bundle.entries.filter(entry =>
      !reserved.size || !glossaryDirections(entry).some(pair => reserved.has(glossaryEntryKey(pair))
        || reserved.has(glossaryEntryKey({ ...pair, note: undefined }))))
    const delta = updated.length + custom.length - library.entries.length
    if (count + delta > 24000) continue
    library.entries = [...structuredClone(updated), ...custom]
    for (const entry of library.entries) if (disabled.has(entry.id)) entry.enabled = false
    library.version = bundle.version
    count += delta
    if (library.enabled) state.document.matchingRevision++
  }
  state.deletedGameLibraries = [...deleted]
}
