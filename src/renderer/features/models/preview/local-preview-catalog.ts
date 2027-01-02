import type { ResourceRecord } from '../../../../shared/contracts'
import { modelEngines, type InferenceEngine } from '../../../../shared/model-engines'
import { visualModelName, visualSeriesOf } from '../visual-model-display'
import { FAMILY_NAMES, familyOf } from '../modelFamily'
import { localSeriesName, modelWorkspaceText } from './preview-copy'
import type { UiLanguage } from '../../../../shared/languages'

const categories = {
  recognitionModel: 'ASR',
  translationModel: 'MT',
  ttsModel: 'TTS',
  ocrModel: 'OCR',
  detectModel: 'detect',
  inpaintModel: 'inpaint',
  pythonComponent: 'inpaint',
} as const satisfies Record<ResourceRecord['kind'], string>

export type Category = typeof categories[keyof typeof categories] | 'LLM'
type Engine = InferenceEngine | 'opencv'
export type PreviewFamily = {
  key: string
  name: string
  category: Category
  records: ResourceRecord[]
  engines: Engine[]
}

export const engineNames: Record<Engine, string> = {
  llama: 'llama.cpp', crisp: 'CrispASR', pytorch: 'PyTorch', onnx: 'ONNX', opencv: 'OpenCV',
}

const familyOrder: Readonly<Record<string, number>> = { hymt3: 0, hymt2: 1, index: 2 }

export function matchingRecords(family: PreviewFamily, language: UiLanguage, query: string) {
  const matches = (value: string) => value.toLowerCase().includes(query)
  if (!query || [localSeriesName(language, family.name), family.category,
    modelWorkspaceText(language, family.category)].some(matches)) return family.records
  return family.records.filter(record => {
    const engine = previewEngine(record)
    return matches(record.name) || matches(record.resourceId) || !!engine && matches(engineNames[engine])
  })
}

export function isLocalDownloadActive(record: ResourceRecord) {
  return (record.state === 'running' || record.state === 'paused' || record.state === 'cancelling')
    && record.phase !== 'remove' && record.phase !== 'cleanup'
}

export function previewEngine(record: ResourceRecord): Engine | undefined {
  if (record.kind === 'pythonComponent') return record.resourceId === 'python-opencv' ? 'opencv' : undefined
  return modelEngines(record)[0] ?? (
    record.kind === 'ocrModel' || record.kind === 'detectModel' || record.kind === 'inpaintModel' ? 'onnx' : undefined
  )
}

export function localModelFamilies(resources: readonly ResourceRecord[]): PreviewFamily[] {
  const families = new Map<string, PreviewFamily>()
  for (const record of resources) {
    const id = record.resourceId
    const engine = previewEngine(record)
    if (!engine) continue
    const family = id.startsWith('hub:') ? 'other' : familyOf(record)
    if (!record.installed && !isLocalDownloadActive(record)
      && (id.startsWith('hub:') || id === 'pp-ocrv5-mobile-onnx')) continue
    const visual = visualSeriesOf(record)
    const ppocrDetector = record.kind === 'detectModel' && record.provider === 'pp-ocrv6'
    const key = ppocrDetector ? 'pp-ocrv6-detector' : visual?.key ?? (family === 'other' ? id : family)
    const existing = families.get(key)
    if (existing) {
      existing.records.push(record)
      if (!existing.engines.includes(engine)) existing.engines.push(engine)
    } else {
      const name = ppocrDetector ? 'PP-OCRv6' : visual?.name ?? (family === 'other' ? visualModelName(record)
        : family === 'qwen35' ? 'Qwen 3.5' : family === 'hymt2' ? 'HY-MT2' : FAMILY_NAMES[family])
      const category = family === 'qwen35' ? 'LLM' : categories[record.kind]
      families.set(key, { key, name, category, records: [record], engines: [engine] })
    }
  }
  return [...families.values()].sort((left, right) =>
    (familyOrder[left.key] ?? Number.MAX_SAFE_INTEGER) - (familyOrder[right.key] ?? Number.MAX_SAFE_INTEGER))
}
