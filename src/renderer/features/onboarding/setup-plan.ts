import { RECOMMENDED_CONFIGURATIONS } from '../../../shared/model-capabilities'
import type { ResourceRecord } from '../../../shared/contracts'
import { normalizeLanguage } from '../../../shared/languages'
import { RECOGNITION_MODEL_LABELS } from '../../../shared/settings'
import { MODEL_SLOTS, type ModelSelections, type ModelSlot, type OnboardingPreferences } from './onboarding.store'

const SENSEVOICE = 'sensevoice-small-crisp-q4-k'
const QWEN = 'qwen3-asr-0.6b-gguf-q4-k-m'
export const HY_MT3 = 'hy-mt3-1.8b-q4-k-m'
export const SETUP_TASKS = ['detectDevice', 'recommendModels', 'configureRuntime', 'installModels'] as const

const PADDLE_OCR = 'pp-ocrv5-mobile-onnx'
const MANGA_OCR = 'manga-ocr-onnx'
const RT_DETR = 'comic-rtdetr-onnx'
const KOHARU_LAYOUT = 'comic-rfdetr-seg-onnx'
const JAPANESE_PIPER = 'tts-piper-onnx-ja-jp-hi-fi-captain-medium'
const YUZU_FONT = 'comic-yuzu-font-onnx'
const STORIA_FONT = 'comic-font-classifier-onnx'
const ocrPacks = ['ch', 'en', 'korean', 'arabic', 'th', 'el', 'eslav', 'cyrillic', 'devanagari', 'ta', 'te', 'latin']
const TEXT_DETECTION_MODELS = {
  [PADDLE_OCR]: 'PP-OCRv5 Mobile',
  ...Object.fromEntries(ocrPacks.map(pack => [`pp-ocrv5-mobile-${pack}-onnx`, `PP-OCRv5 Mobile (${pack})`])),
}

export interface SetupPlan {
  asr: typeof SENSEVOICE | typeof QWEN | null
  mt: 'index-translate' | 'microsoft'
  unsupportedAsr: string[]
  ocr: string[]
  unsupportedOcr: string[]
  comicDetection: string[]
  fontRecognition: string[]
}

export const MODEL_OPTIONS: Record<ModelSlot, Record<string, string>> = {
  asr: { [SENSEVOICE]: RECOGNITION_MODEL_LABELS['sensevoice-small'], [QWEN]: RECOGNITION_MODEL_LABELS['qwen3-asr-0.6b-hf'] },
  mt: { 'index-translate': 'Index Translate', google: 'Google Translate', microsoft: 'Microsoft Translator', [HY_MT3]: 'HY-MT3 1.8B' },
  tts: { 'edge-tts': 'Microsoft Edge TTS', 'tts-kokoro-onnx-fp32': 'Kokoro-82M', [JAPANESE_PIPER]: 'Piper Japanese Hi-Fi Captain' },
  s2s: {},
  llm: { 'qwen35-0.8b-q4-k-m': 'Qwen3.5 0.8B', 'qwen35-2b-q4-k-m': 'Qwen3.5 2B' },
  ocr: { ...TEXT_DETECTION_MODELS, [MANGA_OCR]: 'Manga OCR' },
  textDetection: TEXT_DETECTION_MODELS,
  comicDetection: { [RT_DETR]: 'RT-DETR v2', [KOHARU_LAYOUT]: 'Koharu Layout' },
  fontRecognition: { [YUZU_FONT]: 'YuzuMarker Font', [STORIA_FONT]: 'Storia Font' },
}

export interface SetupConfiguration {
  models: Record<ModelSlot, string[]>
}

export const CLOUD_MODELS = new Set(['index-translate', 'google', 'microsoft', 'edge-tts'])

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
  const models: Record<ModelSlot, string[]> = {
    asr: plan.asr ? [plan.asr] : [],
    mt: [plan.mt],
    tts: [], s2s: [], llm: [],
    ocr: plan.ocr,
    textDetection: [],
    comicDetection: plan.comicDetection,
    fontRecognition: plan.fontRecognition,
  }
  for (const slot of MODEL_SLOTS) {
    models[slot] = [...new Set(selections[slot] ?? models[slot])].filter(id => Object.hasOwn(MODEL_OPTIONS[slot], id))
  }
  if (selections.textDetection === undefined) {
    // Each PP-OCRv5 package ships its own text detector alongside the recognizer.
    models.textDetection = models.ocr.filter(id => Object.hasOwn(TEXT_DETECTION_MODELS, id))
  }
  return { models }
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

export function recommendSetup(
  { selectedFeatures, selectedLanguages }: OnboardingPreferences, mainlandChina: boolean, resources: readonly ResourceRecord[],
): SetupPlan {
  const senseVoiceLanguages = RECOMMENDED_CONFIGURATIONS[SENSEVOICE].languages
  const qwenLanguages = RECOMMENDED_CONFIGURATIONS[QWEN].languages
  const asrCode = (code: string) => code === 'zh-Hant' ? 'zh' : code
  const needsAsr = selectedFeatures.some(feature => feature === 'realtime-video' || feature === 'bidirectional')
  const needsComic = selectedFeatures.includes('manga')
  const needsOcr = needsComic || selectedFeatures.some(feature => feature === 'screen' || feature === 'game')
  const supportedAsr = selectedLanguages.map(asrCode).filter(code => qwenLanguages.includes(code))
  const hasAsrCoverage = selectedLanguages.length === 0 || supportedAsr.length > 0
  const asr = needsAsr && hasAsrCoverage
    ? supportedAsr.every(code => senseVoiceLanguages.includes(code)) ? SENSEVOICE : QWEN
    : null
  const { ocr, unsupportedOcr } = needsOcr ? recommendOcr(selectedLanguages, resources) : { ocr: [], unsupportedOcr: [] }
  const comicLanguages = selectedLanguages.length ? selectedLanguages : ['ja']
  const comicDetection = needsComic ? [[RT_DETR, KOHARU_LAYOUT].find(id =>
    resources.some(resource => resource.resourceId === id && resource.installed)) ?? RT_DETR] : []
  const fontRecognition = needsComic ? [...new Set(comicLanguages.map(code =>
    new Intl.Locale(code).maximize().script === 'Latn' ? STORIA_FONT : YUZU_FONT))] : []
  if (needsComic && comicLanguages.includes('ja')) ocr.push(MANGA_OCR)
  return {
    asr,
    unsupportedAsr: needsAsr ? selectedLanguages.filter(code => !qwenLanguages.includes(asrCode(code))) : [],
    ocr,
    unsupportedOcr,
    comicDetection,
    fontRecognition,
    mt: mainlandChina ? 'index-translate' : 'microsoft',
  }
}
