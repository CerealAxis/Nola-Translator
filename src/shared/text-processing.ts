import { z } from 'zod'
import presets from '../../engine/nola_translator_engine/backend/local-rules.json'
import promptConfig from '../../engine/nola_translator_engine/backend/translation-prompts.json'

export const { editor: defaults, ...translationPrompts } = promptConfig
const prompts = translationPrompts
export const variables = {
  system: ['source', 'target', 'background', 'glossary', 'contextOriginal', 'contextTranslation', 'contextBoth'],
  user: ['text'],
} as const
export type Variable = typeof variables[keyof typeof variables][number]
export const placeholderPattern = /\{\{(\w+)(?:\[([^\]\n{}]*)\])?\}\}/g

export function validDraft(role: 'system' | 'user', text: string) {
  const allowed: readonly string[] = variables[role]
  const tags = Array.from(text.matchAll(placeholderPattern))
  return text.length <= 3000 && !!text.trim() && !/\{\{|\}\}/.test(text.replace(placeholderPattern, ''))
    && tags.every(match => allowed.includes(match[1]))
    && new Set(tags.map(match => match[1].startsWith('context') ? 'context' : match[1])).size === tags.length
    && (role === 'system' || tags.length === 1)
}

export function renderTemplate(template: string, data: Partial<Record<Variable, string>>) {
  const hints: Partial<Record<Variable, string>> = {
    glossary: '术语库', contextOriginal: '前文原文', contextTranslation: '前文译文', contextBoth: '前文对照',
  }
  return template.split('\n').flatMap(line => {
    const filled = line.replace(placeholderPattern, (_, key: Variable, prefix?: string) => {
      if (!data[key]) return ''
      const heading = prefix ?? (hints[key] ? hints[key] + '：' : '')
      return heading ? heading + '\n' + data[key] : data[key]
    })
    return line.trim() && !filled.trim() ? [] : [filled]
  }).join('\n').trim()
}

export function translationTemplates(values: Record<string, unknown> | undefined, scene: keyof typeof defaults.backgrounds) {
  const setting = (key: string, fallback: string) => {
    const value = values?.['prompt:' + key]
    return typeof value === 'string' ? value : fallback
  }
  return {
    system: setting('system', defaults.system),
    user: setting('user', defaults.user),
    background: setting('background:' + scene, defaults.backgrounds[scene]).trim(),
  }
}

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

export function promptQuote(text: string) {
  return JSON.stringify(text.normalize('NFC').replace(/\s+/gu, ' ').trim()).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
}

export function promptContext(rows: { label: string; text: string; before?: boolean }[]) {
  let block = ''
  for (const { label, text, before } of rows) {
    const chars = Array.from(text.normalize('NFC').replace(/\s+/gu, ' ').trim())
    if (!chars.length) continue
    const excerpt = chars.length <= 256 ? text : before ? '…' + chars.slice(-255).join('') : chars.slice(0, 255).join('') + '…'
    const line = (block ? '\n' : '【上下文】\n') + label + ' ' + promptQuote(excerpt)
    if (Array.from(block + line).length <= 768) block += line
  }
  return block
}

export function renderPrompt(name: PromptName, values: Record<string, unknown> | undefined, data: Partial<Record<PromptVariable, string>>) {
  const custom = values?.['prompt:' + name]
  const template = typeof custom === 'string' && validPrompt(name, custom) ? custom : prompts[name]
  return template.replace(/^{{(context|glossary)}}\r?\n/gm, (line, key: PromptVariable) => data[key] ? line : '')
    .replace(placeholder, (_, key: PromptVariable) => data[key] ?? '')
}

const phrases = z.array(z.string().min(1).max(1024)).max(128)
const localRuleSchema = z.object({
  id: z.string().min(1).max(128),
  mode: z.enum(['find', 'regex']),
  name: z.string().max(256),
  enabled: z.boolean(),
  pattern: z.string().min(1).max(4096),
  flags: z.string().regex(/^(?!.*(.).*\1)[gims]*$/),
  replacement: z.string().max(8192),
  aliases: phrases,
  blacklist: phrases,
})
export type LocalRule = z.infer<typeof localRuleSchema>
export const localRulesSchema = z.array(localRuleSchema).max(1000)
  .refine(items => new Set(items.map(item => item.id)).size === items.length)
export const defaultLocalRules = localRulesSchema.parse(presets)

const featureId = z.enum(['local-rules', 'python-pre', 'replace-before', 'skip-punctuation', 'replace-after',
  'python-optimize', 'arabic', 'vndb', 'glossary', 'protect', 'mask'])
const replacementId = '(?:replace-before|replace-after)'
const rule = z.object({
  id: z.string().max(128), pattern: z.string().max(8192), replacement: z.string().max(8192),
  regex: z.boolean().default(false), escape: z.boolean().default(false),
  caseSensitive: z.boolean().default(false), wholeWord: z.boolean().default(false),
})
export const ruleTableSchema = z.object({ version: z.string().max(40).optional(), id: z.string().max(128), name: z.string().max(256), rules: z.array(rule).max(10000) })
const options = z.object({
  vndbId: z.string().trim().regex(/^(?:v?\d{1,10})?$/i).optional(),
  vndbTargets: z.object({ replace: z.boolean(), glossary: z.boolean() }).optional(),
})
const script = z.string().max(262144).nullable()
export const textScene = /^(?:voice-input|voice-translate|quick-interpret|meeting|recording|video|document|screen|tool|tool-asr|game:[\w-]{1,128}|comic:[\w-]{1,128})$/

const libraryIds = z.array(z.string().uuid()).max(1000)
const sceneRulesSchema = z.object({
  enabled: z.boolean(),
  regex: z.array(z.string().min(1).max(128)).max(1000),
  features: z.array(featureId).max(featureId.options.length),
  wordOverrides: z.record(z.string().uuid(), z.boolean()).optional(),
  hotwords: libraryIds, glossary: libraryIds, protect: libraryIds, mask: libraryIds,
})
export type SceneRules = z.infer<typeof sceneRulesSchema>
export const emptySceneRules: SceneRules = {
  enabled: false, regex: [], features: [], hotwords: [], glossary: [], protect: [], mask: [],
}

export function activeRules(values: TextProcessingConfig['values'], scene: string) {
  const rules = values['sceneRules:' + scene] as SceneRules | undefined
  return rules?.enabled ? rules : emptySceneRules
}

export function processingValues(values: TextProcessingConfig['values'], rules: SceneRules, model?: string) {
  const optimize = supportsTranslationOptimization(model)
  const enabled: Record<string, boolean> = {}
  for (const feature of rules.features) {
    if (feature === 'python-pre' || optimize) enabled[feature] = true
  }
  const ids = new Set(rules.regex)
  const localRules = (values.localRules as LocalRule[] ?? defaultLocalRules)
    .filter(rule => rule.mode === 'regex' && ids.has(rule.id)).map(rule => ({ ...rule, enabled: true }))
  enabled['local-rules'] = localRules.length > 0
  return { ...values, enabled, localRules }
}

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

export function hotwordsFit(libraries: HotwordLibrary[], ids: string[]) {
  const words = libraries.filter(item => ids.includes(item.id)).flatMap(item => item.words)
  return [...new Set(words)].join(', ').length <= 512
}

export function parseTextSetting(key: string, value: unknown): unknown {
  if (key === 'prompt:system' || key === 'prompt:user') {
    return z.string().refine(text => validDraft(key === 'prompt:system' ? 'system' : 'user', text)).nullable().parse(value)
  }
  if (key.startsWith('prompt:background:') && Object.hasOwn(defaults.backgrounds, key.slice('prompt:background:'.length))) {
    return z.string().max(3000).nullable().parse(value)
  }
  // Preserve old overrides when saving other settings, without injecting a second translation task.
  if (['prompt:general', 'prompt:subtitle', 'prompt:gameVoice'].includes(key)) {
    return z.string().max(3000).nullable().parse(value)
  }
  if (key.startsWith('prompt:') && Object.hasOwn(prompts, key.slice(7))) {
    return z.string().trim().refine(text => validPrompt(key.slice(7) as PromptName, text)).nullable().parse(value)
  }
  if (key.startsWith('sceneRules:') && textScene.test(key.slice('sceneRules:'.length))) return sceneRulesSchema.parse(value)
  if (key === 'hotwordLibraries') return hotwordLibrariesSchema.parse(value)
  if (key === 'hotwordsEnabled') return z.boolean().parse(value)
  if (['hotwords:quick-interpret', 'hotwords:meeting', 'hotwords:game:voice', 'hotwords:video', 'hotwords:tool',
    'hotwords:voice-input', 'hotwords:voice-translate'].includes(key)) return z.boolean().parse(value)
  if (key === 'localRules') return localRulesSchema.parse(value)
  if (key === 'enabled') {
    const entries = z.record(z.string(), z.boolean()).parse(value)
    return Object.fromEntries(Object.entries(entries).filter(([id]) => featureId.safeParse(id).success))
  }
  if (/^(?:localRulesEnabled|preprocess|scene):/.test(key) && textScene.test(key.slice(key.indexOf(':') + 1))) {
    return z.boolean().parse(value)
  }
  if (key === 'options:vndb') return options.parse(value)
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
