import { configuredBatchSpeechModels } from '../../../shared/model-availability'
import type { AppSettings, CredentialProvider } from '../../../shared/settings'
import type { ResourceRecord } from '../../../shared/contracts'
import { INDEX_TRANSLATE_MODEL_IDS, INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS } from '../../../shared/index-translate'
import type { TranslationKey } from '@/i18n'
import { cloudModelsOf } from '../../../shared/cloud-models'
import type { ModelKind } from './demo-runtime'
import { configurationOf, recognitionLanguages } from '../../../shared/model-capabilities'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { remoteSourceLanguages } from '../../../shared/cloud-config'
import { localChatSettingsOf } from '../../../shared/language-model'
import { workspaceChatConnection } from '../../../shared/model-workspace'
import { QWEN35_MODEL_IDS } from '../../../shared/qwen35'
import type { AvailableModels } from '@/available-models'

const imageTranslationIds = new Set<string>([...INDEX_TRANSLATE_MODEL_IDS, ...INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS])

export interface PlaygroundModel {
  id: string
  name: string
  kind: ModelKind
  contextWindow?: number
  reasoningLevels?: readonly string[]
  images?: boolean
  batchSpeech?: boolean
  sourceLanguages?: readonly string[]
  targetLanguages?: readonly string[]
}

export function playgroundReasoningLevels(model: PlaygroundModel | undefined): readonly string[] {
  return model?.kind === 'llm' ? model.reasoningLevels ?? ['auto', 'low', 'medium', 'high'] : []
}

export function playgroundReasoningEffort(model: PlaygroundModel, requested: string): string {
  const levels = playgroundReasoningLevels(model)
  if (levels.includes(requested)) return requested
  if (model.id.startsWith('resource:') && ['medium', 'high'].includes(requested) && levels.includes('enabled')) return 'enabled'
  return levels[0] ?? 'auto'
}

export function callableModels(catalog: AvailableModels, playground: readonly PlaygroundModel[]): PlaygroundModel[] {
  return (['llm', 'asr', 'mt', 'tts'] as const).flatMap(kind => {
    const configured = catalog[kind].map(model => {
      const known = playground.find(item => item.kind === kind && item.id === model.binding)
      return { ...known, id: model.binding, name: model.name, kind,
        ...(model.sourceLanguages ? { sourceLanguages: model.sourceLanguages } : {}),
        ...(model.targetLanguages ? { targetLanguages: model.targetLanguages } : {}),
        ...(model.images !== undefined ? { images: model.images } : {}) }
    })
    const batch = playground.filter(model => model.kind === kind && model.batchSpeech
      && !configured.some(entry => entry.id === model.id))
    return [...configured, ...batch]
  })
}

/** Mirrors the installed catalog, including saved profiles and configured cloud services. */
export function installedPlaygroundModels(
  resources: readonly ResourceRecord[],
  settings: AppSettings | null,
  credentials: Readonly<Record<CredentialProvider, boolean>>,
  t: (key: TranslationKey) => string,
): PlaygroundModel[] {
  const legacyIndexWeights: Record<string, number> = {
    'index-translate-2b-q4-k-m': 1_312_164_352,
    'index-translate-9b-q4-k-m': 5_780_090_304,
    'index-translate-35b-a3b-q4-k-m': 21_713_462_400,
  }
  const models: PlaygroundModel[] = resources.filter(resource => resource.installed ||
    INDEX_TRANSLATE_MODEL_IDS.includes(resource.resourceId as typeof INDEX_TRANSLATE_MODEL_IDS[number]) &&
    resource.installedBytes >= (legacyIndexWeights[resource.resourceId] ?? Number.MAX_SAFE_INTEGER)).flatMap(resource => {
    if (!['recognitionModel', 'translationModel', 'ttsModel'].includes(resource.kind)) return []
    const configuration = configurationOf(resource)
    const model: PlaygroundModel = {
      id: `resource:${resource.resourceId}`, name: resource.name,
      kind: resource.kind === 'recognitionModel' ? 'asr' : resource.kind === 'ttsModel' ? 'tts' : 'mt',
      images: imageTranslationIds.has(resource.resourceId),
      sourceLanguages: resource.kind === 'recognitionModel' ? recognitionLanguages(resource) : configuration?.sourceLanguages,
      targetLanguages: configuration?.targetLanguages,
    }
    if (resource.kind === 'translationModel' && QWEN35_MODEL_IDS.some(id => id === resource.resourceId)) {
      return [model, { ...model, kind: 'llm' as const, ...localChatSettingsOf(settings?.modelWorkspace, resource.resourceId) }]
    }
    return [model]
  })
  const names = {
    cloud: t('modelsSettingsUi.cloudService'), microsoft: t('settings.providerMicrosoft'),
    mymemory: t('settings.providerMyMemory'), google: t('settings.providerGoogle'),
    'index-translate': t('settings.providerIndexTranslate'), aliyun: t('modelsSettingsUi.aliyunAsr'),
    minimax: t('settings.providerMiniMax'), deepseek: 'DeepSeek ASR', recognition: t('settings.providerRecognitionTranslation'),
  }
  for (const model of cloudModelsOf(settings, credentials).filter(model => model.id !== 'recognition' && (model.ready || model.profile))) {
    const { profile } = model
    if (profile) {
      const workspace = workspaceChatConnection(settings?.modelWorkspace, profile.id)
      const levels = workspace?.models.find(entry => entry.profileId === profile.id)?.llm?.reasoningLevels
      if (!model.translationOnly) models.push({ id: model.id, name: profile.name, kind: 'llm',
        reasoningLevels: levels && [...new Set(levels.map(level => level.trim()).filter(Boolean))] })
      if (!model.chatOnly) models.push({ id: `mt-custom:${profile.id}`, name: profile.name, kind: 'mt',
        sourceLanguages: ['auto', ...LANGUAGE_CODES], targetLanguages: LANGUAGE_CODES })
    } else if (model.id in names) {
      models.push({ id: `cloud:${model.id}`, name: names[model.id as keyof typeof names],
        kind: model.kind === 'recognitionModel' ? 'asr' : 'mt', images: model.id === 'index-translate',
        sourceLanguages: model.kind === 'recognitionModel' && settings && (model.id === 'aliyun' || model.id === 'minimax' || model.id === 'deepseek')
          ? remoteSourceLanguages({ ...settings.recognition, provider: model.id }) : ['auto', ...LANGUAGE_CODES], targetLanguages: LANGUAGE_CODES })
    }
  }
  if (settings) for (const model of configuredBatchSpeechModels(settings, credentials)) {
    if (model.kind === 'asr' || model.kind === 'tts') models.push({ id: model.binding, name: model.name, kind: model.kind, batchSpeech: true,
      sourceLanguages: model.sourceLanguages, targetLanguages: model.targetLanguages })
  }
  const order: ModelKind[] = ['llm', 'asr', 'mt', 'tts']
  return models.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
}
