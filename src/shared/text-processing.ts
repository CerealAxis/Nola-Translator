import { z } from 'zod'
import prompts from '../../engine/nola_translator_engine/backend/translation-prompts.json'

export const translationPrompts = prompts
export type PromptName = keyof typeof prompts
export type PromptVariable = 'source' | 'target' | 'context' | 'glossary' | 'text'
const placeholder = /{{(\w+)}}/g

export function promptVariables(name: PromptName): PromptVariable[] {
  return [...new Set(Array.from(prompts[name].matchAll(placeholder), match => match[1] as PromptVariable))]
}

export function validPrompt(name: PromptName, template: string) {
  const allowed = promptVariables(name)
  const remaining = template.replace(placeholder, (token, key) => allowed.includes(key) ? '' : token)
  return template.length <= 3000 && !remaining.includes('{{') && !remaining.includes('}}')
    && template.trimEnd().endsWith('{{text}}') && template.split('{{text}}').length === 2
    && template.split('{{glossary}}').length === 2 && template.includes('{{target}}')
}

export function renderPrompt(name: PromptName, values: Record<string, unknown> | undefined, data: Partial<Record<PromptVariable, string>>) {
  const custom = values?.['prompt:' + name]
  const template = typeof custom === 'string' && validPrompt(name, custom) ? custom : prompts[name]
  return template.replace(placeholder, (_, key: PromptVariable) => data[key] ?? '')
}

export const preprocessingIds = [
  'normalize', 'controls', 'breaks', 'lines', 'tags', 'braces', 'quotes', 'shift-jis',
  'ascii-punctuation', 'digits', 'letters', 'replace', 'repeat-chars', 'repeat-block',
  'repeat-segments', 'repeat-suffix', 'repeat-prefix', 'python-pre',
] as const

const featureId = z.enum([...preprocessingIds, 'replace-before', 'skip-punctuation', 'replace-after',
  'python-optimize', 'arabic', 'vndb', 'glossary', 'protect', 'mask'])
const replacementId = '(?:replace|replace-before|replace-after)'
const rule = z.object({
  id: z.string().max(128), pattern: z.string().max(8192), replacement: z.string().max(8192),
  regex: z.boolean().default(false), escape: z.boolean().default(false),
  caseSensitive: z.boolean().default(false), wholeWord: z.boolean().default(false),
})
export const ruleTableSchema = z.object({ version: z.string().max(40).optional(), id: z.string().max(128), name: z.string().max(256), rules: z.array(rule).max(10000) })
const options = z.object({
  form: z.enum(['NFC', 'NFD', 'NFKC', 'NFKD']).optional(),
  count: z.string().regex(/^\d{1,8}$/).optional(),
  keepEnd: z.boolean().optional(),
  keepSingle: z.boolean().optional(),
  vndbId: z.string().trim().regex(/^(?:v?\d{1,10})?$/i).optional(),
  vndbTargets: z.object({ replace: z.boolean(), glossary: z.boolean() }).optional(),
})
const script = z.string().max(262144).nullable()
export const textScene = /^(?:quick-interpret|meeting|video|document|screen|tool|game:[\w-]{1,128}|comic:[\w-]{1,128})$/

export function supportsTranslationOptimization(model = '') {
  return !/^(?:cloud:|resource:)?(?:google|microsoft|mymemory|recognition|nllb|opus|m2m100|marian|madlad|wmt21|crisp)(?:[-_]|$)/i.test(model)
}

export const hotwordLibrarySchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  version: z.string().trim().min(1).max(40),
  enabled: z.boolean(),
  words: z.array(z.string().trim().min(1).max(64).regex(/^(?!.*<\|)[^\r\n\0]+$/))
    .max(10000).transform(words => [...new Set(words)]),
})
export type HotwordLibrary = z.infer<typeof hotwordLibrarySchema>
export const hotwordLibrariesSchema = z.array(hotwordLibrarySchema).max(1000)
  .refine(items => new Set(items.map(item => item.id)).size === items.length)
  .refine(items => [...new Set(items.filter(item => item.enabled).flatMap(item => item.words))].join(', ').length <= 512)

export function parseTextSetting(key: string, value: unknown): unknown {
  if (key.startsWith('prompt:') && Object.hasOwn(prompts, key.slice(7))) {
    return z.string().trim().refine(text => validPrompt(key.slice(7) as PromptName, text)).nullable().parse(value)
  }
  if (key === 'hotwordLibraries') return hotwordLibrariesSchema.parse(value)
  if (key === 'hotwordsEnabled') return z.boolean().parse(value)
  if (['hotwords:quick-interpret', 'hotwords:meeting', 'hotwords:game:voice', 'hotwords:video', 'hotwords:tool'].includes(key)) return z.boolean().parse(value)
  if (key === 'enabled') return z.partialRecord(featureId, z.boolean()).parse(value)
  if (key === 'rank') return z.array(z.enum(preprocessingIds)).max(preprocessingIds.length).parse(value)
  if (key.startsWith('preprocess:') && textScene.test(key.slice(11))) return z.boolean().parse(value)
  if (key.startsWith('scene:') && textScene.test(key.slice(6))) return z.boolean().parse(value)
  if (key.startsWith('options:')) {
    featureId.parse(key.slice(8))
    return options.parse(value)
  }
  if (new RegExp('^tables:' + replacementId + '$').test(key)) return z.array(ruleTableSchema).max(200).parse(value)
  if (key === 'script:python-pre' || key === 'script:python-optimize') return script.parse(value)
  throw new Error('invalidTextProcessingSetting')
}

export interface TextProcessingConfig {
  revision: number
  values: Record<string, unknown>
}

export type TextReplacementTable = z.infer<typeof ruleTableSchema>

export interface TextProcessingRequest {
  text: string
  source?: string
  target?: string
  kind?: 'text' | 'hook' | 'embedded' | 'preview'
}

export interface TextProcessingResult {
  text: string
  skip: boolean
  context?: unknown
  issues: { feature: string; reason: string }[]
}

export function textProcessingErrorKey(reason: string) {
  switch (reason) {
    case 'regex': return 'textProcessingRegexFailed'
    case 'script': return 'textProcessingScriptFailed'
    case 'worker': return 'textProcessingWorkerFailed'
    case 'vndb': return 'textProcessingVndbFailed'
    default: return 'textProcessingFailed'
  }
}

export interface TextProcessingBridge {
  snapshot: () => Promise<TextProcessingConfig>
  save: (key: string, value: unknown) => Promise<TextProcessingConfig>
  preview: (text: string, overrides?: Record<string, unknown>) => Promise<TextProcessingResult>
  onChanged: (callback: (config: TextProcessingConfig) => void) => () => void
  onError: (callback: (issue: TextProcessingResult['issues'][number]) => void) => () => void
}
