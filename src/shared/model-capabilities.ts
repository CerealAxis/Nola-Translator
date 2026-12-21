import { z } from 'zod'
import { INDEX_NAILONG_GGUF_MODEL_IDS, INDEX_NAILONG_TRANSFORMERS_MODEL_IDS, INDEX_TRANSLATE_LANGUAGES, INDEX_TRANSLATE_MODEL_IDS, INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS } from './index-translate'
import { LANGUAGE_CODES, normalizeLanguage } from './languages'
import { HYMT3_LANGUAGES, HYMT3_LLAMA_MODEL_IDS, HYMT3_ONNX_MODEL_IDS, HYMT3_TRANSFORMERS_MODEL_IDS } from './hymt3'
import { HYMT2_ADDITIONAL_LLAMA_MODEL_IDS, HYMT2_ADDITIONAL_TRANSFORMERS_MODEL_IDS } from './hymt2'
import { QWEN35_MODEL_IDS } from './qwen35'
import type { ResourceRecord } from './contracts'

const language = z.string().refine(code => LANGUAGE_CODES.includes(normalizeLanguage(code)) || INDEX_TRANSLATE_LANGUAGES.includes(normalizeLanguage(code)))
const languages = z.array(language)
const sourceLanguages = z.array(z.string().refine(code => code === 'auto' || language.safeParse(code).success))
export const modelConfigurationSchema = z.object({
  slot: z.enum(['recognition', 'translation']),
  engine: z.enum(['pytorch', 'llama', 'crisp', 'onnx']),
  languages,
  supportsAutoDetection: z.boolean(),
  sourceLanguages,
  targetLanguages: languages,
  translationPairs: z.array(z.object({ source: language, target: language }).strict()).max(512).optional(),
}).strict().superRefine((value, context) => {
  const required = value.slot === 'recognition' ? (value.supportsAutoDetection ? [] : [value.languages]) : [value.sourceLanguages, value.targetLanguages]
  if (required.some(items => items.length === 0)) context.addIssue({ code: 'custom', message: 'missingLanguages' })
  if (value.translationPairs?.length === 0) context.addIssue({ code: 'custom', message: 'missingPairs' })
  if (value.translationPairs?.some(pair => !value.sourceLanguages.map(normalizeLanguage).includes(normalizeLanguage(pair.source)) || !value.targetLanguages.map(normalizeLanguage).includes(normalizeLanguage(pair.target)))) {
    context.addIssue({ code: 'custom', message: 'invalidPair' })
  }
})
export type ModelConfiguration = z.infer<typeof modelConfigurationSchema>
export const QWEN_LANGUAGES: readonly string[] = ["zh", "en", "yue", "ar", "de", "fr", "es", "pt", "id", "it", "ko", "ru", "th", "vi", "ja", "tr", "hi", "ms", "nl", "sv", "da", "fi", "pl", "cs", "tl", "fa", "el", "hu", "mk", "ro"]
export const FUN_ASR_NANO_LANGUAGES: readonly string[] = ['zh', 'en', 'ja', 'yue']
export const FUN_ASR_MLT_NANO_LANGUAGES: readonly string[] = ['zh', 'en', 'yue', 'ja', 'ko', 'vi', 'id', 'th', 'ms', 'tl', 'ar', 'hi', 'bg', 'hr', 'cs', 'da', 'nl', 'et', 'fi', 'el', 'hu', 'ga', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv']
export const VIBEVOICE_ASR_LANGUAGES: readonly string[] = ['en', 'zh', 'es', 'pt', 'de', 'ja', 'ko', 'fr', 'ru', 'id', 'sv', 'it', 'he', 'nl', 'pl', 'no', 'tr', 'th', 'ar', 'hu', 'ca', 'cs', 'da', 'fa', 'af', 'hi', 'fi', 'et', 'el', 'ro', 'vi', 'bg', 'is', 'sl', 'sk', 'lt', 'sw', 'uk', 'lv', 'hr', 'ne', 'sr', 'tl', 'ms', 'ur', 'mn', 'hy', 'jv']
export const MOSS_ASR_LANGUAGES = 'zh en fr de it es ja ko ru th vi tl ur tr'.split(' ')
export const MIMO_ASR_LANGUAGES: readonly string[] = ['zh', 'en', 'yue']
export const HYMT2_LANGUAGES: readonly string[] = ["zh", "en", "fr", "pt", "es", "ja", "tr", "ru", "ar", "ko", "th", "it", "de", "vi", "ms", "id", "tl", "hi", "zh-Hant", "pl", "cs", "nl", "km", "my", "fa", "gu", "ur", "te", "mr", "he", "bn", "ta", "uk", "bo", "kk", "mn", "ug", "yue"]
const recognition = (codes: readonly string[], engine: 'pytorch' | 'llama' | 'crisp' | 'onnx' = 'pytorch'): ModelConfiguration => ({ slot: 'recognition', engine, languages: [...codes], supportsAutoDetection: true, sourceLanguages: [], targetLanguages: [] })
const translation = (codes: readonly string[], engine: 'llama' | 'pytorch' | 'crisp' | 'onnx', targetCodes: readonly string[] = codes): ModelConfiguration => ({ slot: 'translation', engine, languages: [], supportsAutoDetection: engine !== 'crisp', sourceLanguages: [...(engine === 'crisp' ? [] : ['auto']), ...codes], targetLanguages: [...targetCodes] })
export const RECOMMENDED_CONFIGURATIONS: Record<string, ModelConfiguration> = {
  'qwen3-asr-1.7b-hf': recognition(QWEN_LANGUAGES),
  'qwen3-asr-0.6b-hf': recognition(QWEN_LANGUAGES),
  ...Object.fromEntries(['0.6b', '1.7b'].flatMap(size => ['q4-k-m', 'q8-0', 'bf16', 'iq4-xs', 'q2-k', 'q3-k-l', 'q3-k-m', 'q3-k-s', 'q4-k-s', 'q5-k-m', 'q5-k-s', 'q6-k'].map(variant => `qwen3-asr-${size}-gguf-${variant}`)).map(id => [id, recognition(QWEN_LANGUAGES, 'llama')])),
  'sensevoice-small': recognition(['zh', 'en', 'yue', 'ja', 'ko']),
  'fun-asr-nano-2512-pytorch': recognition(FUN_ASR_NANO_LANGUAGES),
  'fun-asr-mlt-nano-2512-pytorch': recognition(FUN_ASR_MLT_NANO_LANGUAGES),
  ...Object.fromEntries(['q4-k', 'q8-0', 'f16'].map(variant => [`sensevoice-small-crisp-${variant}`, recognition(['zh', 'en', 'yue', 'ja', 'ko'], 'crisp')])),
  ...Object.fromEntries(['0.6b', '1.7b'].flatMap(size => ['q4-k', 'q8-0', 'f16'].map(variant => `qwen3-asr-${size}-crisp-${variant}`)).map(id => [id, recognition(QWEN_LANGUAGES, 'crisp')])),
  ...Object.fromEntries(['fun-asr-nano', 'vibevoice-asr', 'mimo-v2.5-asr'].flatMap(family => {
    const supportedLanguages = family === 'fun-asr-nano' ? FUN_ASR_NANO_LANGUAGES : family === 'vibevoice-asr' ? VIBEVOICE_ASR_LANGUAGES : MIMO_ASR_LANGUAGES
    return ['q4-k', 'q8-0', 'f16'].map(variant => [`${family}-${variant}`, recognition(supportedLanguages, 'crisp')])
  })),
  ...Object.fromEntries(['q4-k-m', 'q8-0', 'bf16'].map(variant => [
    `vibevoice-asr-8b-llama-${variant}`,
    recognition(VIBEVOICE_ASR_LANGUAGES, 'llama'),
  ])),
  'haas-ja-v1.0-pytorch': { ...recognition(['ja']), supportsAutoDetection: false },
  ...Object.fromEntries(['int4', 'int8', 'fp32'].map(variant => [`haas-ja-v1.0-onnx-${variant}`, { ...recognition(['ja'], 'onnx'), supportsAutoDetection: false }])),
  ...Object.fromEntries(['q3-mixed', 'q4-k', 'q8-0', 'f16'].map(variant => [`haas-ja-v1.0-crisp-${variant}`, { ...recognition(['ja'], 'crisp'), supportsAutoDetection: false }])),
  'moss-transcribe-diarize-0.9b-crisp-q4-k': recognition(MOSS_ASR_LANGUAGES, 'crisp'),
  'moss-transcribe-diarize-0.9b-crisp-q8-0': recognition(MOSS_ASR_LANGUAGES, 'crisp'),
  'moss-transcribe-diarize-0.9b-pytorch-bf16': recognition(MOSS_ASR_LANGUAGES),
  'moss-transcribe-diarize-0.9b-onnx-int4': recognition(MOSS_ASR_LANGUAGES, 'onnx'),
  'vibevoice-asr-8b-pytorch-bf16': recognition(VIBEVOICE_ASR_LANGUAGES),
  'hy-mt2-1.8b-q4-k-m': translation(HYMT2_LANGUAGES, 'llama'),
  'hy-mt2-1.8b-q3-k-m': translation(HYMT2_LANGUAGES, 'llama'),
  'hy-mt2-1.8b-iq2-m': translation(HYMT2_LANGUAGES, 'llama'),
  'hy-mt2-7b-q4-k-m': translation(HYMT2_LANGUAGES, 'llama'),
  ...Object.fromEntries(HYMT2_ADDITIONAL_LLAMA_MODEL_IDS.map(id => [id, translation(HYMT2_LANGUAGES, 'llama')])),
  ...Object.fromEntries(HYMT2_ADDITIONAL_TRANSFORMERS_MODEL_IDS.map(id => [id, translation(HYMT2_LANGUAGES, 'pytorch')])),
  ...Object.fromEntries(HYMT3_LLAMA_MODEL_IDS.map(id => [id, translation(HYMT3_LANGUAGES, 'llama')])),
  ...Object.fromEntries(HYMT3_TRANSFORMERS_MODEL_IDS.map(id => [id, translation(HYMT3_LANGUAGES, 'pytorch')])),
  ...Object.fromEntries(HYMT3_ONNX_MODEL_IDS.map(id => [id, translation(HYMT3_LANGUAGES, 'onnx')])),
  ...Object.fromEntries(INDEX_TRANSLATE_MODEL_IDS.map(id => [id, translation(INDEX_TRANSLATE_LANGUAGES, 'llama')])),
  ...Object.fromEntries(INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS.map(id => [id, translation(INDEX_TRANSLATE_LANGUAGES, 'pytorch')])),
  ...Object.fromEntries(INDEX_NAILONG_GGUF_MODEL_IDS.map(id => [id, translation(INDEX_TRANSLATE_LANGUAGES, 'llama')])),
  ...Object.fromEntries(INDEX_NAILONG_TRANSFORMERS_MODEL_IDS.map(id => [id, translation(INDEX_TRANSLATE_LANGUAGES, 'pytorch')])),
  ...Object.fromEntries(QWEN35_MODEL_IDS.map(id => [id, translation(LANGUAGE_CODES, 'llama')])),
}
export function configurationOf(model: Pick<ResourceRecord, 'resourceId' | 'configuration'> | undefined): ModelConfiguration | undefined {
  return model?.configuration ?? (model ? RECOMMENDED_CONFIGURATIONS[model.resourceId] : undefined)
}
export function isModelReady(model: ResourceRecord): boolean { return model.installed && !!configurationOf(model) }
export function needsModelConfiguration(record: ResourceRecord): boolean {
  return record.installed && record.resourceId.startsWith('hub:')
    && (record.kind === 'recognitionModel' || record.kind === 'translationModel') && !configurationOf(record)
}
export function recognitionLanguages(model: ResourceRecord | undefined): string[] {
  const config = configurationOf(model)
  if (config?.slot !== 'recognition') return []
  const codes = new Set(config.languages.map(normalizeLanguage))
  if (codes.has('zh')) codes.add('zh-Hant')
  return [...(config.supportsAutoDetection ? ['auto'] : []), ...codes]
}
export function supportsTranslation(model: ResourceRecord | undefined, source: string, target: string): boolean {
  if (target === 'none') return true
  const config = configurationOf(model)
  if (config?.slot !== 'translation') return false
  const from = normalizeLanguage(source), to = normalizeLanguage(target)
  if (!config.targetLanguages.map(normalizeLanguage).includes(to)) return false
  if (from === 'auto') return config.sourceLanguages.includes('auto') && (!config.translationPairs || config.translationPairs.some(pair => normalizeLanguage(pair.target) === to))
  if (!config.sourceLanguages.map(normalizeLanguage).includes(from)) return false
  // A primary-language match can still hide code-switching, so allow the model to inspect it.
  if (from === to) return true
  return !config.translationPairs || config.translationPairs.some(pair => normalizeLanguage(pair.source) === from && normalizeLanguage(pair.target) === to)
}
export function translationLanguages(model: ResourceRecord | undefined, source: string): string[] {
  return ['none', ...new Set((configurationOf(model)?.targetLanguages ?? []).map(normalizeLanguage).filter(code => supportsTranslation(model, source, code)))]
}
