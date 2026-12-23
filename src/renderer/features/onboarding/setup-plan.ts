import { RECOMMENDED_CONFIGURATIONS, supportsTranslation } from '../../../shared/model-capabilities'
import type { ResourceRecord } from '../../../shared/contracts'
import { CRISP_RUNTIME_VERSIONS, ONNX_RUNTIME_VERSIONS, runtimeTarget, supportedRuntimeKinds, type ComputeSettings, type ComputeSnapshot, type RuntimeSnapshot } from '../../../shared/compute'
import { TRANSLATION_PRESETS } from '../../../shared/provider-presets'
import { INDEX_TRANSLATE_LANGUAGES } from '../../../shared/index-translate'
import { ALIYUN_ASR_MODELS, MINIMAX_RECOGNITION_MODELS } from '../../../shared/settings'
import { astrBotSpeechBinding, astrBotSpeechPreset } from '../../../shared/astrbot-speech-presets'
import { normalizeLanguage } from '../../../shared/languages'
import { modelEngines, supportsModelRuntime } from '../../../shared/model-engines'
import type { AvailableGatewayModel } from '../../../shared/model-gateway'
import { sourcePresets } from '../../../shared/model-workspace'
import { estimatedVramMb } from '../models/model-fit'
import { cloudModelLanguages } from '../models/preview/cloud-model-languages'
import { featureNeeds, MODEL_SLOTS, type ModelSelections, type ModelSlot, type OnboardingPreferences, type Tier, type SetupMode } from './onboarding.store'

const SENSEVOICE = 'sensevoice-small-crisp-q4-k'
const QWEN = 'qwen3-asr-0.6b-gguf-q4-k-m'
const QWEN_LARGE = 'qwen3-asr-1.7b-gguf-q4-k-m'
const HY_MT3_SMALL = 'hy-mt3-1.8b-q2-k'
const MOSS_TTS = 'tts-moss-tts-nano-100m-onnx'
export const QWEN_TTS = 'tts-qwen3-tts-crisp-0.6b-customvoice-q8-0'
export const EDGE_TTS = 'edge-tts'
export const HY_MT3 = 'hy-mt3-1.8b-q4-k-m'

export const speechProviders = [
  { id: 'preset:aliyun', service: 'aliyun', name: 'Alibaba Cloud', model: ALIYUN_ASR_MODELS[0] },
  { id: 'preset:minimax', service: 'minimax', name: 'MiniMax', model: MINIMAX_RECOGNITION_MODELS[0] },
  { id: 'preset:deepseek:asr', service: 'deepseek', name: 'DeepSeek ASR', model: 'deepseek-asr' },
] as const

export const synthesisProviders = [
  { id: 'preset:openai-tts-api', service: 'openai-tts-api', name: 'OpenAI TTS' },
  { id: 'preset:minimax-tts', service: 'minimax-tts', name: 'MiniMax TTS' },
  { id: 'preset:gemini-tts', service: 'gemini-tts', name: 'Gemini TTS' },
  { id: 'preset:mimo', service: 'mimo', name: 'MiMo TTS' },
  { id: 'preset:deepseek-tts', service: 'deepseek-tts', name: 'DeepSeek TTS' },
] as const

const chatProviders = [
  { service: 'openai', name: 'OpenAI' },
  { service: 'deepseek', name: 'DeepSeek' },
  { service: 'moonshot', name: 'Kimi' },
  { service: 'gemini', name: 'Gemini' },
] as const

export function setupProvider(id: string) {
  if (!id.startsWith('preset:')) return
  const service = id.slice(7).split(':')[0]
  if (service === 'deepseek-ocr') return { service, ...sourcePresets[service] } as const
  const asr = speechProviders.find(item => item.id === id)
  if (asr) return { ...asr, capability: 'ASR' as const }
  const tts = synthesisProviders.find(item => item.id === id)
  if (tts) return { ...tts, model: astrBotSpeechPreset(tts.service)!.model, capability: 'TTS' as const }
  const chat = chatProviders.find(item => item.service === service)
  if (chat) return { ...chat, model: TRANSLATION_PRESETS.find(item => item.id === service)?.model ?? '', capability: 'LLM' as const }
}

export interface ServiceDraft {
  key?: string
  workspace?: string
  model?: string
  endpoint?: string
  protocol?: string
}

export type ServiceDrafts = Record<string, ServiceDraft>

export function validSetupEndpoint(value: string) {
  const endpoint = value.trim()
  if (!URL.canParse(endpoint)) return false
  const url = new URL(endpoint)
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
}

const OCR_TINY_DETECTOR = 'pp-ocrv6-tiny-det-onnx'
const OCR_SMALL_DETECTOR = 'pp-ocrv6-small-det-onnx'
const OCR_V6_TINY = 'pp-ocrv6-tiny-onnx'
const OCR_V6_SMALL = 'pp-ocrv6-small-onnx'
const OCR_V6_MEDIUM = 'pp-ocrv6-medium-onnx'
const PPOCR_V6 = {
  [OCR_V6_SMALL]: 'PP-OCRv6 Small',
  [OCR_V6_TINY]: 'PP-OCRv6 Tiny',
  [OCR_V6_MEDIUM]: 'PP-OCRv6 Medium',
}
const OCR_V6_PREFERENCE = {
  lite: [OCR_V6_TINY, OCR_V6_SMALL, OCR_V6_MEDIUM],
  full: [OCR_V6_MEDIUM, OCR_V6_SMALL, OCR_V6_TINY],
  balanced: [OCR_V6_SMALL, OCR_V6_TINY, OCR_V6_MEDIUM],
}
const OCR_V5_PACKS = ['ch', 'en', 'korean', 'arabic', 'th', 'el', 'eslav', 'cyrillic', 'devanagari', 'ta', 'te', 'latin']
const PPOCR_V5 = {
  'pp-ocrv5-mobile-onnx': 'PP-OCRv5 Mobile (CJK)',
  ...Object.fromEntries(OCR_V5_PACKS.map(pack => [`pp-ocrv5-mobile-${pack}-onnx`, `PP-OCRv5 Mobile (${pack})`])),
}
const BABERU = 'baberu-ocr-onnx'
const MANGA_OCR = 'manga-ocr-onnx'
const RT_DETR = 'comic-rtdetr-onnx'
const KOHARU_LAYOUT = 'comic-rfdetr-seg-onnx'
const QWEN_LLM_SMALL = 'qwen35-0.8b-q4-k-m'
const QWEN_LLM = 'qwen35-2b-q4-k-m'

export const localModelHints = {
  [SENSEVOICE]: 'senseVoice',
  [QWEN]: 'qwenAsrLite',
  [QWEN_LARGE]: 'qwenAsr',
  [HY_MT3_SMALL]: 'hunyuanLite',
  [HY_MT3]: 'hunyuan',
  [MOSS_TTS]: 'mossTts',
  [QWEN_TTS]: 'qwenTts',
  [QWEN_LLM_SMALL]: 'qwenChatLite',
  [QWEN_LLM]: 'qwenChat',
  [OCR_V6_TINY]: 'ocrTiny',
  [OCR_V6_SMALL]: 'ocrSmall',
  [OCR_V6_MEDIUM]: 'ocrMedium',
  'pp-ocrv5-mobile-onnx': 'ocrCjk',
  'pp-ocrv5-mobile-ch-onnx': 'ocrChinese',
  'pp-ocrv5-mobile-en-onnx': 'ocrEnglish',
  'pp-ocrv5-mobile-korean-onnx': 'ocrKorean',
  'pp-ocrv5-mobile-arabic-onnx': 'ocrArabic',
  'pp-ocrv5-mobile-th-onnx': 'ocrThai',
  'pp-ocrv5-mobile-el-onnx': 'ocrGreek',
  'pp-ocrv5-mobile-eslav-onnx': 'ocrEastSlavic',
  'pp-ocrv5-mobile-cyrillic-onnx': 'ocrCyrillic',
  'pp-ocrv5-mobile-devanagari-onnx': 'ocrDevanagari',
  'pp-ocrv5-mobile-ta-onnx': 'ocrTamil',
  'pp-ocrv5-mobile-te-onnx': 'ocrTelugu',
  'pp-ocrv5-mobile-latin-onnx': 'ocrLatin',
} as const

const YUZU_FONT = 'comic-yuzu-font-onnx'
const STORIA_FONT = 'comic-font-classifier-onnx'
export interface SetupPlan extends SetupConfiguration {
  options: Record<ModelSlot, Record<string, string>>
  screenOcr?: { local?: string; choices: string[]; compatible: string[] }
  comicOcr?: string
  unsupportedAsr: string[]
  unsupportedOcr: string[]
  unavailableSlots: ModelSlot[]
}

export const MODEL_OPTIONS: Record<ModelSlot, Record<string, string>> = {
  asr: { [SENSEVOICE]: 'SenseVoiceSmall Q4_K · CrispASR', [QWEN]: 'Qwen3-ASR 0.6B Q4_K_M · llama.cpp', [QWEN_LARGE]: 'Qwen3-ASR 1.7B Q4_K_M · llama.cpp' },
  mt: { 'index-translate': 'Index Translate', google: 'Google Translate', microsoft: 'Microsoft Translator',
    [HY_MT3_SMALL]: 'Hy-MT3 1.8B (Q2_K) · llama.cpp', [HY_MT3]: 'Hy-MT3 1.8B (Q4_K_M) · llama.cpp' },
  tts: { [MOSS_TTS]: 'MOSS-TTS Nano 100M · ONNX', [QWEN_TTS]: 'Qwen3-TTS 0.6B CustomVoice Q8_0', [EDGE_TTS]: 'Microsoft Edge TTS' },
  s2s: {},
  llm: { [QWEN_LLM_SMALL]: 'Qwen3.5 0.8B Q4_K_M', [QWEN_LLM]: 'Qwen3.5 2B Q4_K_M' },
  ocr: { ...PPOCR_V6, ...PPOCR_V5, [BABERU]: 'Baberu OCR INT4', [MANGA_OCR]: 'Manga OCR' },
  textDetection: {
    [OCR_TINY_DETECTOR]: 'PP-OCRv6 Tiny Text Detector',
    [OCR_SMALL_DETECTOR]: 'PP-OCRv6 Small Text Detector',
  },
  comicDetection: { [RT_DETR]: 'RT-DETR v2', [KOHARU_LAYOUT]: 'Koharu Layout' },
  fontRecognition: { [YUZU_FONT]: 'YuzuMarker Font', [STORIA_FONT]: 'Storia Font' },
}

export interface SetupConfiguration {
  models: Record<ModelSlot, string[]>
  defaults: ModelDefaults
  targetLanguages: string[]
  onlineNames: Record<string, string>
  speechOutputLanguages: string[]
}

export type ModelDefaults = Partial<Record<ModelSlot, string>>

export function localModelTitle(name: string) {
  return name.split(/ · | Q\d| CustomVoice/)[0]
}

export function localPlanDifferences(lite: SetupPlan, full: SetupPlan) {
  return MODEL_SLOTS.filter(slot => {
    const small = lite.defaults[slot]
    const large = full.defaults[slot]
    return small && large && small !== large
  })
}

const CLOUD_MODELS = new Set(['index-translate', 'google', 'microsoft', 'edge-tts'])
export function isOnline(id: string) {
  return CLOUD_MODELS.has(id) || id.includes(':')
}

export const QWEN_TTS_VOICES: Readonly<Record<string, readonly string[]>> = {
  zh: ['vivian', 'serena', 'uncle_fu', 'dylan', 'eric'],
  en: ['ryan', 'aiden'], ja: ['ono_anna'], ko: ['sohee'],
}

export function speechLanguage(code: string) {
  const language = normalizeLanguage(code)
  return language === 'zh-Hant' ? 'zh' : language
}

export function setupModelItems(configuration: SetupConfiguration) {
  const models = new Map<string, string>()
  for (const slot of MODEL_SLOTS) {
    for (const id of configuration.models[slot]) {
      if (!isOnline(id)) models.set(id, MODEL_OPTIONS[slot][id])
    }
  }
  return [...models].map(([id, name]) => ({ id, name }))
}

export function resolveSetupConfiguration(plan: SetupPlan, selections: ModelSelections): SetupConfiguration {
  const models = { ...plan.models }
  for (const slot of MODEL_SLOTS) {
    models[slot] = [...new Set(selections[slot] ?? models[slot])].filter(id =>
      Object.hasOwn(plan.options[slot], id))
  }
  if (plan.screenOcr && selections.ocr) {
    const selected = models.ocr.find(id => isOnline(id) || plan.screenOcr?.compatible.includes(id))
    if (selected) {
      const comic = plan.comicOcr && plan.comicOcr === plan.screenOcr.local && !isOnline(selected)
        ? selected : plan.comicOcr
      models.ocr = [...new Set([selected, ...(comic ? [comic] : [])])]
      if (selections.textDetection === undefined) {
        const detector = plan.defaults.textDetection ?? Object.keys(plan.options.textDetection)[0]
        models.textDetection = setupOcrDetectors(selected, comic, models.comicDetection.length > 0, detector)
      }
    } else {
      models.ocr = plan.models.ocr
    }
  }
  const defaults: ModelDefaults = {}
  for (const slot of MODEL_SLOTS) {
    const recommended = slot === 'ocr' ? models.ocr[0] : plan.defaults[slot]
    const active = recommended && models[slot].includes(recommended) ? recommended
      : models[slot][0]
    if (active) defaults[slot] = active
  }
  return { models, defaults, targetLanguages: plan.targetLanguages, onlineNames: plan.onlineNames, speechOutputLanguages: plan.speechOutputLanguages }
}

function ocrLanguage(code: string): string {
  const language = normalizeLanguage(code)
  return language === 'kk-cyrl' || language === 'mn-cyrl' ? language.slice(0, 2) : language
}

function setupOcrDetectors(screen: string | undefined, comic: string | undefined, hasComicDetector: boolean, detector?: string) {
  const screenNeedsDetector = screen !== undefined && Object.hasOwn(PPOCR_V6, screen)
  const comicNeedsDetector = !hasComicDetector && comic !== undefined && !Object.hasOwn(PPOCR_V5, comic)
  return detector && (screenNeedsDetector || comicNeedsDetector) ? [detector] : []
}

interface SetupDevice {
  compute: ComputeSettings
  snapshot?: ComputeSnapshot
  runtimes: RuntimeSnapshot
  choices: ReturnType<typeof setupRuntimes>
}

function supportedCuda(hardware: RuntimeSnapshot['hardware']) {
  const version = /^(\d+)\.(\d+)$/.exec(hardware.maxCudaVersion ?? '')
  if (version) return Number(version[1]) * 100 + Number(version[2])

  // Older hosts only supply a driver version. Use the catalog's known CUDA 12 baselines.
  const [major, minor, patch = 0] = (hardware.nvidiaDriver ?? '').split('.').map(Number)
  if (runtimeTarget === 'linux-x64') {
    return major > 570 || major === 570 && (minor > 124 || minor === 124 && patch >= 6) ? 1208 : 0
  }
  return major > 551 || major === 551 && minor >= 78 ? 1204 : 0
}

export function setupRuntimes({ hardware, packages, local, bundled }: RuntimeSnapshot, compute?: ComputeSnapshot) {
  const cuda = supportedCuda(hardware)
  const gpu = !!hardware.adapters.length || !!hardware.nvidiaDriver || !!cuda
    || compute?.devices.some(device => device.id !== 'cpu' && device.backend && device.backend !== 'cpu')
    || Object.values(local).some(runtime => runtime?.status === 'ready' && runtime.gpuAvailable)
  const llama = packages.filter(item => item.kind === 'llama')
  const onnx = ONNX_RUNTIME_VERSIONS.filter(item => !item.legacy)
  const included = (item: { id: string }) => bundled?.runtimes.includes(item.id)
  let cudaPackage: typeof llama[number] | undefined
  let bestVersion = 0
  for (const item of llama) {
    if (item.backend !== 'cuda' || !item.companions?.length) continue
    const match = /-cuda-(\d+)-(\d+)$/.exec(item.id)
    if (!match) continue
    const version = Number(match[1]) * 100 + Number(match[2])
    if (version <= cuda && version > bestVersion) {
      bestVersion = version
      cudaPackage = item
    }
  }
  return {
    llama: llama.find(included) ?? llama.find(item => item.backend === 'metal')
      ?? cudaPackage
      ?? llama.find(item => gpu && item.backend === 'vulkan')
      ?? llama.find(item => item.backend === 'cpu'),
    crisp: CRISP_RUNTIME_VERSIONS.find(included) ?? CRISP_RUNTIME_VERSIONS.find(item => item.backend === 'metal')
      ?? CRISP_RUNTIME_VERSIONS.find(item => cuda >= 1200 && item.backend === 'cuda')
      ?? CRISP_RUNTIME_VERSIONS.find(item => gpu && item.backend === 'vulkan')
      ?? CRISP_RUNTIME_VERSIONS.find(item => item.backend === 'cpu'),
    onnx: onnx.find(included) ?? onnx.find(item => item.backend === 'coreml')
      ?? onnx.find(item => cuda >= 1300 && hardware.onnxCuda13Available && item.backend === 'cuda')
      ?? onnx.find(item => cuda >= 1208 && hardware.onnxCuda12Available && item.backend === 'cuda12')
      ?? onnx.find(item => gpu && item.backend === 'directml')
      ?? onnx.find(item => runtimeTarget === 'linux-x64' && hardware.adapters.some(adapter => adapter.vendor === 'intel') && item.backend === 'openvino')
      ?? onnx.find(item => item.backend === 'cpu'),
  }
}

function fitsModels(records: ReadonlyMap<string, ResourceRecord>, device: SetupDevice, ids: readonly string[]) {
  const { compute, snapshot, choices } = device
  const cpu = snapshot?.devices.find(item => item.id === 'cpu')
  // Setup selects files for later use. A busy desktop or missing telemetry is not a hardware limit.
  let ram = cpu && cpu.totalMemoryMb > 0 ? cpu.totalMemoryMb : Infinity
  const vram = new Map<string, number>()
  for (const id of new Set(ids)) {
    if (isOnline(id)) continue
    const resource = records.get(id)
    const engine = resource && modelEngines(resource)[0]
    if (!resource || !engine || engine === 'pytorch') return false
    const memory = estimatedVramMb(resource, engine, compute)
    if (memory === null) return false
    const translation = resource.kind === 'translationModel'
    const preferred = translation ? compute.translationDevice : compute.recognitionDevice
    const gpuBackend = choices[engine]?.backend
    const usesGpu = resource.provider !== 'moss-tts-onnx' && preferred !== 'cpu' && (engine !== 'llama' || compute.gpuLayers !== 0) && gpuBackend && gpuBackend !== 'cpu'
    const gpu = usesGpu && ram >= 256 && snapshot?.devices.find(item =>
      item.id !== 'cpu' && (preferred === 'auto' || item.id === preferred)
      && item.backend === gpuBackend.replace(/^cuda\d+$/, 'cuda') && (engine !== 'llama' || item.llamaDevice !== null)
      && (item.integrated ? ram >= memory : (vram.get(item.id) ?? item.totalMemoryMb - compute.reservedVramMb) >= memory))
    if (gpu && gpu.integrated) {
      ram -= memory
      continue
    }
    if (gpu) {
      vram.set(gpu.id, (vram.get(gpu.id) ?? gpu.totalMemoryMb - compute.reservedVramMb) - memory)
      ram -= 256
      continue
    }
    if (usesGpu && !compute.allowCpuFallback || ram < memory) return false
    ram -= memory
  }
  return true
}

export function recommendSetup(
  preferences: OnboardingPreferences, mainlandChina: boolean, resources: readonly ResourceRecord[], device: SetupDevice,
  mode: SetupMode, tier: Tier | 'balanced', services: AvailableGatewayModel[],
): SetupPlan {
  const { selectedFeatures, selectedLanguages, targetLanguages } = preferences
  const v6Models = resources.filter(resource => Object.hasOwn(PPOCR_V6, resource.resourceId))
  const records = new Map(resources.filter(resource => {
    if (!supportsModelRuntime(resource)) return false
    const engine = modelEngines(resource)[0]
    if (!engine || engine === 'pytorch') return false
    const runtime = device.runtimes.local[engine]
    if (engine === 'llama' && runtime?.status !== 'ready' && !device.runtimes.packages.some(item => item.kind === 'llama')) return false
    if (resource.kind === 'recognitionModel') {
      if (!supportedRuntimeKinds.includes('onnx')) return false
      if (engine === 'llama' && runtime?.llamaSpeechCompatible === false) return false
    }
    return resource.resourceId !== QWEN_TTS || runtime?.crispTtsCompatible !== false
  }).map(resource => [resource.resourceId, resource]))
  const models: SetupConfiguration['models'] = { asr: [], mt: [], tts: [], s2s: [], llm: [], ocr: [], textDetection: [], comicDetection: [], fontRecognition: [] }
  const defaults: ModelDefaults = {}
  const add = (slot: ModelSlot, ids: string[]) => {
    models[slot] = [...new Set(ids)]
    if (ids[0]) defaults[slot] = ids[0]
  }
  const pickLocal = (candidates: readonly string[], alongside: string[] = []) => {
    const supported = candidates.filter(id => {
      const record = records.get(id)
      return record && fitsModels(records, device, [...alongside, id])
    })
    return tier === 'balanced' ? supported.find(id => records.get(id)?.installed) ?? supported[0] : supported[0]
  }
  const needs = featureNeeds(preferences)
  const meeting = selectedFeatures.includes('bidirectional')
  const bidirectional = needs.conversation
  const needsComic = selectedFeatures.includes('manga')
  const needsScreenOcr = needs.screenOcr
  const sources = selectedLanguages.length ? selectedLanguages : ['auto']
  const spoken = [
    ...(meeting || (needs.speech && selectedFeatures.includes('video')) ? targetLanguages : []),
    ...(bidirectional ? selectedLanguages : []),
  ]
  const speechOutputLanguages = [...new Set(spoken.map(speechLanguage))]
  const speechInputs = [...new Set((bidirectional ? [...selectedLanguages, ...targetLanguages] : selectedLanguages).map(speechLanguage))]
  const qwenLanguages = RECOMMENDED_CONFIGURATIONS[QWEN].languages
  const senseVoiceLanguages = RECOMMENDED_CONFIGURATIONS[SENSEVOICE].languages
  const senseCovers = speechInputs.every(code => senseVoiceLanguages.includes(code))
  const qwenCovers = speechInputs.every(code => qwenLanguages.includes(code))
  const pairs = sources.flatMap(source => targetLanguages.flatMap(target =>
    source === target ? [] : bidirectional && source !== 'auto' ? [[source, target], [target, source]] : [[source, target]]))
  const covers = (languages: readonly string[] | undefined, code: string) =>
    !languages?.length || languages.includes(code) || languages.includes(speechLanguage(code))
  const onlineNames: Record<string, string> = {}
  const options = {} as SetupPlan['options']
  const indexCovers = pairs.every(([source, target]) => (source === 'auto' || INDEX_TRANSLATE_LANGUAGES.includes(source)) && INDEX_TRANSLATE_LANGUAGES.includes(target))
  for (const slot of MODEL_SLOTS) {
    options[slot] = {}
    for (const [id, name] of Object.entries(MODEL_OPTIONS[slot])) {
      if (isOnline(id)) {
        if (mode === 'local' || (id === 'index-translate' && !indexCovers)) continue
        onlineNames[id] = name
      } else {
        if (!pickLocal([id])) continue
      }
      if (slot === 'asr' && !(id === SENSEVOICE ? senseCovers : qwenCovers)) continue
      if (id === QWEN_TTS && !speechOutputLanguages.every(code => Object.hasOwn(QWEN_TTS_VOICES, code))) continue
      if (id === MOSS_TTS && !speechOutputLanguages.every(code => records.get(id)?.languages?.includes(code))) continue
      if (slot === 'mt' && !isOnline(id) && !pairs.every(([source, target]) => supportsTranslation(records.get(id), source, target))) continue
      options[slot][id] = name
    }
    if (mode === 'local') continue
    for (const service of services) {
      if (service.kind !== slot || CLOUD_MODELS.has(service.binding.replace(/^cloud:/, ''))) continue
      if (slot === 'asr' && !speechInputs.every(code => covers(service.sourceLanguages, code))) continue
      if (slot === 'tts' && !speechOutputLanguages.every(code => covers(service.targetLanguages, code))) continue
      if (slot === 'mt' && !pairs.every(([a, b]) => covers(service.sourceLanguages, a) && covers(service.targetLanguages, b))) continue
      options[slot][service.binding] = onlineNames[service.binding] = service.name
    }
  }
  if (mode !== 'local') {
    if (needsScreenOcr && !Object.keys(options.ocr).some(isOnline)) {
      options.ocr['preset:deepseek-ocr'] = onlineNames['preset:deepseek-ocr'] = sourcePresets['deepseek-ocr'].name
    }
    for (const { id, service, name, model } of speechProviders) {
      const { languages } = cloudModelLanguages({ service, capability: 'ASR' }, model)
      if (options.asr[`cloud:${service}`] || !speechInputs.every(code => covers(languages, code))) continue
      options.asr[id] = onlineNames[id] = `${name} · ${model}`
    }
    if (needs.speech) for (const { id, service, name } of synthesisProviders) {
      const preset = astrBotSpeechPreset(service)!
      const { languages } = cloudModelLanguages({ service, capability: 'TTS' }, preset.model)
      if (options.tts[astrBotSpeechBinding(service)] || !speechOutputLanguages.every(code => covers(languages, code))) continue
      options.tts[id] = onlineNames[id] = `${name} · ${preset.model}`
    }
    for (const { service, name } of chatProviders) {
      const id = `preset:${service}`
      options.llm[id] = onlineNames[id] = name
      if (service === 'openai' || service === 'deepseek') {
        const mtId = `preset:${service}:mt`
        options.mt[mtId] = onlineNames[mtId] = name
      }
    }
  }
  if (needs.asr) {
    const localLlama = device.runtimes.local.llama
    const llama = device.choices.llama
    const gpu = device.compute.recognitionDevice !== 'cpu' && device.compute.gpuLayers !== 0
      && (localLlama?.status === 'ready' && localLlama.gpuAvailable || (llama && llama.backend !== 'cpu'))
    const light = gpu ? [QWEN, SENSEVOICE] : [SENSEVOICE, QWEN]
    const candidates = tier === 'full' ? [QWEN_LARGE, ...light] : [...light, QWEN_LARGE]
    const id = candidates.find(id => options.asr[id]) ?? Object.keys(options.asr).find(isOnline)
    if (id) add('asr', [id])
  }

  const comicLanguages = selectedLanguages.length ? selectedLanguages : ['ja']
  const detector = needsComic ? pickLocal([RT_DETR, KOHARU_LAYOUT]) : undefined
  if (detector) add('comicDetection', [detector])
  const availableTextDetectors = Object.keys(options.textDetection)
  const installedTextDetectors = [OCR_SMALL_DETECTOR, OCR_TINY_DETECTOR].filter(id =>
    Object.hasOwn(options.textDetection, id) && records.get(id)?.installed)
  const textDetectors = [...new Set([...installedTextDetectors, ...availableTextDetectors])]
  options.textDetection = Object.fromEntries(textDetectors.map(id => [id, MODEL_OPTIONS.textDetection[id]]))
  const pickTextDetector = (alongside: string[]) => textDetectors.find(id => fitsModels(records, device, [...alongside, id]))
  const baberuLanguages = ['zh', 'zh-Hant', 'ja', 'en']
  const specializedComicOcr = needsComic
    ? [BABERU, MANGA_OCR].find(id => {
      const languages = id === BABERU ? baberuLanguages : ['ja']
      return comicLanguages.every(code => languages.includes(ocrLanguage(code)))
        && (detector ? fitsModels(records, device, [detector, id]) : !!pickTextDetector([id]))
    }) : undefined
  const ocrChoices = (languages: readonly string[], needsDetector: boolean, alongside: string[] = []) => {
    const matches = (record: ResourceRecord) => languages.every(code =>
      ocrLanguage(code) === 'auto' || record.languages.some(language => ocrLanguage(code) === ocrLanguage(language)))
    const matchingV6 = new Set(v6Models.filter(matches).map(record => record.resourceId))
    const available = Object.keys(options.ocr).filter(id => {
      const v6 = Object.hasOwn(PPOCR_V6, id)
      if (!v6 && !Object.hasOwn(PPOCR_V5, id)) return false
      const needsWeights = needsDetector && v6
      return needsWeights ? !!pickTextDetector([...alongside, id]) : fitsModels(records, device, [...alongside, id])
    })
    const choices = available.filter(id => Object.hasOwn(PPOCR_V6, id))
    const compatible = choices.filter(id => matchingV6.has(id))
    // A missing detector or incompatible runtime says nothing about language coverage.
    if (v6Models.length && !matchingV6.size) {
      const v5 = available.filter(id => {
        const record = records.get(id)
        return Object.hasOwn(PPOCR_V5, id) && record && matches(record)
      })
      v5.sort((a, b) => (records.get(a)?.downloadBytes ?? Infinity) - (records.get(b)?.downloadBytes ?? Infinity))
      const fallback = v5.find(id => records.get(id)?.installed) ?? v5[0]
      if (fallback) {
        choices.push(fallback)
        compatible.push(fallback)
      }
    }
    const local = OCR_V6_PREFERENCE[tier].find(id => compatible.includes(id)) ?? compatible[0]
    return { choices, compatible, local }
  }
  const screenOcr = needsScreenOcr
    ? ocrChoices(needsComic && !specializedComicOcr ? comicLanguages : selectedLanguages, true)
    : undefined
  const screenModel = screenOcr && (screenOcr.local ?? Object.keys(options.ocr).find(isOnline))
  const comicOcr = needsComic
    ? specializedComicOcr ?? screenOcr?.local ?? ocrChoices(comicLanguages, !detector, models.comicDetection).local
    : undefined
  const comicAlongside = [...models.comicDetection, ...(comicOcr ? [comicOcr] : [])]
  add('ocr', [...(screenModel ? [screenModel] : []), ...(comicOcr ? [comicOcr] : [])])
  const textDetector = pickTextDetector(models.ocr) ?? textDetectors[0]
  add('textDetection', setupOcrDetectors(screenModel, comicOcr, !!detector, textDetector))
  if (needsComic) {
    const fonts = [...new Set(comicLanguages.flatMap(code =>
      code === 'ja' ? [YUZU_FONT] : new Intl.Locale(code).maximize().script === 'Latn' ? [STORIA_FONT] : []))]
    for (const id of fonts) if (fitsModels(records, device, [...comicAlongside, ...models.fontRecognition, id])) {
      add('fontRecognition', [...models.fontRecognition, id])
    }
  }

  if (needs.mt) {
    const candidates = tier === 'full' ? [HY_MT3, HY_MT3_SMALL] : [HY_MT3_SMALL, HY_MT3]
    const mt = candidates.find(id => options.mt[id]
      && fitsModels(records, device, [...models.asr, id])
      && fitsModels(records, device, [...(screenModel ? [screenModel] : []), ...models.textDetection, id])
      && fitsModels(records, device, [...comicAlongside, ...models.fontRecognition, id]))
    if (mt && !(mode === 'hybrid' && (!defaults.asr || !isOnline(defaults.asr)))) add('mt', [mt])
    else if (mode !== 'local') add('mt', [mainlandChina && indexCovers ? 'index-translate' : 'microsoft'])
  }
  if (needs.speech) {
    const voice = [MOSS_TTS, QWEN_TTS].find(id => options.tts[id] && fitsModels(records, device, [...models.asr, ...models.mt, id]))
    if (voice || mode !== 'local') add('tts', [voice ?? EDGE_TTS])
  }
  if (needs.llm) {
    const candidates = tier === 'lite' ? [QWEN_LLM_SMALL, QWEN_LLM] : [QWEN_LLM, QWEN_LLM_SMALL]
    const llm = pickLocal(candidates.filter(id => options.llm[id])) ?? Object.keys(options.llm).find(isOnline)
    if (llm) add('llm', [llm])
  }
  const unavailableSlots: ModelSlot[] = []
  if (needs.mt && !defaults.mt) unavailableSlots.push('mt')
  if (needs.speech && !defaults.tts) unavailableSlots.push('tts')
  if (needs.asr && !defaults.asr) unavailableSlots.push('asr')
  if ((needsScreenOcr && !screenModel) || (needsComic && !comicOcr)) unavailableSlots.push('ocr')
  if (needs.llm && !defaults.llm) unavailableSlots.push('llm')
  return { models, defaults, targetLanguages, speechOutputLanguages, options, onlineNames, screenOcr, comicOcr,
    unsupportedAsr: needs.asr && !defaults.asr ? speechInputs.filter(code => !qwenLanguages.includes(code)) : [],
    unsupportedOcr: unavailableSlots.includes('ocr') ? selectedLanguages : [],
    unavailableSlots,
  }
}
