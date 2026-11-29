import { describe, expect, it } from 'vitest'
import { DEFAULT_COMPUTE_SETTINGS, type ComputeSnapshot, type LocalRuntime, type RuntimeSnapshot } from '../../../shared/compute'
import { estimatedVramMb, modelFit } from './model-fit'

const ready = (backend: string, gpuAvailable = backend !== 'cpu'): LocalRuntime => ({
  path: '', status: 'ready', backend, version: 'test', gpuAvailable, reason: '',
})
const runtimes: RuntimeSnapshot['local'] = {
  engine: ready('cuda'), llama: ready('cuda'), crisp: ready('vulkan'), sherpa: ready('cpu'), onnx: ready('directml'),
}
const compressedRuntimes = {
  ...runtimes,
  engine: {
    ...runtimes.engine, compressedTensorsCompatible: true, indexTranslateCompatible: true,
    hyMtDenseCompatible: true, hyV3Compatible: true,
  },
}
const qwenAsrRuntimes = {
  ...runtimes,
  engine: { ...runtimes.engine, qwenAsrCompatible: true, bitsAndBytesCompatible: true },
}
const ppOcrRuntimes = {
  ...runtimes,
  engine: { ...runtimes.engine, ppOcrCompatible: true },
}

const snapshot: ComputeSnapshot = {
  devices: [{
    id: 'cuda:0', name: 'Test GPU', backend: 'cuda', torchDevice: 'cuda:0', llamaDevice: 'CUDA0',
    totalMemoryMb: 8192, freeMemoryMb: 7100, integrated: false, stableId: true,
    recognition: true, translation: true, reason: '', score: 1,
  }],
  notes: [], torchVersion: '', activePlan: null,
}

const dualGpuSnapshot: ComputeSnapshot = {
  ...snapshot,
  devices: [
    { ...snapshot.devices[0], id: 'cuda:small', name: 'Small GPU', torchDevice: 'cuda:0', llamaDevice: 'CUDA0', totalMemoryMb: 4096, freeMemoryMb: 3500 },
    { ...snapshot.devices[0], id: 'cuda:large', name: 'Large GPU', torchDevice: 'cuda:1', llamaDevice: 'CUDA1', totalMemoryMb: 16384, freeMemoryMb: 15000 },
  ],
}

const cpuSnapshot: ComputeSnapshot = {
  ...snapshot,
  devices: [{
    id: 'cpu', name: 'CPU', backend: 'cpu', torchDevice: 'cpu', llamaDevice: null,
    totalMemoryMb: 32768, freeMemoryMb: 24000, integrated: false, stableId: true,
    recognition: true, translation: true, reason: '', score: 0,
  }],
}

const qwen35_27b = {
  resourceId: 'qwen35-27b-q4-k-m',
  kind: 'translationModel' as const,
  provider: 'llama.cpp',
  downloadBytes: 16_740_812_704,
  installedBytes: 0,
}

describe('model fit estimate', () => {
  it('recommends a quantized Qwen model when the detected GPU has headroom', () => {
    expect(modelFit({ provider: 'qwen3-asr', downloadBytes: 4_087_646_324, installedBytes: 0 },
      'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, qwenAsrRuntimes)).toBe('recommended')
  })

  it('marks a model as not recommended when the selected loader cannot fit it', () => {
    expect(modelFit({ provider: 'hymt2', downloadBytes: 16 * 1024 * 1024 * 1024, installedBytes: 0 }, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot)).toBe('notRecommended')
  })

  it('accounts for FP8 expansion in the PyTorch loader', () => {
    expect(modelFit({
      resourceId: 'hy-mt3-7b-fp8', provider: 'transformers-causal',
      downloadBytes: 4 * 1024 * 1024 * 1024, installedBytes: 0,
    }, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, compressedRuntimes)).toBe('notRecommended')
  })

  it('accounts for FP4 expansion in every PyTorch translation adapter', () => {
    expect(modelFit({
      resourceId: 'index-translate-2b-fp4', kind: 'translationModel', provider: 'index-translate-transformers',
      downloadBytes: 2 * 1024 * 1024 * 1024, installedBytes: 0,
    }, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, compressedRuntimes)).toBe('notRecommended')
  })

  it('mirrors the backend fallback from an undersized preferred GPU to automatic assignment', () => {
    const compute = { ...DEFAULT_COMPUTE_SETTINGS, translationDevice: 'cuda:small' }
    const model = { kind: 'translationModel' as const, provider: 'hymt3', downloadBytes: 4 * 1024 * 1024 * 1024, installedBytes: 0 }
    expect(modelFit(model, 'llama', compute, dualGpuSnapshot)).toBe('recommended')
    expect(modelFit(model, 'llama', { ...compute, translationDevice: 'auto' }, dualGpuSnapshot)).toBe('recommended')
  })

  it('does not combine multiple GPUs when rating Qwen3.5 27B', () => {
    const two12GiB = {
      ...snapshot,
      devices: [
        { ...snapshot.devices[0], id: 'cuda:0', freeMemoryMb: 12 * 1024, totalMemoryMb: 12 * 1024 },
        { ...snapshot.devices[0], id: 'cuda:1', torchDevice: 'cuda:1', llamaDevice: 'CUDA1', freeMemoryMb: 12 * 1024, totalMemoryMb: 12 * 1024 },
      ],
    }
    expect(modelFit(qwen35_27b, 'llama', { ...DEFAULT_COMPUTE_SETTINGS, allowCpuFallback: false }, two12GiB)).toBe('notRecommended')
  })

  it('uses system RAM when Qwen3.5 27B is configured for CPU inference', () => {
    expect(modelFit(qwen35_27b, 'llama', { ...DEFAULT_COMPUTE_SETTINGS, gpuLayers: 0 }, cpuSnapshot)).toBe('recommended')
  })

  it('uses system memory for a Vulkan CrispASR runtime that executes the model on CPU', () => {
    expect(modelFit({ kind: 'recognitionModel', provider: 'crisp-asr', downloadBytes: 512 * 1024 * 1024, installedBytes: 0 },
      'crisp', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot, runtimes)).toBe('recommended')
  })

  it('rates a CUDA Crisp runtime against each usable GPU instead of falling back on multi-GPU systems', () => {
    const local = { ...runtimes, crisp: ready('cuda') }
    const tightCpuWithTwoGpus = {
      ...dualGpuSnapshot,
      devices: [
        { ...cpuSnapshot.devices[0], freeMemoryMb: 2048 },
        ...dualGpuSnapshot.devices,
      ],
    }
    expect(modelFit({ kind: 'recognitionModel', provider: 'crisp-asr', downloadBytes: 6 * 1024 ** 3, installedBytes: 0 },
      'crisp', DEFAULT_COMPUTE_SETTINGS, tightCpuWithTwoGpus, local)).toBe('recommended')
  })

  it('does not turn zero free VRAM into the card total', () => {
    const empty = { ...snapshot, devices: [{ ...snapshot.devices[0], freeMemoryMb: 0 }] }
    const compute = { ...DEFAULT_COMPUTE_SETTINGS, allowCpuFallback: false }
    expect(modelFit({ provider: 'hymt2', downloadBytes: 512 * 1024 * 1024, installedBytes: 0 },
      'llama', compute, empty)).toBe('notRecommended')
  })

  it('uses available system memory for an explicitly selected CPU', () => {
    const compute = { ...DEFAULT_COMPUTE_SETTINGS, recognitionDevice: 'cpu' }
    expect(modelFit({ provider: 'transformers-tts', downloadBytes: 8 * 1024 * 1024 * 1024, installedBytes: 0 },
      'pytorch', compute, cpuSnapshot, runtimes)).toBe('recommended')
    expect(modelFit({ provider: 'transformers-tts', downloadBytes: 24 * 1024 * 1024 * 1024, installedBytes: 0 },
      'pytorch', compute, cpuSnapshot, runtimes)).toBe('notRecommended')
  })

  it('only recommends PyTorch Qwen3-TTS with the exact compatible runtime dependencies', () => {
    const model = {
      resourceId: 'tts-qwen3-tts-pytorch-0.6b-base-bf16', kind: 'ttsModel' as const,
      provider: 'transformers-causal', downloadBytes: 2_516_100_892, installedBytes: 0,
    }
    const compatible = { ...runtimes, engine: { ...runtimes.engine, qwenTtsCompatible: true } }
    const incompatible = { ...runtimes, engine: { ...runtimes.engine, qwenTtsCompatible: false } }
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, compatible)).toBe('recommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, incompatible)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, runtimes)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot)).toBe('tryable')
  })

  it('requires a llama.cpp build with the speech endpoint for every llama TTS model', () => {
    const model = {
      resourceId: 'tts-qwen3-tts-llama-1.7b-base-q4-k-m', kind: 'ttsModel' as const,
      provider: 'llama.cpp', downloadBytes: 1_266_143_168, installedBytes: 0,
    }
    const compatible = { ...runtimes, llama: { ...runtimes.llama, llamaSpeechCompatible: true } }
    const incompatible = { ...runtimes, llama: { ...runtimes.llama, llamaSpeechCompatible: false } }
    expect(modelFit(model, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot, compatible)).toBe('recommended')
    expect(modelFit(model, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot, incompatible)).toBe('notRecommended')
    expect(modelFit(model, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot, runtimes)).toBe('notRecommended')
    expect(modelFit(model, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot)).toBe('tryable')
    expect(modelFit({ ...model, kind: 'translationModel' }, 'llama', DEFAULT_COMPUTE_SETTINGS,
      snapshot, runtimes)).toBe('recommended')
  })

  it('requires llama.cpp Kokoro architecture support for the Kokoro TTS model', () => {
    const model = {
      resourceId: 'tts-kokoro-llama-f32', kind: 'ttsModel' as const,
      provider: 'llama.cpp', downloadBytes: 347_000_000, installedBytes: 0,
    }
    const speechOnly = { ...runtimes, llama: { ...runtimes.llama, llamaSpeechCompatible: true } }
    const compatible = { ...speechOnly, llama: { ...speechOnly.llama, llamaKokoroCompatible: true } }
    const incompatible = { ...speechOnly, llama: { ...speechOnly.llama, llamaKokoroCompatible: false } }
    expect(modelFit(model, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot, compatible)).toBe('recommended')
    expect(modelFit(model, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot, incompatible)).toBe('notRecommended')
    expect(modelFit(model, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot, speechOnly)).toBe('notRecommended')
    expect(modelFit(model, 'llama', DEFAULT_COMPUTE_SETTINGS, snapshot)).toBe('tryable')
  })

  it('requires the Qwen3-ASR architecture and bitsandbytes only on its CUDA quantized path', () => {
    const model = {
      resourceId: 'qwen3-asr-0.6b-hf', kind: 'recognitionModel' as const,
      provider: 'qwen3-asr', downloadBytes: 1_576_381_331, installedBytes: 0,
    }
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, qwenAsrRuntimes)).toBe('recommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot,
      { ...qwenAsrRuntimes, engine: { ...qwenAsrRuntimes.engine, qwenAsrCompatible: false } })).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot,
      { ...qwenAsrRuntimes, engine: { ...qwenAsrRuntimes.engine, bitsAndBytesCompatible: false } })).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot)).toBe('tryable')
  })

  it('uses full system RAM and no bitsandbytes for Qwen3-ASR on CPU', () => {
    const model = {
      resourceId: 'qwen3-asr-0.6b-hf', kind: 'recognitionModel' as const,
      provider: 'qwen3-asr', downloadBytes: 1_576_381_331, installedBytes: 0,
    }
    const tightCpu = {
      ...cpuSnapshot,
      devices: [{ ...cpuSnapshot.devices[0], freeMemoryMb: 3000 }],
    }
    const noBnb = { ...qwenAsrRuntimes, engine: { ...qwenAsrRuntimes.engine, bitsAndBytesCompatible: false } }
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, tightCpu, noBnb)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', { ...DEFAULT_COMPUTE_SETTINGS, quantization: 'nf4' },
      cpuSnapshot, qwenAsrRuntimes)).toBe('notRecommended')
  })

  it.each([
    ['hy-mt2-7b-fp8', true],
    ['hy-mt3-7b-fp8', true],
    ['hy-mt2-30b-a3b-fp8', false],
    ['hy-mt3-30b-a3b-fp8', false],
    ['index-translate-9b-fp8', true],
    ['index-translate-9b-fp4', true],
  ] as const)('uses the exact quantized loader components for %s', (resourceId, needsCompressed) => {
    const indexTranslate = resourceId.startsWith('index-translate-')
    const model = {
      resourceId, kind: 'translationModel' as const,
      provider: indexTranslate ? 'index-translate-transformers' : 'transformers-causal',
      downloadBytes: 512 * 1024 * 1024, installedBytes: 0,
    }
    const compatible = { ...runtimes, engine: {
      ...runtimes.engine, compressedTensorsCompatible: true, indexTranslateCompatible: true,
      hyMtDenseCompatible: true, hyV3Compatible: true,
    } }
    const missingCompressed = { ...runtimes, engine: {
      ...runtimes.engine, compressedTensorsCompatible: false, indexTranslateCompatible: true,
      hyMtDenseCompatible: true, hyV3Compatible: true,
    } }
    const missingIndexLoader = { ...runtimes, engine: {
      ...runtimes.engine, compressedTensorsCompatible: true, indexTranslateCompatible: false,
    } }
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, compatible)).toBe('recommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, missingCompressed))
      .toBe(needsCompressed ? 'notRecommended' : 'recommended')
    if (indexTranslate) {
      expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, missingIndexLoader)).toBe('notRecommended')
    }
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, runtimes)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot)).toBe('tryable')
  })

  it.each([
    ['hy-mt2-1.8b-bf16', 'hyMtDenseCompatible'],
    ['hy-mt3-7b-bf16', 'hyMtDenseCompatible'],
    ['hy-mt2-30b-a3b-bf16', 'hyV3Compatible'],
    ['hy-mt3-30b-a3b-bf16', 'hyV3Compatible'],
  ] as const)('requires the native Transformers architecture for %s', (resourceId, field) => {
    const model = {
      resourceId, kind: 'translationModel' as const, provider: 'transformers-causal',
      downloadBytes: 512 * 1024 * 1024, installedBytes: 0,
    }
    const compatible = { ...runtimes, engine: {
      ...runtimes.engine, hyMtDenseCompatible: true, hyV3Compatible: true,
    } }
    const incompatible = { ...compatible, engine: { ...compatible.engine, [field]: false } }
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, compatible)).toBe('recommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, incompatible)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, runtimes)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot)).toBe('tryable')
  })

  it('requires the multimodal Transformers loader for every PyTorch Index-Translate precision', () => {
    const model = {
      resourceId: 'index-translate-2b-bf16', kind: 'translationModel' as const,
      provider: 'index-translate-transformers', downloadBytes: 512 * 1024 * 1024, installedBytes: 0,
    }
    const compatible = { ...runtimes, engine: { ...runtimes.engine, indexTranslateCompatible: true } }
    const incompatible = { ...runtimes, engine: { ...runtimes.engine, indexTranslateCompatible: false } }
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, compatible)).toBe('recommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, incompatible)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot, runtimes)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, snapshot)).toBe('tryable')
  })

  it('marks a loader with a confirmed missing runtime as not recommended', () => {
    const missing = { ...runtimes, llama: { ...runtimes.llama, status: 'missing' as const } }
    expect(modelFit({ provider: 'hymt2', downloadBytes: 512 * 1024 * 1024, installedBytes: 0 },
      'llama', DEFAULT_COMPUTE_SETTINGS, snapshot, missing)).toBe('notRecommended')
  })

  it('rates ONNX visual models from runtime availability and system memory', () => {
    const model = { kind: 'ocrModel' as const, provider: 'pp-ocrv6', downloadBytes: 32 * 1024 * 1024, installedBytes: 0 }
    expect(modelFit(model, 'onnx', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot, runtimes)).toBe('recommended')
    expect(modelFit(model, 'onnx', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot,
      { ...runtimes, onnx: { ...runtimes.onnx!, status: 'missing' } })).toBe('notRecommended')
  })

  it('rates a GPU-backed ONNX runtime against the compatible device memory', () => {
    const model = { kind: 'ocrModel' as const, provider: 'pp-ocrv6', downloadBytes: 4 * 1024 ** 3, installedBytes: 0 }
    const tightCpuWithGpu = {
      ...snapshot,
      devices: [{ ...cpuSnapshot.devices[0], freeMemoryMb: 2048 }, snapshot.devices[0]],
    }
    const cudaOnnx = { ...runtimes, onnx: ready('cuda') }
    expect(modelFit(model, 'onnx', DEFAULT_COMPUTE_SETTINGS, tightCpuWithGpu, cudaOnnx)).toBe('recommended')
  })

  it.each([
    ['pp-ocrv6-medium-pytorch', 'pp-ocrv6-pytorch', 'ocrModel'],
    ['lama-manga', 'lama', 'inpaintModel'],
  ] as const)('uses system RAM for the CPU-only PyTorch visual model %s', (resourceId, provider, kind) => {
    const model = {
      resourceId, kind, provider,
      downloadBytes: 256 * 1024 * 1024, installedBytes: 0,
    }
    const local = provider === 'pp-ocrv6-pytorch' ? ppOcrRuntimes : runtimes
    expect(modelFit(model, 'pytorch', { ...DEFAULT_COMPUTE_SETTINGS, allowCpuFallback: false },
      cpuSnapshot, local)).toBe('recommended')
  })

  it.each([
    ['pp-ocrv6-medium-pytorch', 'pp-ocrv6-pytorch', 'ocrModel'],
    ['lama-manga', 'lama', 'inpaintModel'],
  ] as const)('does not use free GPU memory for the CPU-only PyTorch visual model %s', (resourceId, provider, kind) => {
    const model = {
      resourceId, kind, provider,
      downloadBytes: 256 * 1024 * 1024, installedBytes: 0,
    }
    const gpuWithTightRam = {
      ...snapshot,
      devices: [snapshot.devices[0], { ...cpuSnapshot.devices[0], freeMemoryMb: 1500 }],
    }
    const local = provider === 'pp-ocrv6-pytorch' ? ppOcrRuntimes : runtimes
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, gpuWithTightRam, local)).toBe('notRecommended')
  })

  it('requires the Transformers text-recognition loader for PP-OCRv6 PyTorch', () => {
    const model = {
      resourceId: 'pp-ocrv6-medium-pytorch', kind: 'ocrModel' as const,
      provider: 'pp-ocrv6-pytorch', downloadBytes: 256 * 1024 * 1024, installedBytes: 0,
    }
    const incompatible = { ...runtimes, engine: { ...runtimes.engine, ppOcrCompatible: false } }
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot, ppOcrRuntimes)).toBe('recommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot, incompatible)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot, runtimes)).toBe('notRecommended')
    expect(modelFit(model, 'pytorch', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot)).toBe('tryable')
  })

  it('rates Piper ONNX from its bundled runtime and system memory', () => {
    const model = { kind: 'ttsModel' as const, provider: 'piper-onnx', downloadBytes: 64 * 1024 * 1024, installedBytes: 0 }
    expect(modelFit(model, 'onnx', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot, runtimes)).toBe('recommended')
    expect(modelFit(model, 'onnx', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot,
      { ...runtimes, onnx: { ...runtimes.onnx!, status: 'missing' } })).toBe('notRecommended')
  })

  it('rates sherpa-onnx only from its own runtime and available system memory', () => {
    const model = { kind: 'recognitionModel' as const, provider: 'sherpa-onnx', downloadBytes: 987_015_347, installedBytes: 0 }
    expect(modelFit(model, 'sherpa', { ...DEFAULT_COMPUTE_SETTINGS, recognitionDevice: 'cuda:0', allowCpuFallback: false },
      snapshot, runtimes)).toBe('notRecommended')
    expect(modelFit(model, 'sherpa', { ...DEFAULT_COMPUTE_SETTINGS, recognitionDevice: 'cuda:0', allowCpuFallback: false },
      cpuSnapshot, runtimes)).toBe('recommended')
    expect(modelFit(model, 'sherpa', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot,
      { ...runtimes, sherpa: { ...runtimes.sherpa!, status: 'missing' } })).toBe('notRecommended')
    expect(modelFit({ ...model, downloadBytes: 23 * 1024 ** 3 }, 'sherpa', DEFAULT_COMPUTE_SETTINGS,
      cpuSnapshot, runtimes)).toBe('notRecommended')
    const larger = { ...model, resourceId: 'qwen3-asr-1.7b-onnx-int8', downloadBytes: 2_404_222_421 }
    expect(modelFit(larger, 'sherpa', DEFAULT_COMPUTE_SETTINGS, cpuSnapshot, runtimes)).toBe('recommended')
    expect(modelFit(larger, 'sherpa', DEFAULT_COMPUTE_SETTINGS, {
      ...cpuSnapshot, devices: [{ ...cpuSnapshot.devices[0], freeMemoryMb: 3500 }],
    }, runtimes)).toBe('notRecommended')
  })

  it('does not apply PyTorch FP32 expansion to fixed-quantization Crisp weights', () => {
    const compute = { ...DEFAULT_COMPUTE_SETTINGS, precision: 'fp32' as const }
    expect(estimatedVramMb({ provider: 'crisp-mt', downloadBytes: 300 * 1024 * 1024, installedBytes: 0 },
      'crisp', compute)).toBe(1324)
  })

  it('stays neutral when no GPU inventory is available', () => {
    expect(modelFit({ provider: 'qwen3-asr', downloadBytes: 4_087_646_324, installedBytes: 0 }, 'pytorch', DEFAULT_COMPUTE_SETTINGS, null)).toBe('tryable')
  })
})
