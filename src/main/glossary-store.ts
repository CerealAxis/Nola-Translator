import { constants, copyFile, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { compareVersions } from './github-updates'
import gameGlossaries from './game-glossaries.json'
import { emptyGlossary, expandLegacyRealtimeScopes, glossaryDocumentSchema, glossaryLibrarySchema, glossaryMutationSchema, type GlossaryContext, type GlossaryDocument, type GlossaryMutation } from '../shared/glossary'
import { applyGlossaryMutation, validateGlossaryIdentities } from '../shared/glossary-mutation'
import { glossaryDirections, glossaryEntryKey, glossaryScopeMatches } from '../shared/glossary-match'
export { applyGlossaryMutation } from '../shared/glossary-mutation'

export function realtimeGlossarySnapshot(document: GlossaryDocument, context: GlossaryContext = { scenario: 'realtime' }) {
  const libraries = document.enabled ? document.libraries
    .filter(library => library.enabled && glossaryScopeMatches(library.scope, context))
    .map(library => library.entries.filter(entry => entry.enabled).flatMap(entry => glossaryDirections(entry)).map(({ source, target, caseSensitive, targetLanguage, note }) =>
      ({ source, target, caseSensitive, targetLanguage, ...(note && { note }), mode: target ? 'fixed' : 'keep' })))
    .filter(entries => entries.length > 0) : []
  return { revision: document.matchingRevision, libraries }
}

export function assertLegacyRealtimeGlossary(document: GlossaryDocument, targets: readonly string[], previous?: GlossaryDocument): void {
  const relevant = (value: GlossaryDocument) => realtimeGlossarySnapshot(value).libraries
    .map(entries => entries.filter(entry => entry.targetLanguage === '*' || targets.includes(entry.targetLanguage)))
    .filter(entries => entries.length > 0)
  const rules = relevant(document)
  if (targets.length && rules.length && (!previous || JSON.stringify(rules) !== JSON.stringify(relevant(previous)))) {
    throw new Error('realtimeGlossaryLegacyUnsupported')
  }
}

const savedSchema = z.object({
  separateMeetingScope: z.boolean().optional(),
  gameGlossariesAdded: z.boolean().optional(),
  mapNotesAdded: z.boolean().optional(),
  mapAliasesAdded: z.boolean().optional(),
  deletedGameLibraries: z.array(z.string().uuid()).optional(),
  document: glossaryDocumentSchema,
  operations: z.array(z.object({ id: z.string().uuid(), request: z.string() })).max(100),
}).strict()

const bundles = gameGlossaries.map(item => glossaryLibrarySchema.parse(item))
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

function syncGameLibraries(state: z.infer<typeof savedSchema>) {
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
      const digest = createHash('sha256').update(JSON.stringify(seed, ['id', 'source', 'target', 'sourceLanguage',
        'targetLanguage', 'forms', 'language', 'text', 'aliases', 'excluded', 'caseSensitive'])).digest('hex')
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

export class GlossaryStore {
  private queue: Promise<unknown> = Promise.resolve()
  private state?: z.infer<typeof savedSchema>
  constructor(private readonly path: string, private readonly changed?: (event: { revision: number; matchingRevision: number }) => void) {}

  private async load() {
    if (this.state) return this.state
    let state: z.infer<typeof savedSchema>
    try {
      const raw = await readFile(this.path, 'utf8')
      if (Buffer.byteLength(raw) > 40 * 1024 * 1024) throw new Error('capReached')
      state = savedSchema.parse(JSON.parse(raw))
      if (!state.separateMeetingScope) expandLegacyRealtimeScopes(state.document.libraries)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      state = { document: emptyGlossary(), operations: [] }
    }
    syncGameLibraries(state)
    validateGlossaryIdentities(state.document)
    this.state ??= state
    return this.state
  }
  async flush(): Promise<void> { await this.queue.catch(() => {}) }

  async snapshot(mode: 'all' | 'enabled' = 'all'): Promise<GlossaryDocument> {
    await this.queue.catch(() => {})
    const { document } = await this.load()
    if (mode === 'all') return structuredClone(document)
    return structuredClone({ ...document, libraries: document.libraries.filter(library => library.enabled) })
  }
  command(input: GlossaryMutation, beforeSave?: (next: GlossaryDocument, current: GlossaryDocument) => void): Promise<GlossaryDocument> {
    const request = glossaryMutationSchema.parse(input)
    const result = this.queue.catch(() => {}).then(async () => {
      const state = await this.load()
      const serialized = JSON.stringify(request)
      const replay = state.operations.find(operation => operation.id === request.operationId)
      if (replay) {
        if (replay.request !== serialized) throw new Error('conflict')
        return structuredClone(state.document)
      }
      const document = applyGlossaryMutation(state.document, request)
      beforeSave?.(document, state.document)
      const deleted = new Set(state.deletedGameLibraries)
      for (const bundle of bundles) {
        if (document.libraries.some(item => item.id === bundle.id)) deleted.delete(bundle.id)
        else if (state.document.libraries.some(item => item.id === bundle.id)) deleted.add(bundle.id)
      }
      const next = { separateMeetingScope: true, mapNotesAdded: true, deletedGameLibraries: [...deleted], document,
        operations: [...state.operations.slice(-99), { id: request.operationId, request: serialized }] }
      await mkdir(dirname(this.path), { recursive: true })
      // The beta editor could modify a built-in term in place without changing its ID.
      if (state.gameGlossariesAdded) {
        await copyFile(this.path, this.path + '.pre-sync.bak', constants.COPYFILE_EXCL).catch(error => {
          if (error.code !== 'EEXIST') throw error
        })
      }
      const temporary = `${this.path}.${randomUUID()}.tmp`
      try {
        const handle = await open(temporary, 'wx', 0o600)
        try { await handle.writeFile(JSON.stringify(next)); await handle.sync() } finally { await handle.close() }
        await rename(temporary, this.path)
      } finally { await rm(temporary, { force: true }).catch(() => {}) }
      this.state = next
      this.changed?.({ revision: document.revision, matchingRevision: document.matchingRevision })
      return structuredClone(document)
    })
    this.queue = result
    return result
  }
}
