import { describe, expect, it } from 'vitest'
import type { ResourceRecord } from './contracts'
import { parseCommandLine, parseEventLine } from './schemas'
import { configurationOf, isModelReady, modelConfigurationSchema, recognitionLanguages, supportsTranslation, translationLanguages } from './model-capabilities'
import type { ModelConfiguration } from './model-capabilities'
import { LANGUAGE_CODES, LANGUAGE_LABELS, languageName, normalizeLanguage } from './languages'
import { INDEX_TRANSLATE_LANGUAGES, INDEX_TRANSLATE_MODEL_IDS, INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS } from './index-translate'
import { HYMT3_LANGUAGES, HYMT3_LLAMA_MODEL_IDS, HYMT3_TRANSFORMERS_MODEL_IDS } from './hymt3'
import { HYMT2_COMMUNITY_LLAMA_MODEL_IDS } from './hymt2'
import { QWEN35_MODEL_IDS } from './qwen35'
import { modelEngines } from './model-engines'

function record(id: string, configuration?: ModelConfiguration): ResourceRecord {
  return { resourceId: id, kind: 'translationModel', provider: 'llama.cpp', name: id, description: 'Test model', languages: [], installed: true, installedBytes: 0, state: 'idle', cancellable: false, configuration }
}
const bilingual: ModelConfiguration = { slot: 'translation', engine: 'llama', languages: [], supportsAutoDetection: true, sourceLanguages: ['auto', 'en', 'ja'], targetLanguages: ['en', 'ja'] }

describe('model language capabilities', () => {
  it('names every catalog language in all six UI locales without rewriting inference codes', () => {
    expect(languageName('ff', 'zh-CN')).toBe('富拉语')
    expect(languageName('ns', 'zh-CN')).toBe('北索托语')
    for (const code of ['ff', 'ns', 'abq', 'lbe', 'tab', 'sck']) expect(normalizeLanguage(code)).toBe(code)
    for (const code of Object.keys(LANGUAGE_LABELS)) {
      for (const locale of ['zh-CN', 'zh-TW', 'zh-HK', 'en', 'ja', 'ko'] as const) {
        expect(languageName(code, locale).toLowerCase(), `${locale}: ${code}`).not.toBe(code.toLowerCase())
      }
    }
  })
  it('selects backend by weight loader for both tasks', () => {
    expect(modelEngines({ provider: 'llama-asr' })).toEqual(['llama'])
    expect(modelEngines({ provider: 'transformers-causal' })).toEqual(['pytorch'])
  })
  it('offers the verified Index-Translate language presets through the llama engine', () => {
    for (const id of INDEX_TRANSLATE_MODEL_IDS) {
      const model = record(id)
      expect(configurationOf(model)?.engine).toBe('llama')
      expect(supportsTranslation(model, 'ja', 'zh')).toBe(true)
      expect(supportsTranslation(model, 'auto', 'en')).toBe(true)
      expect(supportsTranslation(model, 'en', 'yue')).toBe(false)
    }
    expect(modelEngines({ provider: 'index-translate' })).toEqual(['llama'])
  })
  it('offers the official 2B BF16, FP8 and FP4 snapshots through the PyTorch loader', () => {
    for (const id of INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS) {
      const model = record(id)
      expect(configurationOf(model)?.engine).toBe('pytorch')
      expect(supportsTranslation(model, 'ja', 'zh')).toBe(true)
      expect(supportsTranslation(model, 'auto', 'en')).toBe(true)
    }
    expect(modelEngines({ provider: 'index-translate-transformers' })).toEqual(['pytorch'])
  })
  it('migrates recommended capabilities with their full language lists', () => {
    expect(recognitionLanguages(record('sensevoice-small'))).toEqual(['auto', 'zh', 'en', 'yue', 'ja', 'ko', 'zh-Hant'])
    expect(configurationOf(record('qwen3-asr-1.7b-hf'))?.languages).toHaveLength(30)
    expect(configurationOf(record('qwen3-asr-0.6b-gguf-q2-k'))?.engine).toBe('llama')
    expect(configurationOf(record('qwen3-asr-0.6b-onnx-int8'))?.engine).toBe('sherpa')
    expect(configurationOf(record('qwen3-asr-1.7b-onnx-int8'))?.engine).toBe('sherpa')
    expect(configurationOf(record('fun-asr-nano-2512-pytorch'))?.engine).toBe('pytorch')
    expect(configurationOf(record('fun-asr-mlt-nano-2512-pytorch'))?.languages).toHaveLength(31)
    expect(translationLanguages(record('hy-mt2-1.8b-q4-k-m'), 'en')).toContain('zh-Hant')
    expect(translationLanguages(record('hy-mt2-7b-q4-k-m'), 'en')).toContain('yue')
  })
  it('exposes every added Hy-MT2 community GGUF through llama.cpp', () => {
    expect(HYMT2_COMMUNITY_LLAMA_MODEL_IDS).toHaveLength(28)
    for (const id of HYMT2_COMMUNITY_LLAMA_MODEL_IDS) {
      expect(configurationOf(record(id))?.engine).toBe('llama')
      expect(translationLanguages(record(id), 'en')).toContain('zh-Hant')
    }
  })
  it('exposes every Hy-MT3 weight through its matching loader and 102-language catalog', () => {
    expect(HYMT3_LANGUAGES).toHaveLength(102)
    for (const id of HYMT3_LLAMA_MODEL_IDS) {
      expect(configurationOf(record(id))?.engine).toBe('llama')
      expect(translationLanguages(record(id), 'en')).toContain('ckb')
    }
    for (const id of HYMT3_TRANSFORMERS_MODEL_IDS) {
      expect(configurationOf(record(id))?.engine).toBe('pytorch')
      expect(translationLanguages(record(id), 'en')).toContain('kk-cyrl')
    }
    expect(modelEngines({ provider: 'hymt3' })).toEqual(['llama'])
  })
  it('exposes every Qwen3.5 weight through llama.cpp', () => {
    expect(QWEN35_MODEL_IDS).toHaveLength(10)
    for (const id of QWEN35_MODEL_IDS) {
      expect(configurationOf(record(id))?.engine).toBe('llama')
      expect(translationLanguages(record(id), 'en')).toContain('zh-Hant')
    }
  })
  it('advertises Cantonese only for the ASR weights that support it', () => {
    expect(recognitionLanguages(record('fun-asr-nano-q4-k'))).toContain('yue')
    expect(recognitionLanguages(record('mimo-v2.5-asr-q4-k'))).toContain('yue')
    expect(recognitionLanguages(record('vibevoice-asr-q4-k'))).not.toContain('yue')
    expect(configurationOf(record('vibevoice-asr-q4-k'))?.languages).toHaveLength(48)
    expect(recognitionLanguages(record('fun-asr-nano-q4-k'))).toContain('zh-Hant')
  })
  it('retains custom downloads but refuses to enable them without a configuration', () => {
    const pending = record('hub:test/custom')
    expect(isModelReady(pending)).toBe(false)
    expect(recognitionLanguages(pending)).toEqual([])
    expect(translationLanguages(pending, 'en')).toEqual(['none'])
    expect(isModelReady(record(pending.resourceId, bilingual))).toBe(true)
  })
  it('retains the official Hy-MT2 Tibetan and Cantonese targets with readable names', () => {
    const targets = translationLanguages(record('hy-mt2-1.8b-q4-k-m'), 'en')
    expect(targets).toContain('bo')
    expect(targets).toContain('yue')
    expect(LANGUAGE_LABELS.bo).toMatchObject({ code: 'bo', zh: '藏语', zhTW: '藏語', zhHK: '藏語', en: 'Tibetan' })
    expect(LANGUAGE_LABELS.bo.ko).toBeTruthy()
    expect(LANGUAGE_LABELS.bo.ja).toBeTruthy()
    expect(LANGUAGE_LABELS.yue).toMatchObject({ code: 'yue', zh: '粤语', zhTW: '粵語', zhHK: '粵語', en: 'Cantonese' })
  })
  it('allows Chinese recognition while rejecting it as a source of the English/Japanese translator', () => {
    const translator = record('hub:test/bilingual', bilingual)
    expect(recognitionLanguages(record('sensevoice-small'))).toContain('zh')
    expect(supportsTranslation(translator, 'zh', 'en')).toBe(false)
    expect(translationLanguages(translator, 'zh')).toEqual(['none'])
    expect(supportsTranslation(translator, 'auto', 'en')).toBe(true)
    expect(supportsTranslation(translator, 'ja', 'en')).toBe(true)
  })
  it('checks directional pairs and code aliases without assuming reverse translation', () => {
    const translator = record('hub:test/directional', { ...bilingual, translationPairs: [{ source: 'en', target: 'ja' }] })
    expect(supportsTranslation(translator, 'en', 'ja')).toBe(true)
    expect(supportsTranslation(translator, 'ja', 'en')).toBe(false)
    expect(supportsTranslation(translator, 'auto', 'en')).toBe(false)
    expect(supportsTranslation(record('hy-mt2-1.8b-q4-k-m'), 'fil', 'zh-TW')).toBe(true)
  })
  it('rejects incomplete language declarations and pairs outside selected languages', () => {
    expect(modelConfigurationSchema.safeParse({ ...bilingual, sourceLanguages: [] }).success).toBe(false)
    expect(modelConfigurationSchema.safeParse({ ...bilingual, translationPairs: [] }).success).toBe(false)
    expect(modelConfigurationSchema.safeParse({ ...bilingual, translationPairs: [{ source: 'zh', target: 'en' }] }).success).toBe(false)
  })
  it('carries full capabilities through both protocol boundaries', () => {
    const translator = record('qwen35-0.8b-q4-k-m')
    const targetLanguages = [...new Set([...LANGUAGE_CODES, ...INDEX_TRANSLATE_LANGUAGES])]
    expect(targetLanguages.length).toBeGreaterThan(200)
    const config: ModelConfiguration = { ...bilingual, sourceLanguages: ['auto', ...targetLanguages], targetLanguages }
    const event = parseEventLine(JSON.stringify({ protocolVersion: 1, requestId: 'test', type: 'resourceChanged',
      resource: { ...translator, languages: config.targetLanguages, configuration: config } }))
    expect(event.type).toBe('resourceChanged')
    if (event.type === 'resourceChanged') {
      expect(event.resource.languages).toEqual(config.targetLanguages)
      expect(event.resource.configuration).toEqual(config)
    }
    expect(parseCommandLine(JSON.stringify({ protocolVersion: 1, requestId: 'save', type: 'configureModel',
      resourceId: 'hub:test/model', configuration: config }))).toMatchObject({ type: 'configureModel', configuration: config })
  })
})
