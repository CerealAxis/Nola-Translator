import type { DirectModelRequest, DirectModelResult } from './agent-workspace'
import type { AppSettings } from './settings'
import type { GlossaryDocument } from './glossary'
import type { WordRulesDocument } from './word-rules'
import type { TextProcessingConfig } from './text-processing'
import { renderWithGlossary, resolveGlossaryTerms } from './glossary-match'
import { emptyGlossary } from './glossary'
import { protectTranslation, emptyWordRules } from './word-rules'
import { languageName } from './languages'
import { activeRules, emptySceneRules, promptContext, renderTemplate, translationTemplates, supportsTranslationOptimization } from './text-processing'
import { missing, translatable } from './video-subtitles'
import type { VideoCue } from './video-translation'
import type { VideoProject } from './video-jobs'
import { gatewayConcurrency } from './model-gateway'

export interface VideoServices {
  getSettings(): AppSettings
  videoActivity?(): boolean | Promise<boolean>
  videoGlossary?(): Promise<GlossaryDocument>
  videoProcessing?(): Promise<TextProcessingConfig>
  videoWordRules?(): Promise<WordRulesDocument>
  videoPrepare?(scene: string, request: { text: string; source: string; target: string; model: string }, signal: AbortSignal,
    document?: TextProcessingConfig): Promise<{ text: string; skip: boolean; finish(text: string): Promise<string> }>
  infer(request: DirectModelRequest, signal: AbortSignal): Promise<DirectModelResult>
  generate(binding: string, prompt: string, system: string, signal: AbortSignal): Promise<string>
}

export async function videoDigest(value: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function unpackVideoAnswer(text: string, ids: string[]) {
  const result = new Map<string, string>()
  let rows: unknown
  try { rows = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, '')) }
  catch { return result }
  if (!Array.isArray(rows)) return result
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row || !ids.includes(row.id)) continue
    if (seen.has(row.id)) { result.delete(row.id); continue }
    seen.add(row.id)
    if (typeof row.text === 'string' && row.text.length <= 64000 && row.text.trim()) result.set(row.id, row.text.trim())
  }
  return result
}

const cooling = new Map<string, number>()
const used = new Map<string, number>()
export async function admit<T>(services: Pick<VideoServices, 'getSettings' | 'videoActivity'>, kind: 'mt' | 'asr' | 'tts' | 'llm',
  binding: string, signal: AbortSignal, call: () => Promise<T>) {
  const key = kind + ':' + binding
  const limit = gatewayConcurrency(binding, services.getSettings().modelGateway.concurrency?.[kind])
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    while (await services.videoActivity?.() || (cooling.get(key) ?? 0) > Date.now() || (used.get(key) ?? 0) >= limit) {
      await new Promise(resolve => setTimeout(resolve, 200))
      signal.throwIfAborted()
    }
    used.set(key, (used.get(key) ?? 0) + 1)
    try { return await call() }
    catch (error) {
      const code = (error as { code?: string }).code
      if (attempt >= 2 || !/429|rate[_ -]?limit/i.test(String(code) + ' ' + String(error))) throw error
      cooling.set(key, Date.now() + 1000 * 2 ** attempt)
    } finally { used.set(key, (used.get(key) ?? 1) - 1) }
  }
}

function context(project: VideoProject, i: number) {
  const { cues, options } = project
  if (!options.context || !options.mt.startsWith('structured:')) return []
  return [i - 1, i + 1].flatMap(j => {
    const row = cues[j]
    if (!row || row.protected || row.ignored || row.speaker !== cues[i].speaker || Math.max(row.start - cues[i].end, cues[i].start - row.end) > 3) return []
    return [{ side: j < i ? 'before' : 'after', text: row.source, index: j }]
  })
}

export interface Pipeline {
  signal: AbortSignal
  selected?: string[]
  redo?: boolean
  get(key: string): string | undefined | Promise<string | undefined>
  put(key: string, value: string): void | Promise<void>
  publish(rows: VideoCue[]): void | Promise<void> | number
}

export function eligibleVideoRow(row: VideoCue, redo?: boolean) {
  return translatable(row) && !row.keepEmpty && (redo || !row.locked && (missing(row) || !!row.cacheKey))
}

export async function translateVideoProject(project: VideoProject, services: VideoServices, run: Pipeline) {
  const { source, target, cues, options } = project
  const model = options.mt
  const structured = model.startsWith('structured:')
  const llm = model.slice('structured:'.length)
  const controller = new AbortController()
  const signal = AbortSignal.any([run.signal, controller.signal])
  const selected = run.selected && new Set(run.selected)
  const rules = await services.videoWordRules?.() ?? emptyWordRules()
  const config = await services.videoProcessing?.()
  const settings = services.getSettings()
  const profile = settings.translation.customModels?.find(item =>
    'mt-custom:' + item.id === model || structured && ('custom:' + item.id === llm || item.id === llm))
  const values = config?.values ?? {}
  const rulesForVideo = activeRules(values, 'video')
  const optimize = supportsTranslationOptimization(model)
  const glossary = { mode: 'selected' as const, libraryIds: optimize ? rulesForVideo.glossary : [] }
  const preserve = optimize ? rulesForVideo : emptySceneRules
  const library = glossary.libraryIds.length ? await services.videoGlossary?.() ?? emptyGlossary() : emptyGlossary()
  const settingsKey = Object.fromEntries(Object.entries(values).filter(([key]) =>
    key === 'sceneRules:video' || (key === 'localRules' && rulesForVideo.regex.length) ||
    /^(?:tables:|script:)/.test(key) && rulesForVideo.features.some(id => key.endsWith(':' + id))))
  const template = translationTemplates(values, 'video')
  const modelKey = await videoDigest([model, profile, structured && settings.modelWorkspace, settingsKey, template])
  async function prepare(row: VideoCue, index: number) {
    const input = structured ? await services.videoPrepare?.('video', { source, target, text: row.source, model }, signal, config) : undefined
    const protect = protectTranslation(rules,
      input?.text ?? row.source, source, { scenario: 'video' }, preserve)
    const match = resolveGlossaryTerms(library, { text: protect.matchText, targetLanguage: target, context: { scenario: 'video' },
      selection: glossary })
    const reference = context(project, index)
    const dependencies = reference.map(ref => {
      const prior = protectTranslation(rules, ref.text, source, { scenario: 'video' }, preserve)
      ref.text = prior.matchText
      const related = resolveGlossaryTerms(library, { text: prior.matchText, targetLanguage: target, context: { scenario: 'video' },
        selection: glossary })
      return [prior.signature, related.signature]
    })
    const key = await videoDigest([source, target, modelKey, row.source, input?.text, protect.signature, match.signature, reference, dependencies])
    const id = crypto.randomUUID()
    return { key, row, index, input, protect, terms: match.terms, request: { id, text: protect.text, reference } }
  }
  type Item = Awaited<ReturnType<typeof prepare>>
  async function ask(items: Item[]) {
    if (!structured) {
      const item = items[0]
      const { text } = await admit(services, 'mt', model, signal, () => services.infer({
        id: crypto.randomUUID(), taskMode: 'offline', kind: 'mt', model, scenario: 'video', source, target,
        text: item.row.source, skipUnsupportedGlossary: true,
      }, signal))
      return new Map([[item.request.id, text]])
    }
    return admit(services, 'llm', llm, signal, async () => {
      if (!llm) throw new Error('VIDEO_MODEL_llm')
      const inBatch = new Set(items.map(item => item.index))
      const references = items.flatMap(({ request }, i) => request.reference
        .filter(ref => !inBatch.has(ref.index))
        .map(ref => ({ label: '第' + (i + 1) + '条' + (ref.side === 'before' ? '前文' : '后文'), text: ref.text, before: ref.side === 'before' })))
      const input = items.map(({ request: { id, text } }) => ({ id, text }))
      const prompt = renderTemplate(template.user, { text: JSON.stringify(input) })
      const context = promptContext(references).replace(/^【上下文】\n/, '')
      const system = renderWithGlossary(items.flatMap(item => item.terms), settings, llm,
        glossary => renderTemplate(template.system, {
          source: languageName(source, 'zh-CN'), target: languageName(target, 'zh-CN'), background: template.background,
          contextOriginal: context, contextBoth: context, glossary,
        }) + '\nReturn only a JSON array of {id,text} with each input id once. Keep placeholders exactly.', prompt)
      const result = await services.generate(llm, prompt, system, signal)
      return unpackVideoAnswer(result, items.map(item => item.request.id))
    })
  }
  const success = (item: Item, text: string) => ({ ...item.row, target: text, failed: false,
    cacheKey: item.key, review: false, ignored: false, old: item.row.target || undefined })
  async function batch(items: Item[], attempt = 0): Promise<void> {
    if (!items.length) return
    const answer = await ask(items)
    const failed: Item[] = []
    const done: VideoCue[] = []
    for (const item of items) {
      signal.throwIfAborted()
      try {
        let value = answer.get(item.request.id) ?? ''
        if (structured) {
          value = item.protect.restore(value)
          if (item.input) value = await item.input.finish(value)
        }
        if (!value.replace(/[\s\u200b-\u200d\ufeff]/g, '') || value.length > 64000) throw new Error('VIDEO_EMPTY_TRANSLATION')
        done.push(success(item, value))
        await run.put(item.key, value)
      } catch { failed.push(item) }
    }
    signal.throwIfAborted()
    if (done.length) await run.publish(done)
    if (!failed.length) return
    if (attempt >= 2) { await run.publish(failed.map(item => ({ ...item.row, failed: true }))); return }
    const size = attempt ? 1 : Math.max(1, Math.floor(items.length / 2))
    for (let i = 0; i < failed.length; i += size) {
      await batch(failed.slice(i, i + size).map(item => ({ ...item, request: { ...item.request, reference: [] } })), attempt + 1)
    }
  }
  const indices = cues.flatMap((row, index) => {
    if (!eligibleVideoRow(row, run.redo) || selected && !selected.has(row.id!)) return []
    return [index]
  })
  let offset = 0
  const size = structured && options.context ? 8 : 1
  const worker = async () => {
    while (offset < indices.length) {
      signal.throwIfAborted()
      const start = offset++
      while (offset < indices.length && offset - start < size) {
        const index = indices[offset]
        const prior = cues[indices[offset - 1]]
        if (indices[offset - 1] !== index - 1 || cues[index].speaker !== prior.speaker || cues[index].start - prior.end > 3) break
        offset++
      }
      const chunk = indices.slice(start, offset)
      const items: Item[] = []
      const cached: VideoCue[] = []
      for (const index of chunk) {
        const item = await prepare(cues[index], index)
        if (!run.redo && !missing(item.row)) {
          if (item.row.cacheKey !== item.key && !item.row.review) cached.push({ ...item.row, review: true })
          continue
        }
        const hit = item.input?.skip ? item.input.text : !run.redo ? await run.get(item.key) : undefined
        if (hit) cached.push(success(item, hit))
        else items.push(item)
      }
      signal.throwIfAborted()
      if (cached.length) await run.publish(cached)
      await batch(items)
    }
  }
  const kind = structured ? 'llm' : 'mt'
  const parallel = Math.min(4, gatewayConcurrency(structured ? llm : model, settings.modelGateway.concurrency?.[kind]))
  try { await Promise.all(Array.from({ length: parallel }, worker)) }
  finally { controller.abort() }
}
