import { supportedRuntimeKinds, type ComputeSettings } from './compute'
import type { ResourceRecord } from './contracts'

export type InferenceEngine = 'pytorch' | 'llama' | 'crisp' | 'onnx'
export type TranslationRuntimeKind = 'torch' | 'llama' | 'crisp' | 'onnx'
/** Compatibility follows the installed format and implemented loader, not the family name. */
export function modelEngines(model: Pick<ResourceRecord, 'provider'>): InferenceEngine[] {
  if (['crisp-asr', 'crisp-tts', 'crisp-mt'].includes(model.provider)) return ['crisp']
  if (['haas-onnx', 'whisper-onnx', 'moss-asr-onnx', 'moss-tts-onnx', 'piper-onnx', 'kokoro-onnx', 'onnx-causal', 'onnx-seq2seq',
    'anglenet', 'font-classifier', 'rfdetr-seg', 'rtdetr', 'lama-manga-onnx',
    'lama-onnx', 'baberu', 'manga-ocr', 'paddleocr-vl', 'pp-ocrv5', 'pp-ocrv6'].includes(model.provider)) return ['onnx']
  if (['lama', 'qwen3-asr', 'sensevoice', 'transformers-asr', 'haas-pytorch', 'moss-asr-pytorch', 'vibevoice-transformers',
    'transformers-causal', 'transformers-seq2seq', 'madlad-transformers', 'transformers-tts',
    'index-translate-transformers', 'transformers', 'funasr', 'pp-ocrv6-pytorch',
    'hunyuan-ocr-pytorch', 'manga-ocr-pytorch', 'kokoro-pytorch'].includes(model.provider)) return ['pytorch']
  // Built-in Hy-MT families report their family id; a hub GGUF passes through `llama.cpp`.
  if (['hunyuan-ocr', 'hymt2', 'hymt3', 'llama.cpp', 'llama-asr', 'index-translate'].includes(model.provider)) return ['llama']
  return []
}
export function supportsModelRuntime(model: Pick<ResourceRecord, 'provider'>): boolean {
  const engines = modelEngines(model)
  return !engines.length || engines.some(engine => supportedRuntimeKinds.includes(engine === 'pytorch' ? 'engine' : engine))
}

export function translationEngine(compute: ComputeSettings, provider?: string, modelId?: string): InferenceEngine {
  void compute
  const loader = provider ? modelEngines({ provider })[0] : undefined
  if (loader) return loader
  return 'llama'
}
export function translationRuntimeKind(loader: InferenceEngine): TranslationRuntimeKind {
  if (loader === 'pytorch') return 'torch'
  if (loader === 'llama' || loader === 'crisp' || loader === 'onnx') return loader
  throw new Error(`Unsupported translation loader: ${loader}`)
}
export function supportsSelectedEngine(model: Pick<ResourceRecord, 'provider' | 'kind'>, compute: ComputeSettings, modelId?: string): boolean {
  void compute
  void modelId
  return modelEngines(model).length > 0
}
