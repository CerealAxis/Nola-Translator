import { translationLimits, type ComputeSettings, type ComputeSnapshot, type RuntimeSnapshot } from '../../../shared/compute'
import type { ResourceRecord } from '../../../shared/contracts'
import type { InferenceEngine } from '../../../shared/model-engines'
import { isEngineAvailable } from './engine-availability'

export type ModelFit = 'recommended' | 'tryable' | 'notRecommended' | 'backendUnavailable'
export type ModelFitEngine = InferenceEngine | 'opencv'

const MB = 1024 * 1024
const EXTRA_HEADROOM_MB = 1024
const MAX_TRYABLE_SHORTFALL_MB = 2048
const MIN_TRYABLE_MEMORY_RATIO = 0.8

type FitRecord = Pick<ResourceRecord, 'provider' | 'downloadBytes' | 'installedBytes'>
  & Partial<Pick<ResourceRecord, 'resourceId' | 'kind'>>

type Capacity = { state: 'known'; mb: number } | { state: 'unknown' } | { state: 'unavailable' }

export function estimatedVramMb(record: FitRecord,
  engine: ModelFitEngine, compute: ComputeSettings): number | null {
  const bytes = record.downloadBytes ?? record.installedBytes
  if (!Number.isFinite(bytes) || bytes <= 0) return null
  const weightMb = bytes / MB
  let factor = engine === 'onnx' ? 1.25 : 1
  if (record.provider === 'qwen3-asr' && engine === 'pytorch' && (compute.quantization === 'auto' || compute.quantization === 'nf4')) factor = 0.5
  else if (record.provider === 'qwen3-asr' && engine === 'pytorch' && compute.quantization === '8bit') factor = 0.75
  else if (compute.precision === 'fp32' && engine === 'pytorch') factor = 2
  if (engine === 'pytorch') {
    const id = record.resourceId?.toLowerCase() ?? ''
    if (id.includes('-fp4')) factor = Math.max(factor, 4)
    else if (id.includes('-fp8')) factor = Math.max(factor, 2)
  }
  const overhead = engine === 'llama' ? 512 + (record.kind === 'translationModel' ? translationLimits(compute, 'llama').contextSize : compute.contextSize) / 4
    : engine === 'onnx' || engine === 'opencv' ? 256 : 1024
  // Count v6 recognizer weights above the baseline so the three variants have distinct estimates.
  const workingSet = engine === 'onnx' && record.provider === 'pp-ocrv6' && record.kind === 'ocrModel'
    ? 256 + weightMb * factor
    : Math.max(256, weightMb * factor)
  return Math.ceil(workingSet + overhead)
}

function supportsGpu(device: ComputeSnapshot['devices'][number], engine: ModelFitEngine,
  translation: boolean, runtimeBackend?: string): boolean {
  if (device.backend === 'cpu') return false
  if (translation ? !device.translation : !device.recognition) return false
  if (engine === 'llama') return device.llamaDevice !== null
  if (engine === 'pytorch') return device.torchDevice !== null
  if (engine === 'crisp') {
    const backend = runtimeBackend === 'cuda11' || runtimeBackend === 'cuda12' ? 'cuda' : runtimeBackend
    return Boolean(backend) && (device.backend === backend || backend === 'hip' && device.backend === 'rocm')
  }
  return false
}

function deviceCapacity(device: ComputeSnapshot['devices'][number] | undefined): Capacity {
  if (!device) return { state: 'unavailable' }
  if (device.totalMemoryMb <= 0 || device.integrated) return { state: 'unknown' }
  return { state: 'known', mb: Math.max(0, device.freeMemoryMb) }
}

function cpuCapacity(snapshot: ComputeSnapshot): Capacity {
  return deviceCapacity(snapshot.devices.find(device => device.id === 'cpu'))
}

function minimumTryableMemoryMb(estimate: number): number {
  return Math.max(estimate * MIN_TRYABLE_MEMORY_RATIO, estimate - MAX_TRYABLE_SHORTFALL_MB)
}

function memoryFit(capacity: Capacity, estimate: number, required: number): ModelFit {
  if (capacity.state === 'unknown') return 'tryable'
  if (capacity.state === 'unavailable' || capacity.mb < minimumTryableMemoryMb(estimate)) return 'notRecommended'
  return capacity.mb < required + EXTRA_HEADROOM_MB ? 'tryable' : 'recommended'
}

function automaticCapacity(gpus: readonly ComputeSnapshot['devices'][number][], snapshot: ComputeSnapshot,
  estimate: number, required: number, allowCpuFallback: boolean): Capacity {
  const capacities = gpus.map(deviceCapacity)
  const known = capacities.filter((capacity): capacity is Extract<Capacity, { state: 'known' }> =>
    capacity.state === 'known')
  const best = known.length ? known.reduce((highest, item) => item.mb > highest.mb ? item : highest) : undefined
  if (best && best.mb >= required) return best
  if (capacities.some(capacity => capacity.state === 'unknown')) return { state: 'unknown' }
  if (best && best.mb >= minimumTryableMemoryMb(estimate)) return best
  return allowCpuFallback ? cpuCapacity(snapshot) : best ?? { state: 'unavailable' }
}

function acceleratorCapacity(record: FitRecord, snapshot: ComputeSnapshot, engine: InferenceEngine,
  compute: ComputeSettings, estimate: number, runtimeBackend?: string): Capacity {
  if (engine === 'llama' && compute.gpuLayers === 0) return cpuCapacity(snapshot)
  const required = estimate + compute.reservedVramMb
  const translation = record.kind === 'translationModel'
  const preferred = translation ? compute.translationDevice : compute.recognitionDevice
  const gpus = snapshot.devices.filter(device => supportsGpu(device, engine, translation, runtimeBackend))
  if (preferred === 'cpu') return cpuCapacity(snapshot)
  if (preferred !== 'auto') {
    const selected = snapshot.devices.find(device => device.id === preferred)
    if (selected?.id === 'cpu') return cpuCapacity(snapshot)
    if (selected && supportsGpu(selected, engine, translation, runtimeBackend)) {
      const capacity = deviceCapacity(selected)
      if (capacity.state !== 'known' || capacity.mb >= required) return capacity
    }
  }
  return automaticCapacity(gpus, snapshot, estimate, required, compute.allowCpuFallback)
}

function isQwen3TtsPyTorch(record: FitRecord, engine: ModelFitEngine): boolean {
  return engine === 'pytorch' && record.resourceId?.startsWith('tts-qwen3-tts-pytorch-') === true
}

function isQwen3AsrPyTorch(record: FitRecord, engine: ModelFitEngine): boolean {
  return engine === 'pytorch' && record.provider === 'qwen3-asr'
}

function isVibeVoicePyTorch(record: FitRecord, engine: ModelFitEngine): boolean {
  return engine === 'pytorch' && record.provider === 'vibevoice-transformers'
}

function qwen3AsrUsesCuda(record: FitRecord, engine: ModelFitEngine, compute: ComputeSettings,
  snapshot: ComputeSnapshot): boolean {
  if (!isQwen3AsrPyTorch(record, engine) || compute.quantization === 'none'
    || compute.recognitionDevice === 'cpu') return false
  const cuda = (device: ComputeSnapshot['devices'][number]) =>
    device.backend === 'cuda' && device.recognition && device.torchDevice?.startsWith('cuda') === true
  if (compute.recognitionDevice !== 'auto') {
    const selected = snapshot.devices.find(device => device.id === compute.recognitionDevice)
    return selected ? cuda(selected) : snapshot.devices.some(cuda)
  }
  return snapshot.devices.some(cuda)
}

function requiresCompressedTensors(record: FitRecord, engine: ModelFitEngine): boolean {
  if (engine !== 'pytorch') return false
  const id = record.resourceId?.toLowerCase() ?? ''
  return ((id.startsWith('hy-mt2-') || id.startsWith('hy-mt3-'))
      && !id.includes('-30b-a3b-') && id.endsWith('-fp8'))
    || ((id.startsWith('index-translate-') || id.startsWith('index-nailong-'))
      && (id.endsWith('-fp8') || id.endsWith('-fp4')))
}

function isIndexTranslatePyTorch(record: FitRecord, engine: ModelFitEngine): boolean {
  return engine === 'pytorch' && record.provider === 'index-translate-transformers'
}

function isIndexNailongPyTorch(record: FitRecord, engine: ModelFitEngine): boolean {
  return engine === 'pytorch' && record.resourceId?.startsWith('index-nailong-') === true
}

function isPpOcrPyTorch(record: FitRecord, engine: ModelFitEngine): boolean {
  return engine === 'pytorch' && record.provider === 'pp-ocrv6-pytorch'
}

function isLlamaTts(record: FitRecord, engine: ModelFitEngine): boolean {
  return engine === 'llama' && record.kind === 'ttsModel'
}

function isLlamaAsr(record: FitRecord, engine: ModelFitEngine): boolean {
  return engine === 'llama' && record.kind === 'recognitionModel'
}

function isLlamaKokoro(record: FitRecord, engine: ModelFitEngine): boolean {
  return isLlamaTts(record, engine) && record.resourceId === 'tts-kokoro-llama-f32'
}

function hyPyTorchArchitecture(record: FitRecord, engine: ModelFitEngine): 'dense' | 'v3' | null {
  const id = record.resourceId?.toLowerCase() ?? ''
  if (engine !== 'pytorch' || record.provider !== 'transformers-causal'
    || (!id.startsWith('hy-mt2-') && !id.startsWith('hy-mt3-'))) return null
  return id.includes('-30b-a3b-') ? 'v3' : 'dense'
}

export function runtimeReady(record: FitRecord, engine: ModelFitEngine,
  local: RuntimeSnapshot['local'] | null | undefined): boolean | null {
  if (!local || engine === 'opencv') return null
  if (engine === 'crisp' && record.resourceId?.startsWith('haas-ja-') && /^0\.8\.([0-9]|[1-4][0-9])(?:$|[^0-9])/.test(local.crisp?.version ?? '')) return false
  if (engine === 'pytorch' && local.engine.managed
    && (record.resourceId?.startsWith('translategemma-') || record.provider === 'hunyuan-ocr-pytorch' || record.provider === 'moss-asr-pytorch')) {
    // Managed PyTorch < 2.5 ships Transformers 4.46, which lacks the Qwen3 and Gemma 3 backbones.
    return local.engine.status === 'ready' && !/^2\.[0-4]\./.test(local.engine.version)
  }
  if (isQwen3TtsPyTorch(record, engine)) {
    return local.engine.status === 'ready' && local.engine.qwenTtsCompatible === true
  }
  if (isQwen3AsrPyTorch(record, engine)) {
    return local.engine.status === 'ready' && local.engine.qwenAsrCompatible === true
  }
  if (isVibeVoicePyTorch(record, engine)) {
    return local.engine.status === 'ready' && local.engine.vibeVoiceCompatible === true
  }
  if (isIndexTranslatePyTorch(record, engine)) {
    return local.engine.status === 'ready' && local.engine.indexTranslateCompatible === true
      && (!requiresCompressedTensors(record, engine) || local.engine.compressedTensorsCompatible === true)
  }
  if (isIndexNailongPyTorch(record, engine)) {
    return local.engine.status === 'ready' && local.engine.qwen35TextCompatible === true
      && (!requiresCompressedTensors(record, engine) || local.engine.compressedTensorsCompatible === true)
  }
  if (isPpOcrPyTorch(record, engine)) {
    return local.engine.status === 'ready' && local.engine.ppOcrCompatible === true
  }
  if (isLlamaTts(record, engine)) {
    if (local.llama.status !== 'ready') return false
    const compatible = isLlamaKokoro(record, engine)
      ? local.llama.llamaKokoroCompatible
      : local.llama.llamaSpeechCompatible
    return compatible ?? null
  }
  if (isLlamaAsr(record, engine)) {
    if (local.llama.status !== 'ready') return false
    return local.llama.llamaSpeechCompatible ?? null
  }
  const hyArchitecture = hyPyTorchArchitecture(record, engine)
  if (hyArchitecture) {
    const compatible = hyArchitecture === 'v3'
      ? local.engine.hyV3Compatible === true
      : local.engine.hyMtDenseCompatible === true
    return local.engine.status === 'ready' && compatible
      && (!requiresCompressedTensors(record, engine) || local.engine.compressedTensorsCompatible === true)
  }
  if (requiresCompressedTensors(record, engine)) {
    return local.engine.status === 'ready' && local.engine.compressedTensorsCompatible === true
  }
  if (engine === 'onnx') {
    return local.onnx?.status === 'ready'
  }
  if (engine === 'crisp') {
    if (local.crisp?.status !== 'ready') return false
    if (record.provider === 'crisp-mt') return local.crisp.crispTranslationCompatible ?? null
    if (record.kind === 'ttsModel') return local.crisp.crispTtsCompatible ?? null
    return true
  }
  return isEngineAvailable(engine, local)
}

function availableCapacity(record: FitRecord, snapshot: ComputeSnapshot, engine: ModelFitEngine,
  compute: ComputeSettings, local: RuntimeSnapshot['local'] | null | undefined, estimate: number): Capacity {
  if (engine === 'opencv') return cpuCapacity(snapshot)
  if (engine === 'pytorch' && (record.provider === 'pp-ocrv6-pytorch'
    || record.provider === 'manga-ocr-pytorch' || record.provider === 'lama')) {
    return cpuCapacity(snapshot)
  }
  if (engine === 'crisp') {
    const runtime = local?.crisp
    const usesAccelerator = runtime?.status === 'ready' && runtime.gpuAvailable && runtime.backend !== 'cpu'
    return usesAccelerator
      ? acceleratorCapacity(record, snapshot, engine, compute, estimate, runtime.backend)
      : cpuCapacity(snapshot)
  }
  return acceleratorCapacity(record, snapshot, engine, compute, estimate)
}

function onnxModelFit(record: FitRecord, compute: ComputeSettings, snapshot: ComputeSnapshot | null | undefined,
  providers: readonly string[] | undefined): ModelFit {
  if (!providers) return 'tryable'
  const cpuOnly = record.provider === 'haas-onnx' || record.provider === 'whisper-onnx' || record.provider === 'moss-asr-onnx' || record.provider === 'moss-tts-onnx'
    || (record.kind === 'translationModel' && compute.translationDevice === 'cpu')
    || (record.kind === 'ttsModel' && compute.recognitionDevice === 'cpu')
  // Match execution_provider_candidates in the engine. TensorRT and CUDA use the same memory.
  const backends = ([
    ['cuda', 'CUDAExecutionProvider'],
    ['coreml', 'CoreMLExecutionProvider'],
    ['webgpu', 'WebGpuExecutionProvider', 'WebGPUExecutionProvider'],
    ['directml', 'DmlExecutionProvider'],
    ['openvino', 'OpenVINOExecutionProvider'],
    ['qnn', 'QNNExecutionProvider'],
  ] as const).filter(([, ...aliases]) => !cpuOnly && aliases.some(provider => providers.includes(provider)))
    .map(([backend]) => backend)
  const cpuFallback = cpuOnly || !backends.length || (record.kind !== 'translationModel' && record.kind !== 'ttsModel')
    || compute.allowCpuFallback
  const usesCpu = cpuFallback && providers.includes('CPUExecutionProvider')
  if (!backends.length && !usesCpu) return 'backendUnavailable'
  const estimate = estimatedVramMb(record, 'onnx', compute)
  if (!snapshot || estimate === null) return 'tryable'
  const candidates = backends.map(backend => {
    const devices = snapshot.devices.filter(device => device.backend === backend)
    // The execution provider does not expose its chosen adapter through compute inventory.
    return { capacity: devices.length === 1 ? deviceCapacity(devices[0]) : { state: 'unknown' } as const,
      required: estimate + compute.reservedVramMb }
  })
  if (usesCpu) {
    candidates.push({ capacity: cpuCapacity(snapshot), required: estimate })
  }
  for (const [index, { capacity, required }] of candidates.entries()) {
    const fit = memoryFit(capacity, estimate, required)
    if (fit !== 'notRecommended') return index === 0 ? fit : 'tryable'
  }
  return 'notRecommended'
}

/** Unknown inventory stays neutral; confirmed missing runtimes and insufficient memory do not. */
export function modelFit(record: FitRecord,
  engine: ModelFitEngine, compute: ComputeSettings, snapshot?: ComputeSnapshot | null,
  local?: RuntimeSnapshot['local'] | null): ModelFit {
  const ready = runtimeReady(record, engine, local)
  if (ready === false) return 'backendUnavailable'
  if (engine === 'onnx') return onnxModelFit(record, compute, snapshot, local?.onnx?.executionProviders)
  if (!snapshot || (ready === null && !local)) return 'tryable'
  const qwenAsrCuda = qwen3AsrUsesCuda(record, engine, compute, snapshot)
  if (isQwen3AsrPyTorch(record, engine) && compute.quantization !== 'auto'
    && compute.quantization !== 'none' && !qwenAsrCuda) return 'notRecommended'
  if (qwenAsrCuda && local?.engine.bitsAndBytesCompatible !== true) return 'notRecommended'
  const estimate = estimatedVramMb(record, engine,
    isQwen3AsrPyTorch(record, engine) && !qwenAsrCuda ? { ...compute, quantization: 'none' } : compute)
  if (estimate === null) return 'tryable'
  const required = estimate + compute.reservedVramMb
  const available = availableCapacity(record, snapshot, engine, compute, local, estimate)
  const fit = memoryFit(available, estimate, required)
  return fit === 'recommended' && ready === null && engine !== 'opencv' ? 'tryable' : fit
}
