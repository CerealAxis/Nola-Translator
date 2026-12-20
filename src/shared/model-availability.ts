import { astrBotSpeechBinding, astrBotSpeechPreset } from './astrbot-speech-presets'
import { workspaceOcrBinding } from './model-workspace'
import { customCredentialSlot } from './custom-models'
import { cloudModelsOf } from './cloud-models'
import { ALIYUN_LANGUAGES, recognitionLabel, remoteSourceLanguages } from './cloud-config'
import { INDEX_TRANSLATE_LANGUAGES, INDEX_TRANSLATE_MODEL_IDS, INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS } from './index-translate'
import { LANGUAGE_CODES } from './languages'
import type { AvailableGatewayModel, GatewayCapability } from './model-gateway'
import { MIMO_TTS_BINDING, MIMO_TTS_LANGUAGES, MIMO_TTS_NAME, type AppSettings, type CredentialProvider } from './settings'
import { isCloudModelDisabled, isModelEnabled } from './model-policy'
import { ttsCatalogCapabilities } from './tts/catalog'
import { ttsLanguageCompatibility } from './tts/compatibility'
import { mergeTtsCapabilities } from './tts/capability-overrides'
import type { ResourceRecord } from './contracts'
import { configurationOf, needsModelConfiguration, recognitionLanguages } from './model-capabilities'
import { QWEN35_MODEL_IDS } from './qwen35'

export function onDemandLocalModels(settings: AppSettings, resources: readonly ResourceRecord[], kind: GatewayCapability): AvailableGatewayModel[] {
  if (settings.modelGateway.loadMode === 'direct') return []
  const resourceKind = { asr: 'recognitionModel', mt: 'translationModel', tts: 'ttsModel', llm: 'translationModel', ocr: 'ocrModel' }[kind]
  return resources.flatMap(record => {
    const binding = `resource:${record.resourceId}`
    if (!record.installed || record.kind !== resourceKind || !isModelEnabled(settings, kind, binding)) return []
    if (kind === 'llm' && !QWEN35_MODEL_IDS.some(id => id === record.resourceId)) return []
    const capability = configurationOf(record)
    if (needsModelConfiguration(record)) return []
    return [{ binding, name: record.name, kind, origin: 'gateway', free: true,
      sourceLanguages: kind === 'asr' ? recognitionLanguages(record) : kind === 'ocr' ? ['auto', ...record.languages] : capability?.sourceLanguages,
      targetLanguages: kind === 'tts' ? record.resourceId.includes('kokoro') ? ['en'] : record.languages : capability?.targetLanguages,
      images: [...INDEX_TRANSLATE_MODEL_IDS, ...INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS].some(id => id === record.resourceId) }]
  })
}

export function cloudTranslationLanguages(binding: string) {
  const targetLanguages = binding === 'cloud:recognition' ? ALIYUN_LANGUAGES
    : binding === 'cloud:index-translate' ? INDEX_TRANSLATE_LANGUAGES : LANGUAGE_CODES
  return { sourceLanguages: binding === 'cloud:mymemory' ? LANGUAGE_CODES : ['auto', ...targetLanguages], targetLanguages }
}

export function configuredOcrModels(settings: AppSettings, credentials: Readonly<Record<CredentialProvider, boolean>>): AvailableGatewayModel[] {
  return (settings.modelWorkspace?.connections ?? []).flatMap(connection => {
    const binding = workspaceOcrBinding(connection)
    if (!binding || !connection.models[0]?.enabled || !credentials[customCredentialSlot(connection.id)]
      || isCloudModelDisabled(settings, 'ocr', binding)) return []
    return [{ binding, name: connection.name, kind: 'ocr', origin: 'cloud', free: false, sourceLanguages: ['auto', ...LANGUAGE_CODES] }]
  })
}

/** The main process supplies credential presence; this catalog never reads or returns secrets. */
export function buildConfiguredCloudModels(settings: AppSettings, credentials: Readonly<Record<CredentialProvider, boolean>>): Record<GatewayCapability, AvailableGatewayModel[]> {
  const result: Record<GatewayCapability, AvailableGatewayModel[]> = { asr: [], mt: [], tts: [], llm: [], ocr: configuredOcrModels(settings, credentials) }
  if (credentials['mimo-tts'] && isModelEnabled(settings, 'tts', MIMO_TTS_BINDING)) {
    result.tts.push({ binding: MIMO_TTS_BINDING, name: MIMO_TTS_NAME, kind: 'tts', origin: 'cloud', free: false, targetLanguages: MIMO_TTS_LANGUAGES })
  }
  const providers: Record<string, string> = { microsoft: 'Microsoft Translator', google: 'Google Translate', mymemory: 'MyMemory', 'index-translate': 'Index Translate', recognition: 'Aliyun LiveTranslate' }
  const add = (model: AvailableGatewayModel) => {
    if (!isCloudModelDisabled(settings, model.kind, model.binding) && !result[model.kind].some(item => item.binding === model.binding)) result[model.kind].push(model)
  }
  for (const model of configuredBatchSpeechModels(settings, credentials)) if (model.kind === 'tts') add(model)
  for (const model of cloudModelsOf(settings, credentials).filter(item => item.ready)) {
    if (model.profile) {
      const profile = model.profile
      if (!model.translationOnly) add({ binding: `custom:${profile.id}`, name: profile.name, kind: 'llm', origin: 'cloud', free: false,
        images: profile.images === true,
        sourceLanguages: ['auto', ...LANGUAGE_CODES], targetLanguages: LANGUAGE_CODES })
      if (!model.chatOnly) add({ binding: `mt-custom:${profile.id}`, name: profile.name, kind: 'mt', origin: 'cloud', free: false,
        sourceLanguages: ['auto', ...LANGUAGE_CODES], targetLanguages: LANGUAGE_CODES })
      continue
    }
    if (model.kind === 'recognitionModel' && (model.id === 'aliyun' || model.id === 'minimax' || model.id === 'deepseek')) {
      const recognition = { ...settings.recognition, provider: model.id }
      add({ binding: `cloud:${model.id}`, name: recognitionLabel(recognition), kind: 'asr', origin: 'cloud', free: false,
        sourceLanguages: remoteSourceLanguages(recognition) })
      continue
    }
    if (model.id === 'cloud' || model.id === 'recognition') continue
    add({ binding: `cloud:${model.id}`, name: providers[model.id] ?? model.id, kind: 'mt', origin: 'cloud', free: model.free,
      ...cloudTranslationLanguages(`cloud:${model.id}`),
      images: model.id === 'index-translate' })
  }
  return result
}

export function configuredBatchSpeechModels(settings: AppSettings, credentials: Readonly<Record<CredentialProvider, boolean>>): AvailableGatewayModel[] {
  return (settings.modelWorkspace?.connections ?? []).flatMap<AvailableGatewayModel>(connection => {
    if (connection.service === 'doubao-asr' && credentials[customCredentialSlot(connection.id)] && connection.models[0]?.enabled) {
      return [{ binding: 'cloud:doubao-asr', name: connection.name, kind: 'asr', origin: 'cloud', free: false,
        sourceLanguages: ['auto', 'zh', 'en', 'ja', 'id', 'es', 'pt', 'de', 'fr', 'ko', 'tl', 'ms'] }]
    }
    const preset = astrBotSpeechPreset(connection.service)
    if (!preset || (!preset.keyless && !credentials[preset.id === 'mimo' ? 'mimo-tts' : customCredentialSlot(connection.id)])) return []
    return connection.models.flatMap(model => {
      const binding = astrBotSpeechBinding(preset.id, model.profileId)
      if (!model.enabled || (binding === MIMO_TTS_BINDING && !isModelEnabled(settings, 'tts', binding))) return []
      const capability = preset.capability === 'TTS' ? mergeTtsCapabilities(ttsCatalogCapabilities(preset.id, model.id, binding), model.tts?.capabilityOverride) : undefined
      return [{ binding, name: preset.voiceOnly ? connection.name : model.name,
        kind: preset.capability === 'ASR' ? 'asr' : 'tts', origin: 'cloud', free: !!preset.keyless,
        ...(capability ? { targetLanguages: capability.languages.mode === 'unknown' ? [...LANGUAGE_CODES]
          : LANGUAGE_CODES.filter(language => ttsLanguageCompatibility(capability, language) === 'compatible') } : {}) }]
    })
  })
}
