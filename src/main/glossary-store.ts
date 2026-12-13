import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import gameGlossaries from './game-glossaries.json'
import { emptyGlossary, expandLegacyRealtimeScopes, glossaryDocumentSchema, glossaryMutationSchema, type GlossaryContext, type GlossaryDocument, type GlossaryMutation } from '../shared/glossary'
import { applyGlossaryMutation, validateGlossaryIdentities } from '../shared/glossary-mutation'
import { glossaryDirections, glossaryScopeMatches } from '../shared/glossary-match'
export { applyGlossaryMutation } from '../shared/glossary-mutation'

export function realtimeGlossarySnapshot(document: GlossaryDocument, context: GlossaryContext = { scenario: 'realtime' }) {
  const libraries = document.enabled ? document.libraries
    .filter(library => library.enabled && glossaryScopeMatches(library.scope, context))
    .map(library => library.entries.filter(entry => entry.enabled).flatMap(entry => glossaryDirections(entry)).map(({ source, target, caseSensitive, targetLanguage }) =>
      ({ source, target, caseSensitive, targetLanguage, mode: target ? 'fixed' : 'keep' })))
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
  document: glossaryDocumentSchema,
  operations: z.array(z.object({ id: z.string().uuid(), request: z.string() })).max(100),
}).strict()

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
    // Seed once so edits and deletions survive a restart.
    if (!state.gameGlossariesAdded) {
      const existing = new Set(state.document.libraries.map(library => library.id))
      state.document = glossaryDocumentSchema.parse({
        ...state.document,
        libraries: [...state.document.libraries, ...gameGlossaries.filter(library => !existing.has(library.id))],
      })
    }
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
      const next = { separateMeetingScope: true, gameGlossariesAdded: true, document, operations: [...state.operations.slice(-99), { id: request.operationId, request: serialized }] }
      await mkdir(dirname(this.path), { recursive: true })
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
