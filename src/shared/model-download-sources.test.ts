import { describe, expect, it } from 'vitest'

import { downloadSourceFor } from './model-download-sources'

describe('downloadSourceFor', () => {
  it('defaults to HF-Mirror when the model is mirrored', () => {
    expect(downloadSourceFor('index-translate-2b-q4-k-m')).toBe('hf-mirror')
  })

  it('keeps an explicitly selected available source', () => {
    expect(downloadSourceFor('index-translate-2b-q4-k-m', 'huggingface')).toBe('huggingface')
  })

  it('falls back to ModelScope for a ModelScope-only model', () => {
    expect(downloadSourceFor('pp-ocrv5-mobile-arabic-onnx')).toBe('modelscope')
  })
})
