import onnxWheels from './onnx-runtime-wheels.json'
import crispWheels from './crisp-runtime-wheels.json'
import platforms from './runtime-platforms.json'
import { z } from 'zod'

const host = typeof window !== 'undefined' ? window.nolaHost : undefined
export const runtimeTarget = host ? host.platform + '-' + host.arch
  : typeof process !== 'undefined' ? process.platform + '-' + process.arch : 'win32-x64'
const macVersion = host?.macOSMajor ?? (runtimeTarget.startsWith('darwin-') ? 13 : 0)
export const platformRuntimes = Object.hasOwn(platforms, runtimeTarget)
  ? platforms[runtimeTarget as keyof typeof platforms] : undefined

export function compatibleRuntimeWheel(filename: string): boolean {
  const required = /-macosx_(\d+)_/.exec(filename)
  return !required || macVersion >= Number(required[1])
}

const translationLimitsSchema = z.partialRecord(z.enum(['llama', 'pytorch', 'onnx', 'crisp']), z.object({
  contextSize: z.number().int().positive().optional(),
  maxOutputTokens: z.number().int().positive().optional(),
}))

export const computeSettingsSchema = z.object({
  recognitionEngine: z.enum(['pytorch', 'llama', 'crisp', 'onnx']).default('pytorch'),
  translationEngine: z.enum(['auto', 'pytorch', 'llama', 'crisp', 'onnx']).default('auto'),
  recognitionDevice: z.string().min(1).max(512).default('auto'),
  translationDevice: z.string().min(1).max(512).default('auto'),
  allowCpuFallback: z.boolean().default(true),
  precision: z.enum(['auto', 'fp32', 'fp16', 'bf16']).default('auto'),
  quantization: z.enum(['auto', 'none', 'nf4', '8bit']).default('auto'),
  reservedVramMb: z.number().int().min(256).max(65536).default(1024),
  cpuThreads: z.number().int().min(0).max(256).default(0),
  gpuLayers: z.number().int().min(-1).max(1000).default(-1),
  contextSize: z.number().int().positive().default(8192),
  translationLimits: translationLimitsSchema.optional(),
  flashAttention: z.enum(['auto', 'on', 'off']).default('auto'),
})

export type ComputeSettings = z.infer<typeof computeSettingsSchema>
export const DEFAULT_COMPUTE_SETTINGS: ComputeSettings = computeSettingsSchema.parse({})

export function translationLimits(compute: ComputeSettings, engine: Exclude<ComputeSettings['translationEngine'], 'auto'>) {
  const limits = compute.translationLimits?.[engine]
  const contextSize = limits?.contextSize ?? compute.contextSize
  return { contextSize, maxOutputTokens: limits?.maxOutputTokens }
}

// Patches must not fill omitted fields with defaults (including through Zod optional fields).
const computeFields = computeSettingsSchema.shape
export const computeSettingsPatchSchema = z.object({
  recognitionEngine: computeFields.recognitionEngine.removeDefault(),
  translationEngine: computeFields.translationEngine.removeDefault(),
  recognitionDevice: computeFields.recognitionDevice.removeDefault(),
  translationDevice: computeFields.translationDevice.removeDefault(),
  allowCpuFallback: computeFields.allowCpuFallback.removeDefault(),
  precision: computeFields.precision.removeDefault(),
  quantization: computeFields.quantization.removeDefault(),
  reservedVramMb: computeFields.reservedVramMb.removeDefault(),
  cpuThreads: computeFields.cpuThreads.removeDefault(),
  gpuLayers: computeFields.gpuLayers.removeDefault(),
  contextSize: computeFields.contextSize.removeDefault(),
  translationLimits: computeFields.translationLimits,
  flashAttention: computeFields.flashAttention.removeDefault(),
}).partial()

export const computeDeviceSchema = z.object({
  id: z.string().min(1).max(512), name: z.string().max(256),
  backend: z.string().max(32), torchDevice: z.string().max(64).nullable(),
  llamaDevice: z.string().max(64).nullable(),
  llamaDeviceNative: z.string().max(64).nullable().optional(),
  totalMemoryMb: z.number().nonnegative(), freeMemoryMb: z.number().nonnegative(),
  integrated: z.boolean(), stableId: z.boolean(),
  recognition: z.boolean(), translation: z.boolean(),
  reason: z.string().max(1024), score: z.number(),
})
export type ComputeDevice = z.infer<typeof computeDeviceSchema>
export const computeSnapshotSchema = z.object({
  devices: z.array(computeDeviceSchema).max(64), notes: z.array(z.string().max(1024)).max(32),
  torchVersion: z.string().max(64),
  // The engine serializes with `exclude_none=True`, so this is absent — not null — with no session.
  activePlan: z.record(z.string(), z.unknown()).nullable().default(null),
})
export type ComputeSnapshot = z.infer<typeof computeSnapshotSchema>

export const runtimePackageSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/), name: z.string().min(1).max(256),
  kind: z.enum(['engine', 'llama']), backend: z.enum(['cpu', 'cuda', 'xpu', 'rocm', 'vulkan', 'sycl', 'openvino', 'metal']),
  architecture: z.enum(['x64', 'arm64']).default('x64'),
  version: z.string().min(1).max(64), url: z.string().url().startsWith('https://'),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive(),
  companions: z.array(z.object({ url: z.string().url().startsWith('https://'),
    sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive() })).max(4).optional(),
})
export type RuntimePackage = z.infer<typeof runtimePackageSchema>
export type RuntimePackageState = RuntimePackage & { installed: boolean }
const runtimeWheelSchema = z.object({
  url: z.string().url().startsWith('https://'), filename: z.string().regex(/^[a-zA-Z0-9+_.-]+\.whl$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive(),
})
export const runtimeRecipeSchema = z.object({
  id: z.string().regex(/^(?!auto$|bundled$)[a-z0-9][a-z0-9-]{0,79}$/),
  name: z.string().min(1).max(256), backend: z.enum(['cuda', 'cpu', 'xpu', 'directml', 'rocm', 'mps']),
  pythonAbi: z.enum(['cp312-win_amd64', 'cp312-linux-x64', 'cp312-darwin-x64', 'cp312-darwin-arm64']),
  torchVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  indexUrl: z.union([z.string().url().startsWith('https://download.pytorch.org/whl/'), z.literal('https://pypi.org/simple/')]),
  xformersVersion: z.string().optional(), directmlVersion: z.string().optional(),
  wheel: runtimeWheelSchema, companions: z.array(runtimeWheelSchema).default([]),
  requirements: z.array(z.string().min(1).max(128)),
})
export type RuntimeRecipe = z.infer<typeof runtimeRecipeSchema>
export type RuntimeRecipeState = RuntimeRecipe & { installed: boolean; available: boolean; reason: string }
export type HardwareInventory = {
  adapters: { name: string; vendor: 'nvidia' | 'amd' | 'intel' | 'other'; driver: string; hardwareId: string }[]
  nvidiaDriver: string | null
  maxCudaVersion?: string | null
  onnxCuda12Available?: boolean
  onnxCuda13Available?: boolean
  notes: string[]
}
export type RuntimeRecommendation = { engineId: string | null; llamaId: string | null; reasons: string[] }
export const RUNTIME_KINDS = ['engine', 'llama', 'crisp', 'onnx'] as const
export type RuntimeKind = typeof RUNTIME_KINDS[number]
export function isRuntimeKind(value: unknown): value is RuntimeKind {
  return RUNTIME_KINDS.some(kind => kind === value)
}
export type LocalRuntime = {
  path: string
  status: 'ready' | 'missing' | 'failed' | 'incompatible'
  backend: string
  version: string
  gpuAvailable: boolean
  reason: string
  id?: string
  managed?: boolean
  bundled?: boolean
  xformersVersion?: string
  qwenTtsCompatible?: boolean
  qwenAsrCompatible?: boolean
  vibeVoiceCompatible?: boolean
  qwen35TextCompatible?: boolean
  bitsAndBytesCompatible?: boolean
  compressedTensorsCompatible?: boolean
  indexTranslateCompatible?: boolean
  ppOcrCompatible?: boolean
  hyMtDenseCompatible?: boolean
  hyV3Compatible?: boolean
  llamaSpeechCompatible?: boolean
  llamaKokoroCompatible?: boolean
  crispTranslationCompatible?: boolean
  crispTtsCompatible?: boolean
  cudaVersion?: string
  executionProviders?: string[]
}
export interface RuntimeDownload {
  id: string
  startedAt: number
  state: 'running' | 'completed' | 'failed' | 'cancelled'
  output: string
}

export type RuntimeSnapshot = {
  bundled?: { runtimes: string[]; components: string[]; audio: boolean }
  packages: RuntimePackageState[]
  recipes: RuntimeRecipeState[]
  hardware: HardwareInventory
  recommendation: RuntimeRecommendation
  local: { engine: LocalRuntime; llama: LocalRuntime; crisp?: LocalRuntime; onnx?: LocalRuntime }
  python?: { path: string; version: string; ready: boolean; reason: string }
  operation: { id: string; phase: 'download' | 'verify' | 'extract' | 'prepare' | 'check'; bytes: number; totalBytes: number; startedAt?: number; detail?: string } | null
  downloads?: RuntimeDownload[]
  lastError: string | null
  directory: string
}

const onnxBackendSchema = z.enum(['directml', 'cpu', 'cuda', 'cuda11', 'cuda12', 'openvino', 'qnn', 'webgpu', 'coreml'])
export type OnnxBackend = z.infer<typeof onnxBackendSchema>

export const ONNX_RUNTIME_BACKENDS: Record<OnnxBackend, string> = {
  directml: 'DirectML', cpu: 'CPU', cuda: 'CUDA / TensorRT', cuda11: 'CUDA 11 / TensorRT',
  cuda12: 'CUDA 12 / TensorRT', openvino: 'OpenVINO', qnn: 'QNN', webgpu: 'WebGPU', coreml: 'CoreML',
}

export const ONNX_RUNTIME_PROVIDERS: Record<string, string> = {
  CPUExecutionProvider: 'CPU',
  CoreMLExecutionProvider: 'CoreML',
  DmlExecutionProvider: 'DirectML',
  CUDAExecutionProvider: 'CUDA',
  TensorrtExecutionProvider: 'TensorRT',
  OpenVINOExecutionProvider: 'OpenVINO',
  QNNExecutionProvider: 'QNN',
  WebGpuExecutionProvider: 'WebGPU',
  WebGPUExecutionProvider: 'WebGPU',
}

export const ONNX_RUNTIME_VERSIONS = z.array(runtimeWheelSchema.extend({
  backend: onnxBackendSchema, version: z.string().regex(/^\d+\.\d+\.\d+$/), legacy: z.boolean().optional(),
})).parse(platformRuntimes?.onnx ?? onnxWheels).filter(item => compatibleRuntimeWheel(item.filename)).map(item => ({
  ...item, id: 'onnx-' + item.backend + '-' + item.version.replaceAll('.', '-'),
  name: 'ONNX Runtime ' + item.version + ' (' + ONNX_RUNTIME_BACKENDS[item.backend] + ')',
}))
export const DEFAULT_ONNX_RUNTIME_ID = platformRuntimes ? ONNX_RUNTIME_VERSIONS[0]?.id ?? '' : 'onnx-directml-1-24-4'

const LEGACY_CRISP_RUNTIME_FILES = [
  { url: 'https://files.pythonhosted.org/packages/5c/06/2ed13aeedd45410c0d1ec1fd4e16aa645b4d197ff20243dd0cc893fcb6e5/crispasr-0.8.43-py3-none-win_amd64.whl',
    name: 'crispasr-0.8.43-py3-none-win_amd64.whl', bytes: 14_522_754, sha256: '546184aa746ec9f46ca568ae98ec5e436edb518a9bb56b445d9cfdbec431db7f' },
  { url: 'https://github.com/CrispStrobe/CrispASR/releases/download/v0.8.43/crispasr-0.8.43%2Bvulkan-py3-none-win_amd64.whl',
    name: 'crispasr-0.8.43+vulkan-py3-none-win_amd64.whl', bytes: 28_714_544, sha256: '08854cc005537d925ea3191e63b3dc840191a58a961844dc61403f64e5904678' },
] as const

export const CRISP_RUNTIME_VERSIONS = platformRuntimes?.crisp ?? [
  ...crispWheels.flatMap(({ version, cpu, vulkan, cuda }) => [
    { id: 'crispasr-' + version.replaceAll('.', '-') + '-cuda', version, backend: 'cuda', name: 'CrispASR ' + version + ' (CUDA 12 + CPU)', files: [cpu, cuda] },
    { id: 'crispasr-' + version.replaceAll('.', '-') + '-vulkan', version, backend: 'vulkan', name: 'CrispASR ' + version + ' (Vulkan + CPU)', files: [cpu, vulkan] },
    { id: 'crispasr-' + version.replaceAll('.', '-') + '-cpu', version, backend: 'cpu', name: 'CrispASR ' + version + ' (CPU)', files: [cpu] },
  ]),
  { id: 'crispasr-0-8-43-vulkan', version: '0.8.43', backend: 'vulkan', name: 'CrispASR 0.8.43 (Vulkan + CPU)', files: LEGACY_CRISP_RUNTIME_FILES },
]

export const supportedRuntimeKinds = RUNTIME_KINDS.filter(kind => {
  switch (kind) {
    case 'engine': return !platformRuntimes || platformRuntimes.recipes.some(recipe =>
      [recipe.wheel, ...recipe.companions].every(item => compatibleRuntimeWheel(item.filename)))
    case 'llama': return !platformRuntimes || platformRuntimes.packages.some(pkg => pkg.kind === 'llama')
    case 'crisp': return CRISP_RUNTIME_VERSIONS.length > 0
    case 'onnx': return ONNX_RUNTIME_VERSIONS.length > 0
  }
})

export const BUNDLED_CRISP_RUNTIME = platformRuntimes ? CRISP_RUNTIME_VERSIONS[0]
  : CRISP_RUNTIME_VERSIONS.find(item => item.id === 'crispasr-0-8-55-vulkan')
