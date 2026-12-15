import { RECOMMENDED_CONFIGURATIONS, supportsTranslation } from '../../../shared/model-capabilities'
import type { ResourceRecord } from '../../../shared/contracts'
import { CRISP_RUNTIME_VERSIONS, ONNX_RUNTIME_VERSIONS, runtimeTarget, supportedRuntimeKinds, type ComputeSettings, type ComputeSnapshot, type RuntimeSnapshot } from '../../../shared/compute'
import { INDEX_TRANSLATE_LANGUAGES } from '../../../shared/index-translate'
import { normalizeLanguage } from '../../../shared/languages'
import { modelEngines, supportsModelRuntime } from '../../../shared/model-engines'
import { estimatedVramMb } from '../models/model-fit'
import { MODEL_SLOTS, type ModelSelections, type ModelSlot, type OnboardingPreferences } from './onboarding.store'

const SENSEVOICE = 'sensevoice-small-crisp-q4-k'
const QWEN = 'qwen3-asr-0.6b-gguf-q4-k-m'
const QWEN_CRISP = 'qwen3-asr-0.6b-crisp-q4-k'
const QWEN_LARGE = 'qwen3-asr-1.7b-gguf-q4-k-m'
export const QWEN_TTS = 'tts-qwen3-tts-crisp-0.6b-customvoice-q8-0'
export const EDGE_TTS = 'edge-tts'
export const HY_MT3 = 'hy-mt3-1.8b-q4-k-m'
export const SETUP_TASKS = ['detectDevice', 'recommendModels', 'configureRuntime', 'installModels'] as const

const PADDLE_OCR = 'pp-ocrv5-mobile-onnx'
const MANGA_OCR = 'manga-ocr-onnx'
const BABERU = 'baberu-ocr-onnx'
const RT_DETR = 'comic-rtdetr-onnx'
const KOHARU_LAYOUT = 'comic-rfdetr-seg-onnx'
const QWEN_LLM_SMALL = 'qwen35-0.8b-q4-k-m'
const QWEN_LLM = 'qwen35-2b-q4-k-m'
const YUZU_FONT = 'comic-yuzu-font-onnx'
const STORIA_FONT = 'comic-font-classifier-onnx'
const ocrPacks = ['ch', 'en', 'korean', 'arabic', 'th', 'el', 'eslav', 'cyrillic', 'devanagari', 'ta', 'te', 'latin']
const TEXT_DETECTION_MODELS = {
  [PADDLE_OCR]: 'PP-OCRv5 Mobile',
  ...Object.fromEntries(ocrPacks.map(pack => [`pp-ocrv5-mobile-${pack}-onnx`, `PP-OCRv5 Mobile (${pack})`])),
}

export interface SetupPlan extends SetupConfiguration {
  availableModels: ReadonlySet<string>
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
  targetLanguage: string
  speechOutputLanguages: string[]
}

export type ModelDefaults = Partial<Record<ModelSlot, string>>
export const CLOUD_MODELS = new Set(['index-translate', 'google', 'microsoft', 'edge-tts'])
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
      if (!CLOUD_MODELS.has(id)) models.set(id, MODEL_OPTIONS[slot][id])
    }
  }
  return [...models].map(([id, name]) => ({ id, name }))
}

export function resolveSetupConfiguration(plan: SetupPlan, selections: ModelSelections): SetupConfiguration {
  const models = { ...plan.models }
  for (const slot of MODEL_SLOTS) {
    models[slot] = [...new Set(selections[slot] ?? models[slot])].filter(id =>
      plan.availableModels.has(id) && Object.hasOwn(MODEL_OPTIONS[slot], id))
  }
  if (selections.textDetection === undefined) {
    // Each PP-OCRv5 package ships its own text detector alongside the recognizer.
    models.textDetection = models.ocr.filter(id => Object.hasOwn(TEXT_DETECTION_MODELS, id))
  }
  const defaults: ModelDefaults = {}
  for (const slot of MODEL_SLOTS) {
    const recommended = plan.defaults[slot]
    const active = recommended && models[slot].includes(recommended) ? recommended
      : Object.keys(MODEL_OPTIONS[slot]).find(id => models[slot].includes(id))
    if (active) defaults[slot] = active
  }
  return { models, defaults, targetLanguage: plan.targetLanguage, speechOutputLanguages: plan.speechOutputLanguages }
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
}

export function setupRuntimes({ hardware, packages }: RuntimeSnapshot) {
  const gpu = hardware.adapters.some(adapter => adapter.vendor !== 'other') || !!hardware.nvidiaDriver
  const linux = runtimeTarget === 'linux-x64'
  const [major, minor, patch = 0] = (hardware.nvidiaDriver ?? '').split('.').map(Number)
  // Use the CUDA 12.4 (Windows) or 12.8 (Linux) bundle with its matching driver.
  const cuda = linux ? major > 570 || major === 570 && (minor > 124 || minor === 124 && patch >= 6)
    : major > 551 || major === 551 && minor >= 78
  const llama = packages.filter(item => item.kind === 'llama')
  const onnx = ONNX_RUNTIME_VERSIONS.filter(item => !item.legacy)
  return {
    llama: llama.find(item => item.backend === 'metal')
      ?? llama.find(item => cuda && item.backend === 'cuda' && item.id.endsWith(linux ? '-cuda-12-8' : '-cuda-12-4') && item.companions?.length)
      ?? llama.find(item => gpu && item.backend === 'vulkan')
      ?? llama.find(item => item.backend === 'cpu'),
    crisp: CRISP_RUNTIME_VERSIONS.find(item => item.backend === 'metal')
      ?? CRISP_RUNTIME_VERSIONS.find(item => cuda && item.backend === 'cuda')
      ?? CRISP_RUNTIME_VERSIONS.find(item => gpu && item.backend === 'vulkan')
      ?? CRISP_RUNTIME_VERSIONS.find(item => item.backend === 'cpu'),
    onnx: onnx.find(item => item.backend === 'coreml')
      ?? onnx.find(item => cuda && hardware.onnxCuda12Available && item.backend === 'cuda12')
      ?? onnx.find(item => gpu && item.backend === 'directml')
      ?? onnx.find(item => linux && hardware.adapters.some(adapter => adapter.vendor === 'intel') && item.backend === 'openvino')
      ?? onnx.find(item => item.backend === 'cpu'),
  }
}

function fitsModels(records: ReadonlyMap<string, ResourceRecord>, device: SetupDevice, ids: readonly string[]) {
  const { compute, snapshot, runtimes } = device
  const cpu = snapshot?.devices.find(item => item.id === 'cpu')
  let ram = cpu && cpu.totalMemoryMb > 0 ? cpu.freeMemoryMb : 0
  const vram = new Map<string, number>()
  for (const id of new Set(ids)) {
    if (CLOUD_MODELS.has(id)) continue
    const resource = records.get(id)
    const engine = resource && modelEngines(resource)[0]
    if (!resource || !engine || engine === 'pytorch') return false
    const memory = estimatedVramMb(resource, engine, compute)
    if (memory === null) return false
    const runtime = runtimes.local[engine]

    const translation = resource.kind === 'translationModel'
    const preferred = translation ? compute.translationDevice : compute.recognitionDevice
    const gpuBackend = runtime?.status === 'ready'
      ? runtime.gpuAvailable && runtime.backend : setupRuntimes(runtimes)[engine]?.backend
    const usesGpu = preferred !== 'cpu' && (engine !== 'llama' || compute.gpuLayers !== 0) && gpuBackend && gpuBackend !== 'cpu'
    const gpu = usesGpu && ram >= 256 && snapshot?.devices.find(item =>
      !item.integrated && item.id !== 'cpu' && (preferred === 'auto' || item.id === preferred)
      && item.backend === gpuBackend.replace(/^cuda\d+$/, 'cuda') && (engine !== 'llama' || item.llamaDevice !== null)
      && (vram.get(item.id) ?? item.freeMemoryMb - compute.reservedVramMb) >= memory)
    if (gpu) {
      vram.set(gpu.id, (vram.get(gpu.id) ?? gpu.freeMemoryMb - compute.reservedVramMb) - memory)
      ram -= 256
      continue
    }
    if (usesGpu && !compute.allowCpuFallback || ram < memory) return false
    ram -= memory
  }
  return true
}

export function recommendSetup(
  preferences: OnboardingPreferences, mainlandChina: boolean, resources: readonly ResourceRecord[], device: SetupDevice, targetLanguage: string,
): SetupPlan {
  const { selectedFeatures, selectedLanguages, gameHookOnly, matchComicFonts } = preferences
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
    const supported = candidates.filter(id => {
      const record = records.get(id)
      return record && fitsModels(records, device, [...alongside, id])
    })
    return supported.find(id => records.get(id)?.installed) ?? supported[0]
  }
  const bidirectional = selectedFeatures.includes('bidirectional')
  const needsAsr = bidirectional || selectedFeatures.includes('realtime-video')
  const needsComic = selectedFeatures.includes('manga')
  const needsScreenOcr = selectedFeatures.includes('screen') || (selectedFeatures.includes('game') && (!gameHookOnly || runtimeTarget !== 'win32-x64'))
  const sources = selectedLanguages.length ? selectedLanguages : ['auto']
  const speechOutputLanguages = bidirectional ? [...new Set([targetLanguage, ...selectedLanguages].map(speechLanguage))] : []
  const speechInputs = [...new Set((bidirectional ? [...selectedLanguages, targetLanguage] : selectedLanguages).map(speechLanguage))]
  const qwenLanguages = RECOMMENDED_CONFIGURATIONS[QWEN].languages
  const senseVoiceLanguages = RECOMMENDED_CONFIGURATIONS[SENSEVOICE].languages
  const supportedAsr = speechInputs.filter(code => qwenLanguages.includes(code))
  if (needsAsr && (!speechInputs.length || supportedAsr.length)) {
    const candidates = supportedAsr.every(code => senseVoiceLanguages.includes(code))
      ? [[SENSEVOICE], [QWEN, QWEN_CRISP]] : [[QWEN, QWEN_CRISP]]
    for (const group of candidates) {
      const id = local(group)
      if (id) { add('asr', [id]); break }
    }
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
  const screenPacks = needsScreenOcr ? recommendOcr(selectedLanguages, resources.filter(record =>
    Object.hasOwn(TEXT_DETECTION_MODELS, record.resourceId) && fitsModels(records, device, [record.resourceId]))) : { ocr: [], unsupportedOcr: [] }
  const comicPacks = uncoveredComic.length ? recommendOcr(uncoveredComic, resources.filter(record =>
    Object.hasOwn(TEXT_DETECTION_MODELS, record.resourceId) && fitsModels(records, device, [...comicAlongside, record.resourceId]))) : { ocr: [], unsupportedOcr: [] }
  add('textDetection', [...screenPacks.ocr, ...comicPacks.ocr])
  add('ocr', [...screenPacks.ocr, ...(comicOcr ? [comicOcr] : []), ...comicPacks.ocr])
  if (needsComic && matchComicFonts) {
    const fonts = [...new Set(comicLanguages.flatMap(code =>
      code === 'ja' ? [YUZU_FONT] : new Intl.Locale(code).maximize().script === 'Latn' ? [STORIA_FONT] : []))]
    for (const id of fonts) if (fitsModels(records, device, [...comicAlongside, ...models.fontRecognition, id])) {
      add('fontRecognition', [...models.fontRecognition, id])
    }
  }

  if (selectedFeatures.some(feature => feature !== 'assistant')) {
    const pairs = sources.flatMap(source => [[source, targetLanguage], ...(bidirectional && source !== 'auto' ? [[targetLanguage, source]] : [])])
    const localTranslation = records.get(HY_MT3)
    const speechFits = fitsModels(records, device, [...models.asr, HY_MT3])
    const visualFits = screenPacks.ocr.every(id => fitsModels(records, device, [id, HY_MT3]))
      && fitsModels(records, device, [...comicAlongside, ...models.fontRecognition, HY_MT3])
      && comicPacks.ocr.every(id => fitsModels(records, device, [...comicAlongside, ...models.fontRecognition, id, HY_MT3]))
    const indexCovers = pairs.every(([source, target]) => (source === 'auto' || INDEX_TRANSLATE_LANGUAGES.includes(source)) && INDEX_TRANSLATE_LANGUAGES.includes(target))
    add('mt', [speechFits && visualFits && pairs.every(([source, target]) => supportsTranslation(localTranslation, source, target))
      ? HY_MT3 : mainlandChina && indexCovers ? 'index-translate' : 'microsoft'])
  }
  if (bidirectional) {
    const qwen = speechOutputLanguages.every(code => Object.hasOwn(QWEN_TTS_VOICES, code))
      ? local([QWEN_TTS], [...models.asr, ...models.mt]) : undefined
    add('tts', [qwen ?? EDGE_TTS])
  }
  if (selectedFeatures.includes('assistant')) {
    const llm = local([QWEN_LLM, QWEN_LLM_SMALL])
    if (llm) add('llm', [llm])
  }
  const unavailableSlots: ModelSlot[] = []
  if (needsAsr && !defaults.asr) unavailableSlots.push('asr')
  if ((needsScreenOcr || needsComic) && !defaults.ocr) unavailableSlots.push('ocr')
  if (needsComic && !defaults.comicDetection && !comicPacks.ocr.length) unavailableSlots.push('comicDetection')
  if (selectedFeatures.includes('assistant') && !defaults.llm) unavailableSlots.push('llm')
  return { models, defaults, targetLanguage, speechOutputLanguages,
    availableModels: new Set([...CLOUD_MODELS, ...records.keys()]),
    unsupportedAsr: needsAsr ? speechInputs.filter(code => !qwenLanguages.includes(code)) : [],
    unsupportedOcr: [...new Set([...screenPacks.unsupportedOcr, ...comicPacks.unsupportedOcr])],
    unavailableSlots,
  }
}
