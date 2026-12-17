import { RECOMMENDED_CONFIGURATIONS, supportsTranslation } from '../../../shared/model-capabilities'
import type { ResourceRecord } from '../../../shared/contracts'
import { CRISP_RUNTIME_VERSIONS, ONNX_RUNTIME_VERSIONS, runtimeTarget, supportedRuntimeKinds, type ComputeSettings, type ComputeSnapshot, type RuntimeSnapshot } from '../../../shared/compute'
import { TRANSLATION_PRESETS } from '../../../shared/provider-presets'
import { INDEX_TRANSLATE_LANGUAGES } from '../../../shared/index-translate'
import { ALIYUN_ASR_MODELS, MINIMAX_RECOGNITION_MODELS } from '../../../shared/settings'
import { astrBotSpeechPreset } from '../../../shared/astrbot-speech-presets'
import { normalizeLanguage } from '../../../shared/languages'
import { modelEngines, supportsModelRuntime } from '../../../shared/model-engines'
import type { AvailableGatewayModel } from '../../../shared/model-gateway'
import { estimatedVramMb } from '../models/model-fit'
import { cloudModelLanguages } from '../models/preview/cloud-model-languages'
import { MODEL_SLOTS, type ModelSelections, type ModelSlot, type OnboardingPreferences, type Tier, type SetupMode } from './onboarding.store'

const SENSEVOICE = 'sensevoice-small-crisp-q4-k'
const QWEN = 'qwen3-asr-0.6b-gguf-q4-k-m'
const QWEN_CRISP = 'qwen3-asr-0.6b-crisp-q4-k'
const QWEN_LARGE = 'qwen3-asr-1.7b-gguf-q4-k-m'
export const QWEN_TTS = 'tts-qwen3-tts-crisp-0.6b-customvoice-q8-0'
export const EDGE_TTS = 'edge-tts'
export const HY_MT3 = 'hy-mt3-1.8b-q4-k-m'

export const speechProviders = [
  { service: 'aliyun', name: 'Alibaba Cloud', model: ALIYUN_ASR_MODELS[0] },
  { service: 'minimax', name: 'MiniMax', model: MINIMAX_RECOGNITION_MODELS[0] },
] as const

export const synthesisProviders = [
  { service: 'openai-tts-api', name: 'OpenAI TTS' },
  { service: 'minimax-tts', name: 'MiniMax TTS' },
  { service: 'gemini-tts', name: 'Gemini TTS' },
] as const

const chatProviders = [
  { service: 'openai', name: 'OpenAI' },
  { service: 'deepseek', name: 'DeepSeek' },
  { service: 'moonshot', name: 'Kimi' },
  { service: 'gemini', name: 'Gemini' },
] as const

export function setupProvider(id: string) {
  if (!id.startsWith('preset:')) return
  const service = id.slice(7)
  const asr = speechProviders.find(item => item.service === service)
  if (asr) return { ...asr, capability: 'ASR' as const }
  const tts = synthesisProviders.find(item => item.service === service)
  if (tts) return { ...tts, model: astrBotSpeechPreset(tts.service)!.model, capability: 'TTS' as const }
  const chat = chatProviders.find(item => item.service === service)
  if (chat) return { ...chat, model: TRANSLATION_PRESETS.find(item => item.id === service)?.model ?? '', capability: 'LLM' as const }
}

export interface ServiceDraft {
  key?: string
  workspace?: string
  model?: string
}

export type ServiceDrafts = Record<string, ServiceDraft>

const PADDLE_OCR = 'pp-ocrv5-mobile-onnx'
const MANGA_OCR = 'manga-ocr-onnx'
const BABERU = 'baberu-ocr-onnx'
const RT_DETR = 'comic-rtdetr-onnx'
const KOHARU_LAYOUT = 'comic-rfdetr-seg-onnx'
const QWEN_LLM_SMALL = 'qwen35-0.8b-q4-k-m'
const QWEN_LLM = 'qwen35-2b-q4-k-m'

export const localModelHints = {
  [SENSEVOICE]: 'senseVoiceHint',
  [QWEN]: 'qwenAsrHint',
  [QWEN_CRISP]: 'qwenAsrCrispHint',
  [QWEN_LARGE]: 'qwenAsrLargeHint',
  [HY_MT3]: 'hunyuanHint',
  [QWEN_TTS]: 'qwenTtsHint',
  [QWEN_LLM_SMALL]: 'qwenSmallHint',
  [QWEN_LLM]: 'qwenChatHint',
} as const

const YUZU_FONT = 'comic-yuzu-font-onnx'
const STORIA_FONT = 'comic-font-classifier-onnx'
const ocrPacks = ['ch', 'en', 'korean', 'arabic', 'th', 'el', 'eslav', 'cyrillic', 'devanagari', 'ta', 'te', 'latin']
const TEXT_DETECTION_MODELS = {
  [PADDLE_OCR]: 'PP-OCRv5 Mobile',
  ...Object.fromEntries(ocrPacks.map(pack => [`pp-ocrv5-mobile-${pack}-onnx`, `PP-OCRv5 Mobile (${pack})`])),
}

export interface SetupPlan extends SetupConfiguration {
  options: Record<ModelSlot, Record<string, string>>
  unsupportedAsr: string[]
  unsupportedOcr: string[]
  unavailableSlots: ModelSlot[]
}

export const MODEL_OPTIONS: Record<ModelSlot, Record<string, string>> = {
  asr: { [SENSEVOICE]: 'SenseVoiceSmall Q4_K · CrispASR', [QWEN]: 'Qwen3-ASR 0.6B Q4_K_M · llama.cpp', [QWEN_CRISP]: 'Qwen3-ASR 0.6B Q4_K · CrispASR', [QWEN_LARGE]: 'Qwen3-ASR 1.7B Q4_K_M · llama.cpp' },
  mt: { 'index-translate': 'Index Translate', google: 'Google Translate', microsoft: 'Microsoft Translator', [HY_MT3]: 'HY-MT3 1.8B' },
  tts: { [QWEN_TTS]: 'Qwen3-TTS 0.6B CustomVoice Q8_0', [EDGE_TTS]: 'Microsoft Edge TTS' },
  s2s: {},
  llm: { [QWEN_LLM_SMALL]: 'Qwen3.5 0.8B Q4_K_M', [QWEN_LLM]: 'Qwen3.5 2B Q4_K_M' },
  ocr: { ...TEXT_DETECTION_MODELS, [BABERU]: 'Baberu OCR INT4', [MANGA_OCR]: 'Manga OCR' },
  textDetection: TEXT_DETECTION_MODELS,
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
  // The CrispASR and llama.cpp builds of Qwen3-ASR 0.6B represent the same model tier.
  const model = (id: string) => id === QWEN_CRISP ? QWEN : id
  return MODEL_SLOTS.filter(slot => {
    const small = lite.defaults[slot]
    const large = full.defaults[slot]
    return small && large && model(small) !== model(large)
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
  if (selections.textDetection === undefined) {
    // Each PP-OCRv5 package ships its own text detector alongside the recognizer.
    models.textDetection = models.ocr.filter(id => Object.hasOwn(TEXT_DETECTION_MODELS, id))
  }
  const defaults: ModelDefaults = {}
  for (const slot of MODEL_SLOTS) {
    const recommended = plan.defaults[slot]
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

function recommendOcr(languages: string[], resources: readonly ResourceRecord[]) {
  const packs = resources.filter(model => model.kind === 'ocrModel' && Object.hasOwn(TEXT_DETECTION_MODELS, model.resourceId))
  const remaining = new Set(languages.map(ocrLanguage))
  const ocr: string[] = []
  if (!remaining.size && packs.some(model => model.resourceId === PADDLE_OCR)) ocr.push(PADDLE_OCR)
  while (remaining.size) {
    const [best] = packs.map(model => ({ model, covers: model.languages.filter(code => remaining.has(ocrLanguage(code))) }))
      .filter(candidate => candidate.covers.length > 0)
      .sort((a, b) => Number(b.model.installed) - Number(a.model.installed) || b.covers.length - a.covers.length
        || (a.model.downloadBytes ?? Infinity) - (b.model.downloadBytes ?? Infinity))
    if (!best) break
    ocr.push(best.model.resourceId)
    for (const code of best.covers) remaining.delete(ocrLanguage(code))
  }
  return { ocr, unsupportedOcr: languages.filter(code => remaining.has(ocrLanguage(code))) }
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

export function setupRuntimes({ hardware, packages, local }: RuntimeSnapshot, compute?: ComputeSnapshot) {
  const cuda = supportedCuda(hardware)
  const gpu = !!hardware.adapters.length || !!hardware.nvidiaDriver || !!cuda
    || compute?.devices.some(device => device.id !== 'cpu' && device.backend && device.backend !== 'cpu')
    || Object.values(local).some(runtime => runtime?.status === 'ready' && runtime.gpuAvailable)
  const llama = packages.filter(item => item.kind === 'llama')
  const onnx = ONNX_RUNTIME_VERSIONS.filter(item => !item.legacy)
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
    llama: llama.find(item => item.backend === 'metal')
      ?? cudaPackage
      ?? llama.find(item => gpu && item.backend === 'vulkan')
      ?? llama.find(item => item.backend === 'cpu'),
    crisp: CRISP_RUNTIME_VERSIONS.find(item => item.backend === 'metal')
      ?? CRISP_RUNTIME_VERSIONS.find(item => cuda >= 1200 && item.backend === 'cuda')
      ?? CRISP_RUNTIME_VERSIONS.find(item => gpu && item.backend === 'vulkan')
      ?? CRISP_RUNTIME_VERSIONS.find(item => item.backend === 'cpu'),
    onnx: onnx.find(item => item.backend === 'coreml')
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
    const usesGpu = preferred !== 'cpu' && (engine !== 'llama' || compute.gpuLayers !== 0) && gpuBackend && gpuBackend !== 'cpu'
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
  const local = (candidates: readonly string[], alongside: string[] = []) => {
    if (mode === 'online') return undefined
    const supported = candidates.filter(id => {
      const record = records.get(id)
      return record && fitsModels(records, device, [...alongside, id])
    })
    return tier === 'balanced' ? supported.find(id => records.get(id)?.installed) ?? supported[0] : supported[0]
  }
  const meeting = selectedFeatures.includes('bidirectional')
  const bidirectional = meeting || selectedFeatures.includes('game')
  const needsAsr = bidirectional || selectedFeatures.includes('realtime-video')
  const needsComic = selectedFeatures.includes('manga')
  const needsScreenOcr = selectedFeatures.includes('screen') || selectedFeatures.includes('game')
  const sources = selectedLanguages.length ? selectedLanguages : ['auto']
  // Game chat speaks outgoing translations only. Meetings can speak both directions.
  const spoken = meeting ? [...targetLanguages, ...selectedLanguages] : selectedLanguages
  const speechOutputLanguages = bidirectional ? [...new Set(spoken.map(speechLanguage))] : []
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
      } else if (!local([id])) continue
      if (slot === 'asr' && !(id === SENSEVOICE ? senseCovers : qwenCovers)) continue
      if (id === QWEN_TTS && !speechOutputLanguages.every(code => Object.hasOwn(QWEN_TTS_VOICES, code))) continue
      if (id === HY_MT3 && !pairs.every(([source, target]) => supportsTranslation(records.get(id), source, target))) continue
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
    for (const { service, name, model } of speechProviders) {
      const { languages } = cloudModelLanguages({ service, capability: 'ASR' }, model)
      if (options.asr[`cloud:${service}`] || !speechInputs.every(code => covers(languages, code))) continue
      const id = `preset:${service}`
      options.asr[id] = onlineNames[id] = `${name} · ${model}`
    }
    if (bidirectional) for (const { service, name } of synthesisProviders) {
      const preset = astrBotSpeechPreset(service)!
      const { languages } = cloudModelLanguages({ service, capability: 'TTS' }, preset.model)
      if (options.tts[`cloud:${service}`] || !speechOutputLanguages.every(code => covers(languages, code))) continue
      const id = `preset:${service}`
      options.tts[id] = onlineNames[id] = `${name} · ${preset.model}`
    }
    for (const { service, name } of chatProviders) {
      const id = `preset:${service}`
      options.llm[id] = onlineNames[id] = name
      if (service === 'openai' || service === 'deepseek') options.mt[id] = name
    }
  }
  if (needsAsr) {
    const candidates = tier === 'lite' ? [SENSEVOICE, QWEN_CRISP, QWEN, QWEN_LARGE]
      : tier === 'full' ? [QWEN_LARGE, QWEN, QWEN_CRISP, SENSEVOICE] : [QWEN, QWEN_CRISP, SENSEVOICE, QWEN_LARGE]
    const id = local(candidates.filter(id => options.asr[id])) ?? Object.keys(options.asr).find(isOnline)
    if (id) add('asr', [id])
  }

  const comicLanguages = selectedLanguages.length ? selectedLanguages : ['ja']
  const detector = needsComic ? local([RT_DETR, KOHARU_LAYOUT]) : undefined
  if (detector) add('comicDetection', [detector])
  const baberuLanguages = ['zh', 'en', 'ja']
  const comicOcr = needsComic && comicLanguages.some(code => baberuLanguages.includes(speechLanguage(code)))
    ? local([BABERU], models.comicDetection) ?? (comicLanguages.includes('ja') ? local([MANGA_OCR], models.comicDetection) : undefined)
    : undefined
  const comicCoverage = comicOcr === BABERU ? baberuLanguages : comicOcr === MANGA_OCR ? ['ja'] : []
  const uncoveredComic = needsComic ? comicLanguages.filter(code => !comicCoverage.includes(speechLanguage(code))) : []
  const comicAlongside = [...models.comicDetection, ...(comicOcr ? [comicOcr] : [])]
  const screenPacks = mode !== 'online' && needsScreenOcr ? recommendOcr(selectedLanguages, resources.filter(record =>
    Object.hasOwn(TEXT_DETECTION_MODELS, record.resourceId) && fitsModels(records, device, [record.resourceId]))) : { ocr: [], unsupportedOcr: [] }
  const comicPacks = mode !== 'online' && uncoveredComic.length ? recommendOcr(uncoveredComic, resources.filter(record =>
    Object.hasOwn(TEXT_DETECTION_MODELS, record.resourceId) && fitsModels(records, device, [...comicAlongside, record.resourceId]))) : { ocr: [], unsupportedOcr: [] }
  add('textDetection', [...screenPacks.ocr, ...comicPacks.ocr])
  add('ocr', [...screenPacks.ocr, ...(comicOcr ? [comicOcr] : []), ...comicPacks.ocr])
  if (mode !== 'online' && needsComic) {
    const fonts = [...new Set(comicLanguages.flatMap(code =>
      code === 'ja' ? [YUZU_FONT] : new Intl.Locale(code).maximize().script === 'Latn' ? [STORIA_FONT] : []))]
    for (const id of fonts) if (fitsModels(records, device, [...comicAlongside, ...models.fontRecognition, id])) {
      add('fontRecognition', [...models.fontRecognition, id])
    }
  }

  if (selectedFeatures.some(feature => feature !== 'assistant')) {
    const speechFits = fitsModels(records, device, [...models.asr, HY_MT3])
    const visualFits = screenPacks.ocr.every(id => fitsModels(records, device, [id, HY_MT3]))
      && fitsModels(records, device, [...comicAlongside, ...models.fontRecognition, HY_MT3])
      && comicPacks.ocr.every(id => fitsModels(records, device, [...comicAlongside, ...models.fontRecognition, id, HY_MT3]))
    if (speechFits && visualFits && options.mt[HY_MT3]) add('mt', [HY_MT3])
    else if (mode !== 'local') add('mt', [mainlandChina && indexCovers ? 'index-translate' : 'microsoft'])
  }
  if (mode === 'hybrid' && defaults.mt && (!defaults.asr || !isOnline(defaults.asr))) {
    add('mt', [mainlandChina && indexCovers ? 'index-translate' : 'microsoft'])
  }
  if (bidirectional) {
    const qwen = speechOutputLanguages.every(code => Object.hasOwn(QWEN_TTS_VOICES, code))
      ? local([QWEN_TTS], [...models.asr, ...models.mt]) : undefined
    if (qwen || mode !== 'local') add('tts', [qwen ?? EDGE_TTS])
  }
  if (selectedFeatures.includes('assistant')) {
    const llm = local(tier === 'lite' ? [QWEN_LLM_SMALL, QWEN_LLM] : [QWEN_LLM, QWEN_LLM_SMALL])
      ?? Object.keys(options.llm).find(isOnline)
    if (llm) add('llm', [llm])
  }
  const unavailableSlots: ModelSlot[] = []
  if (selectedFeatures.some(feature => feature !== 'assistant') && !defaults.mt) unavailableSlots.push('mt')
  if (bidirectional && !defaults.tts) unavailableSlots.push('tts')
  if (needsAsr && !defaults.asr) unavailableSlots.push('asr')
  if ((needsScreenOcr || needsComic) && !defaults.ocr) unavailableSlots.push('ocr')
  if (needsComic && !defaults.comicDetection && !comicPacks.ocr.length) unavailableSlots.push('comicDetection')
  if (selectedFeatures.includes('assistant') && !defaults.llm) unavailableSlots.push('llm')
  return { models, defaults, targetLanguages, speechOutputLanguages, options, onlineNames,
    unsupportedAsr: needsAsr && !defaults.asr ? speechInputs.filter(code => !qwenLanguages.includes(code)) : [],
    unsupportedOcr: [...new Set([...screenPacks.unsupportedOcr, ...comicPacks.unsupportedOcr])],
    unavailableSlots,
  }
}
