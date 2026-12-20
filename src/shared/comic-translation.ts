import { z } from 'zod'
import type { ComicConfig, ComicRegion, ComicWorkflow } from './comic'
import { glossaryTermsSchema, type GlossaryDocument } from './glossary'
import { renderWithGlossary, requestGlossaryTerms, resolveGlossaryTerms } from './glossary-match'
import type { AppSettings } from './settings'
import { emptyWordRules, protectTranslation, type WordRulesDocument } from './word-rules'
import type { DirectModelRequest, DirectModelResult } from './agent-workspace'
import type { ModelGatewaySnapshot } from './model-gateway'
import type { TranslationProcessing } from './text-prepare'
import { languageName } from './languages'
import { promptContext, renderPrompt, renderTemplate, translationTemplates, type TextProcessingConfig } from './text-processing'

export interface ComicModelInput { bookId: string; kind: ComicWorkflow; config: ComicConfig; page: { regions: ComicRegion[] }; sourceImage?: string; regionImages?: Record<string, string>; regionIds?: string[]; glossaryDocument?: GlossaryDocument; wordRulesDocument?: WordRulesDocument; modelConfigSignature?: string; textProcessingDocument?: TextProcessingConfig }
export interface ComicTranslationServices {
  settings?: AppSettings
  glossary(): Promise<GlossaryDocument>
  wordRules(): Promise<WordRulesDocument>
  modelConfigSignature?(): string
  textProcessing?: TranslationProcessing
  gateway: {
    snapshotWithCatalog(): Promise<Pick<ModelGatewaySnapshot, 'availableModels'>>
    infer(request: DirectModelRequest, signal: AbortSignal): Promise<DirectModelResult>
    acquireLanguageModel(binding: string): Promise<{
      generate(prompt: string, image?: string, system?: string): Promise<string>
      release(error?: unknown): void
    }>
  }
}
const answerSchema = z.array(z.object({ id: z.string().uuid(), text: z.string().max(64000) }).strict()).max(2048)
export function parseComicModelOutput(raw: string, ids: string[]) {
  try {
    const result = answerSchema.parse(JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')))
    if (result.length !== ids.length || new Set(result.map(item => item.id)).size !== ids.length || result.some(item => !ids.includes(item.id))) throw new Error('comicInvalidModelResult')
    return result
  } catch { throw new Error('comicInvalidModelResult') }
}

export async function translateComicPage(services: ComicTranslationServices, input: ComicModelInput, signal: AbortSignal) {
  if (input.modelConfigSignature && input.modelConfigSignature !== services.modelConfigSignature?.()) throw new Error('modelConfigChanged')
  const { config } = input
  const binding = input.kind === 'visual' ? config.visualModel : input.kind === 'proof' ? config.proofModel : config.normalModel
  const candidates = input.page.regions.filter(region => !region.ignored && !region.locked && region.sourceText.trim() && (!input.regionIds || input.regionIds.includes(region.id)))
  const skipped: { id: string; text: string }[] = []
  const prepared = new Map<string, Awaited<ReturnType<TranslationProcessing['prepare']>>>()
  const regions: ComicRegion[] = []
  const source = config.sourceLanguage, target = config.targetLanguage
  for (const region of candidates) {
    signal.throwIfAborted()
    const processing = await services.textProcessing?.prepare('comic:' + input.bookId,
      { model: binding, text: region.sourceText, source, target }, signal, input.textProcessingDocument)
    if (processing?.skip) {
      skipped.push({ id: region.id, text: processing.text })
    } else {
      regions.push(processing ? { ...region, sourceText: processing.text } : region)
      if (processing) prepared.set(region.id, processing)
    }
  }
  if (!regions.length) return skipped
  if (!binding) throw new Error('modelUnavailable')
  const catalog = (await services.gateway.snapshotWithCatalog()).availableModels
  const usesLlm = input.kind === 'visual' || input.kind === 'proof'
  const llm = usesLlm ? catalog?.llm?.find(model => model.binding === binding) : undefined
  const mt = !usesLlm ? catalog?.mt?.find(model => model.binding === binding) : undefined
  if (!llm && !mt) throw new Error('modelUnavailable')
  const [glossary, words] = await Promise.all([input.glossaryDocument ?? services.glossary(), input.wordRulesDocument ?? services.wordRules()])
  const matches = regions.map(region => {
    const processing = prepared.get(region.id)
    return resolveGlossaryTerms(glossary, { text: region.sourceText, targetLanguage: config.targetLanguage,
      context: { scenario: 'comic', projectId: input.bookId },
      selection: processing?.glossary ?? { mode: 'off' } }, false)
  })
  const uniqueTerms = (terms: typeof matches[number]['terms']) => [...new Map(terms.map(term => [JSON.stringify(term), term])).values()]
  const protectedTexts = regions.map((region, index) => {
    const processing = prepared.get(region.id)
    const preserve = protectTranslation(words,
      region.sourceText, config.sourceLanguage, { scenario: 'comic', projectId: input.bookId }, processing?.wordRules ?? { mode: 'off' })
    const keepRules = emptyWordRules()
    keepRules.libraries = [{ id: crypto.randomUUID(), kind: 'preserve', name: 'glossary keep', enabled: true, scope: { mode: 'global' },
      entries: matches[index].hits.filter(hit => hit.term.mode === 'keep').map(hit => ({ id: crypto.randomUUID(), text: hit.actual, language: '*', caseSensitive: true, enabled: true })) }]
    const keep = protectTranslation(keepRules, preserve.text, config.sourceLanguage, { scenario: 'comic', projectId: input.bookId })
    const terms = matches[index].hits.filter(hit => hit.term.mode === 'fixed' && !preserve.hits.some(protectedHit => hit.start < protectedHit.end && hit.end > protectedHit.start)).map(hit => hit.term)
    const restore = (output: string) => preserve.restore(keep.restore(output))
    return { text: keep.text, restore, terms,
      finish: async (output: string) => processing ? processing.finish(restore(output)) : restore(output) }
  })
  if (!llm) {
    const result = [...skipped]
    for (const [index, region] of regions.entries()) {
      signal.throwIfAborted()
      const translated = await services.gateway.infer({ id: crypto.randomUUID(), kind: 'mt', model: binding, textScene: 'comic:text', text: protectedTexts[index].text,
        source: config.sourceLanguage, target: config.targetLanguage, glossary: glossaryTermsSchema.parse(requestGlossaryTerms(uniqueTerms(protectedTexts[index].terms))),
      }, signal)
      result.push({ id: region.id, text: await protectedTexts[index].finish(translated.text ?? '') })
    }
    return result
  }
  signal.throwIfAborted()
  const acquiring = services.gateway.acquireLanguageModel(binding)
  let onAbort: () => void = () => {}
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  let lease: Awaited<typeof acquiring>
  try { lease = await Promise.race([acquiring, cancelled]) }
  catch (error) { if (signal.aborted) void acquiring.then(value => value.release(error)).catch(() => {}); throw error }
  finally { signal.removeEventListener('abort', onAbort) }
  let failure: unknown
  try {
    let current = regions.map((region, index) => ({ id: region.id, source: protectedTexts[index].text, translation: region.targetText ?? '' }))
    const rounds = input.kind === 'proof' ? config.rounds : 1
    let result: { id: string; text: string }[] = []
    const terms = uniqueTerms(protectedTexts.flatMap(item => item.terms))
    const values = (input.textProcessingDocument ?? services.textProcessing?.snapshot())?.values
    const positions = regions.slice(0, 16).map((region, i) =>
      (i + 1) + '=(' + Math.round(region.x) + ',' + Math.round(region.y) + ')')
    const confirmed = input.regionIds ? [] : input.page.regions
      .filter(region => region.locked && !region.ignored && region.targetText?.trim())
      .slice(0, 2).map(region => ({ label: '同页已定稿对白', text: region.targetText! }))
    const context = promptContext([...confirmed, { label: '同页气泡位置（序号及左上角坐标）', text: positions.join('，') }])
    for (let round = 0; round < rounds; round++) {
      const template = translationTemplates(values, 'comic:text')
      const proof = input.kind === 'proof'
      const text = JSON.stringify(current)
      const data = { source: languageName(source, 'zh-CN'), target: languageName(target, 'zh-CN') }
      const prompt = proof ? text : renderTemplate(template.user, { text })
      const reference = context.replace(/^【上下文】\n/, '')
      const system = renderWithGlossary(terms, services.settings, binding, glossary => proof
        ? renderPrompt('comicProof', values, { ...data, context, glossary }).trim()
        : renderTemplate(template.system, {
          ...data, background: template.background, contextBoth: reference, contextTranslation: reference, glossary,
        }) + '\n仅返回 JSON 数组，每项为 {"id":"原始 id","text":"译文"}。', prompt)
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted()
        const response = await lease.generate(prompt, llm.images ? input.sourceImage : undefined, system)
        signal.throwIfAborted()
        try {
          result = parseComicModelOutput(response, regions.map(region => region.id))
          for (const [index, region] of regions.entries()) protectedTexts[index].restore(result.find(item => item.id === region.id)!.text)
          break
        } catch (error) {
          if (attempt) throw error
        }
      }
      current = current.map(item => ({ ...item, translation: result.find(value => value.id === item.id)!.text }))
    }
    const output = [...skipped]
    for (const [index, region] of regions.entries()) {
      output.push({ id: region.id, text: await protectedTexts[index].finish(result.find(item => item.id === region.id)!.text) })
    }
    return output
  } catch (error) { failure = error; throw error }
  finally { lease.release(failure) }
}
