import { configurationOf, recognitionLanguages, supportsTranslation, translationLanguages } from '../shared/model-capabilities'
import { stores, useStore } from '@/store'
import { DEFAULT_SETTINGS } from '@/bridge'
import { gatewayAvailabilityIssue, resolveModelBinding, useAvailableModels, useGatewaySnapshot } from './available-models'
import { remoteSourceLanguages } from '../shared/cloud-config'
import { bindingIsLocal, needsPreloadedModel } from '../shared/model-gateway'
import { followGatewayBinding, sceneModelBinding } from '../shared/model-policy'
import { cloudTranslationLanguages } from '../shared/model-availability'
import type { AvailableModel } from './available-models'
import type { ResourceRecord } from '../shared/contracts'
import { normalizeLanguage } from '../shared/languages'

export interface ModelChoice { value: string; label: string; isDisabled: boolean }
type LanguageModel = Pick<AvailableModel, 'sourceLanguages' | 'targetLanguages'>

export function modelSupportsTranslation(model: LanguageModel | undefined, resource: ResourceRecord | undefined, source: string, target: string): boolean {
  if (target === 'none') return true
  if (resource) return supportsTranslation(resource, source, target)
  return !!model && (model.sourceLanguages === undefined || model.sourceLanguages.map(normalizeLanguage).includes(normalizeLanguage(source)))
    && !!model.targetLanguages?.map(normalizeLanguage).includes(normalizeLanguage(target))
}

export function intersectLanguages(languages: readonly string[], supported?: readonly string[]): string[] {
  const codes = [...new Set(languages.map(normalizeLanguage))]
  if (!supported) return codes
  const allowed = new Set(supported.map(normalizeLanguage))
  return codes.filter(code => allowed.has(code))
}

export function modelTranslationLanguages(model: LanguageModel | undefined, resource: ResourceRecord | undefined, source: string) {
  return resource ? translationLanguages(resource, source).filter(code => code !== 'none')
    : intersectLanguages((model?.targetLanguages ?? []).filter(code => code !== 'none' && modelSupportsTranslation(model, undefined, source, code)))
}

// A gateway binding supplies the model even before the runtime lists it as ready.
export function gatewayTranslationLanguages(binding: string, resource?: ResourceRecord): LanguageModel | undefined {
  if (!binding) return
  if (!bindingIsLocal(binding)) return cloudTranslationLanguages(binding)
  const config = configurationOf(resource)
  return config?.slot === 'translation' ? config : undefined
}

export function useScreenLanguageModels({ source, binding, needsOcr = true }: { source: string; binding?: string; needsOcr?: boolean }) {
  const gateway = useGatewaySnapshot()
  const catalog = useAvailableModels()
  const resources = useStore(stores.models, state => state.resources)
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const mtBinding = binding ?? followGatewayBinding(settings, 'mt')
  const translation = resources.find(resource => `resource:${resource.resourceId}` === mtBinding)
  const translator = mtBinding === 'cloud:recognition' ? undefined : binding === undefined
    ? gatewayTranslationLanguages(mtBinding, translation) : catalog.mt.find(model => model.binding === mtBinding)
  const ocrBinding = followGatewayBinding(settings, 'ocr')
  const ocrResource = resources.find(resource => resource.kind === 'ocrModel' && `resource:${resource.resourceId}` === ocrBinding)
  const ocrCodes = ocrResource?.languages.length ? ['auto', ...ocrResource.languages]
    : gateway?.availableModels?.ocr?.find(model => model.binding === ocrBinding)?.sourceLanguages ?? []
  const translationSources = configurationOf(translation)?.sourceLanguages ?? translator?.sourceLanguages
  const targetsFor = (from: string) => modelTranslationLanguages(translator, translation, from)
  const sourceLanguages = intersectLanguages(needsOcr ? ocrCodes : translationSources ?? [], translationSources)
    .filter(code => targetsFor(code).length > 0)
  const needsGateway = binding !== undefined && needsPreloadedModel(settings.modelGateway, mtBinding)
  const unavailable = (needsGateway ? gatewayAvailabilityIssue(gateway) : undefined) ?? (
    !translator || needsOcr && !ocrCodes.length ? 'models' : !sourceLanguages.length ? 'pair' : undefined)
  const requiredModels = [
    ...(!translator && (!mtBinding || bindingIsLocal(mtBinding)) ? ['MT'] : []),
    ...(needsOcr && !ocrCodes.length ? ['OCR'] : []),
  ]
  return { mtBinding, sourceLanguages, targetLanguages: targetsFor(source), targetsFor, unavailable, requiredModels } as const
}

export function useModelOptions(recognitionId?: string, translationId?: string, source?: string, target?: string) {
  const gateway = useGatewaySnapshot()
  const catalog = useAvailableModels()
  const resources = useStore(stores.models, state => state.resources)
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const asrBinding = recognitionId ?? resolveModelBinding('asr', sceneModelBinding(settings, 'asr'), catalog.asr).binding
  const mtBinding = translationId ?? resolveModelBinding('mt', sceneModelBinding(settings, 'mt'), catalog.mt).binding
  const recognitionProvider = asrBinding.startsWith('cloud:') ? asrBinding.slice(6) as 'aliyun' | 'minimax' | 'deepseek' : 'local'
  const remote = recognitionProvider !== 'local'
  const recognition = remote ? undefined : resources.find(model => `resource:${model.resourceId}` === asrBinding)
  const translation = resources.find(model => `resource:${model.resourceId}` === mtBinding)
  const sourceLanguage = source ?? settings.recognition.sourceLanguage
  const targetLanguage = target ?? settings.translation.targetLanguage
  const selectedAsr = recognitionId === undefined ? catalog.asr.find(model => model.binding === asrBinding) : undefined
  const selectedMt = translationId === undefined ? catalog.mt.find(model => model.binding === mtBinding)
    : gatewayTranslationLanguages(mtBinding, translation)
  const recognitionSourceLanguages = selectedAsr?.sourceLanguages ?? (remote
    ? remoteSourceLanguages({ ...settings.recognition, provider: recognitionProvider }) : recognitionLanguages(recognition))
  const hasAsr = recognitionId === undefined ? !!selectedAsr : !!asrBinding && recognitionSourceLanguages.length > 0
  const translationSourceLanguages = selectedMt?.sourceLanguages ?? configurationOf(translation)?.sourceLanguages ?? []
  const sourceLanguages = intersectLanguages(recognitionSourceLanguages,
    targetLanguage === 'none' ? undefined : selectedMt?.sourceLanguages ?? configurationOf(translation)?.sourceLanguages)
  const targetLanguages = ['none', ...(selectedMt ? modelTranslationLanguages(selectedMt, translation, sourceLanguage) : [])]
  const needsMt = targetLanguage !== 'none'
  const localRequired = recognitionId === undefined && needsPreloadedModel(settings.modelGateway, asrBinding)
    || translationId === undefined && needsMt && needsPreloadedModel(settings.modelGateway, mtBinding)
  const languageUnavailable: ReturnType<typeof gatewayAvailabilityIssue> | 'models' | 'pair' = (localRequired ? gatewayAvailabilityIssue(gateway) : undefined) ?? (
    !hasAsr || needsMt && !selectedMt ? 'models' : !sourceLanguages.length ? 'pair' : undefined)
  return {
    recognition, translation, recognitionProvider,
    translationAvailable: !!selectedMt || !!configurationOf(translation),
    sourceLanguages, recognitionSourceLanguages,
    languageUnavailable,
    requiredModels: [
      ...(!hasAsr && (!asrBinding || bindingIsLocal(asrBinding)) ? ['ASR'] : []),
      ...(targetLanguage !== 'none' && !selectedMt && (!mtBinding || bindingIsLocal(mtBinding)) ? ['MT'] : []),
    ],
    supportsTranslation: (from: string, to: string) => modelSupportsTranslation(selectedMt, translation, from, to),
    translationSourceLanguages,
    translationTargetLanguages: selectedMt?.targetLanguages ?? configurationOf(translation)?.targetLanguages ?? [],
    targetLanguages,
    localRecognitionModels: catalog.asr.filter(model => model.origin === 'gateway').map(model => ({ value: model.binding.slice(9), label: model.name, isDisabled: false })),
    recognitionModels: catalog.asr.map(model => ({ value: model.binding.startsWith('resource:') ? model.binding.slice(9) : model.binding, label: model.name, isDisabled: false })),
    translationModels: catalog.mt.filter(model => model.origin === 'gateway').map(model => ({
      value: model.binding.slice(9), label: model.name,
      isDisabled: !modelSupportsTranslation(model, resources.find(resource => `resource:${resource.resourceId}` === model.binding), sourceLanguage, targetLanguage),
    })),
    translationCompatible: modelSupportsTranslation(selectedMt, translation, sourceLanguage, targetLanguage),
    configured: remote || !!configurationOf(recognition),
  }
}
