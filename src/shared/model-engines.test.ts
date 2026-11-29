import { describe, expect, it } from 'vitest'
import { computeSettingsSchema, DEFAULT_COMPUTE_SETTINGS } from './compute'
import { modelEngines, supportsSelectedEngine, translationEngine, translationRuntimeKind } from './model-engines'

describe('model selected loader', () => {
  it('ignores a saved manual engine from older settings', () => {
    const oldSettings = { ...DEFAULT_COMPUTE_SETTINGS, recognitionEngine: 'pytorch' as const, translationEngine: 'llama' as const }
    expect(supportsSelectedEngine({ kind: 'recognitionModel', provider: 'crisp-asr' }, oldSettings)).toBe(true)
    expect(translationEngine(oldSettings, 'transformers-causal')).toBe('pytorch')
    expect(translationEngine(oldSettings)).toBe('llama')
    expect(translationEngine(oldSettings, 'crisp-mt')).toBe('crisp')
    expect(translationRuntimeKind(translationEngine(oldSettings, 'crisp-mt'))).toBe('crisp')
    expect(translationRuntimeKind(translationEngine(oldSettings, 'onnx-causal'))).toBe('onnx')
    expect(computeSettingsSchema.parse({ translationEngine: 'crisp' }).translationEngine).toBe('crisp')
    expect(modelEngines({ provider: 'crisp-mt' })).toEqual(['crisp'])
  })
  it('uses the loader recorded by a successful local model trial', () => {
    for (const provider of ['transformers-asr', 'transformers-causal', 'transformers-seq2seq', 'madlad-transformers', 'transformers-tts', 'funasr']) {
      expect(modelEngines({ provider })).toEqual(['pytorch'])
    }
    expect(modelEngines({ provider: 'crisp-asr' })).toEqual(['crisp'])
    expect(modelEngines({ provider: 'crisp-tts' })).toEqual(['crisp'])
    expect(modelEngines({ provider: 'sherpa-onnx' })).toEqual(['sherpa'])
    expect(modelEngines({ provider: 'piper-onnx' })).toEqual(['onnx'])
    expect(modelEngines({ provider: 'kokoro-onnx' })).toEqual(['onnx'])
    expect(modelEngines({ provider: 'onnx-causal' })).toEqual(['onnx'])
    expect(modelEngines({ provider: 'onnx-genai' })).toEqual(['onnx'])
    expect(modelEngines({ provider: 'onnx-seq2seq' })).toEqual(['onnx'])
    expect(modelEngines({ provider: 'kokoro-pytorch' })).toEqual(['pytorch'])
    expect(modelEngines({ provider: 'pp-ocrv6-pytorch' })).toEqual(['pytorch'])
    expect(modelEngines({ provider: 'hymt3' })).toEqual(['llama'])
  })
})
