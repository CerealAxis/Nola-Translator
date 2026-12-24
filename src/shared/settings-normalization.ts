import { computeSettingsSchema, DEFAULT_COMPUTE_SETTINGS } from './compute'

import { DEFAULT_SETTINGS, mergeAppearance, RECOGNITION_MODEL_IDS, restoreSavedDesktopTheme, SOURCE_LANGUAGE_OPTIONS, TARGET_LANGUAGE_OPTIONS, TRANSLATION_PROVIDERS, type AppSettings, type AppSettingsPatch } from './settings'
import { findGithubProxyNode, GITHUB_PROXY_AUTO, GITHUB_PROXY_OFF } from './github-proxies'
import { findPypiMirrorNode, findPytorchWheelMirrorNode, PYPI_MIRROR_AUTO, PYPI_MIRROR_OFF, PYTORCH_WHEEL_MIRROR_AUTO, PYTORCH_WHEEL_MIRROR_OFF } from './pypi-mirrors'
import { ALIYUN_RECOGNITION_MODELS, MINIMAX_RECOGNITION_MODELS, RECOGNITION_PROVIDERS } from './settings'
import { remoteSourceLanguages, supportsRecognitionNativeTranslation } from './cloud-config'
import { desktopAppearanceSchema, settingsPatchSchema } from './settings-schema'
import { customModelSchema, customModelsOf, synchronizeCustomModel } from './custom-models'
import { LANGUAGE_CODES } from './languages'
import { mergeModelPolicy, modelPolicyOf, modelPolicySchema } from './model-policy'
import { assistantSchema } from './voice-assistant'
import { meetingModeSettingsSchema } from './meeting-mode'
import { migrateTtsSettings } from './tts/settings-migration'
import { storagePolicyShape } from './desktop-data'
import { isDirectTranslator } from './live-translation'

// Store-internal patches may also touch fields the IPC schema exposes only through their own channels.
export type StorePatch = AppSettingsPatch & { modelStoragePath?: string; version?: 3; browserConnection?: { enabled: boolean } }

export class SettingsVersionError extends Error {}

const RETIRED_M2M100_ID = 'm2m100-418m'
const RETIRED_M2M100_BINDING = `resource:${RETIRED_M2M100_ID}`
const DEFAULT_TRANSLATION_BINDING = `resource:${DEFAULT_SETTINGS.translation.localModelId}`
const RETIRED_M2M100_POLICY_KEY = `mt:${RETIRED_M2M100_BINDING}`
const DEFAULT_TRANSLATION_POLICY_KEY = `mt:${DEFAULT_TRANSLATION_BINDING}`
const RETIRED_LOCAL_MODELS = {
  asr: ['qwen3-asr-0.6b-gguf-q2-k', 'qwen3-asr-0.6b-gguf-q3-k-s'],
  tts: [
    'tts-piper-crisp-de-de-thorsten-emotional-medium', 'tts-piper-crisp-de-de-mls-medium',
    'tts-piper-crisp-en-us-libritts-r-medium', 'tts-piper-crisp-de-de-thorsten-high',
  ],
} as const

function realtimeSettings(value: unknown): NonNullable<AppSettings['realtime']> {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const { s2sModel, desktopS2sModel, virtualInputDeviceId, latencyDetection: _latencyDetection, ...other } = source
  return {
    ...other,
    captionsEnabled: source.captionsEnabled === false ? false : undefined,
    outputMode: ['source', 'translation', 'speech'].includes(source.outputMode as string) ? source.outputMode as 'source' | 'translation' | 'speech' : 'translation',
    speechOutputDeviceId: typeof source.speechOutputDeviceId === 'string' && source.speechOutputDeviceId.length <= 512 ? source.speechOutputDeviceId : '',
    virtualInputDeviceId: typeof virtualInputDeviceId === 'string' && virtualInputDeviceId.length <= 512 ? virtualInputDeviceId : '',
    ...(desktopS2sModel === null || typeof desktopS2sModel === 'string' && isDirectTranslator(desktopS2sModel)
      ? { desktopS2sModel } : {}),
    ...(s2sModel === null || s2sModel === 'qwen3.5-livetranslate-flash-realtime' || s2sModel === 'qwen3.8-livetranslate-flash-realtime'
      ? { s2sModel }
      : {}),
  }
}

/** Must be a dropdown entry; anything else falls back to auto-detect. */
function sanitizeSourceLanguage(value: unknown): string {
  return typeof value === 'string' && (SOURCE_LANGUAGE_OPTIONS as readonly string[]).includes(value)
    ? value
    : DEFAULT_SETTINGS.recognition.sourceLanguage
}

/** Any non-empty id up to 256 characters is accepted; the installed local models are not a fixed set. */
function sanitizeLocalModelId(value: unknown): string {
  if (value === RETIRED_M2M100_ID) return DEFAULT_SETTINGS.translation.localModelId
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    ? value
    : DEFAULT_SETTINGS.translation.localModelId
}

function replaceRetiredTranslationBinding(value: string | undefined): string | undefined {
  return value === RETIRED_M2M100_ID || value === RETIRED_M2M100_BINDING
    ? DEFAULT_TRANSLATION_BINDING
    : value
}

/** v1.2.3 exposed M2M100; keep its saved slots usable without restoring the retired model. */
function migrateRetiredTranslationModel(settings: AppSettings): void {
  settings.translation.localModelId = sanitizeLocalModelId(settings.translation.localModelId)
  settings.modelGateway.mtModel = replaceRetiredTranslationBinding(settings.modelGateway.mtModel)
  settings.modelGateway.mtFallbackModel = replaceRetiredTranslationBinding(settings.modelGateway.mtFallbackModel)

  const policy = modelPolicyOf(settings)
  const defaultWasRetired = policy.defaults.mt === RETIRED_M2M100_BINDING
  const selectionWasRetired = policy.selections.mt === RETIRED_M2M100_BINDING
  if (defaultWasRetired) policy.defaults.mt = DEFAULT_TRANSLATION_BINDING
  if (selectionWasRetired) policy.selections.mt = DEFAULT_TRANSLATION_BINDING
  const retiredEnabled = policy.enabled[RETIRED_M2M100_POLICY_KEY]
  delete policy.enabled[RETIRED_M2M100_POLICY_KEY]
  if (defaultWasRetired || selectionWasRetired) policy.enabled[DEFAULT_TRANSLATION_POLICY_KEY] = true
  else if (retiredEnabled !== undefined && policy.enabled[DEFAULT_TRANSLATION_POLICY_KEY] === undefined) {
    policy.enabled[DEFAULT_TRANSLATION_POLICY_KEY] = retiredEnabled
  }
  settings.modelPolicy = policy
  if (settings.modelWorkspace?.managedBindings?.includes(RETIRED_M2M100_POLICY_KEY)) {
    settings.modelWorkspace.managedBindings = settings.modelWorkspace.managedBindings.filter(key => key !== RETIRED_M2M100_POLICY_KEY)
  }
}

function migrateRetiredLocalModels(settings: AppSettings): void {
  const kinds = ['asr', 'tts'] as const
  const retired = (kind: typeof kinds[number], binding: string | undefined) =>
    RETIRED_LOCAL_MODELS[kind].some(id => binding === id || binding === `resource:${id}`)
  if (retired('asr', settings.recognition.modelId)) {
    settings.recognition.modelId = DEFAULT_SETTINGS.recognition.modelId
  }
  if (retired('tts', settings.synthesis.modelId)) {
    settings.synthesis = { ...DEFAULT_SETTINGS.synthesis, voiceRef: { kind: 'engine-default' } }
  }
  const gateway = settings.modelGateway
  const policy = modelPolicyOf(settings)
  for (const kind of kinds) {
    const model = `${kind}Model` as const
    if (retired(kind, gateway[model])) gateway[model] = ''
    if (gateway.externalModels && retired(kind, gateway.externalModels[kind])) {
      gateway.externalModels = { ...gateway.externalModels, [kind]: '' }
    }
    if (retired(kind, policy.defaults[kind])) delete policy.defaults[kind]
    if (retired(kind, policy.selections[kind])) delete policy.selections[kind]
    for (const id of RETIRED_LOCAL_MODELS[kind]) delete policy.enabled[`${kind}:resource:${id}`]
  }
  settings.modelPolicy = policy
  const workspace = settings.modelWorkspace
  if (workspace?.managedBindings) {
    settings.modelWorkspace = {
      ...workspace,
      managedBindings: workspace.managedBindings.filter(key => !kinds.some(kind =>
        key.startsWith(`${kind}:`) && retired(kind, key.slice(4)))),
    }
  }
}

function migrateDefaultOpenAITranslationModel(settings: AppSettings): void {
  const { translation } = settings
  const primary = translation.cloudName || translation.customModelId ? undefined : translation
  for (const config of [primary, translation.fallback]) {
    if (config?.cloudModel === 'gpt-4.1-mini' &&
      config.cloudEndpoint === DEFAULT_SETTINGS.translation.cloudEndpoint &&
      (config.cloudApiFormat === 'chat-completions' || config.cloudApiFormat === 'chat-responses')) {
      config.cloudModel = DEFAULT_SETTINGS.translation.cloudModel
    }
  }
}

/**
 * A closed two-value union, so an unknown value cannot survive: the extension branches on it to
 * decide between a tab capture and a desktop capture. Falls back the same way on both the load and
 * the write path, so a hand-edited file cannot leave the dropdown showing a source that no longer exists.
 */
function sanitizeVideoCaptionAudioSource(value: unknown): 'tab' | 'system' {
  return value === 'system' ? 'system' : 'tab'
}

/** A device id is a display-device string from `listDevices()`; anything else means "no device chosen". */
function sanitizeVideoCaptionDeviceId(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && value !== 'defaultOutput' ? value : undefined
}

/** Old installations default to local recognition; malformed connection fields never survive reload. */
function sanitizeCloudSettings(settings: AppSettings): void {
  // Older DeepL connections had a credential slot but no translation binding.
  for (const connection of settings.modelWorkspace?.connections ?? []) {
    const model = connection.models[0]
    if (connection.service !== 'deepl' || !model || model.profileId) continue
    const profiles = customModelsOf(settings.translation)
    if (profiles.length >= 100 || profiles.some(item => item.id === connection.id)) continue
    const profile = customModelSchema.safeParse({
      id: connection.id, name: connection.name, model: model.id, endpoint: connection.endpoint, apiFormat: 'chat-completions',
      contextWindow: DEFAULT_SETTINGS.translation.cloudContextWindow, maxOutputTokens: DEFAULT_SETTINGS.translation.cloudMaxOutputTokens,
      languages: [...LANGUAGE_CODES],
    })
    if (!profile.success) continue
    model.profileId = connection.id
    settings.translation.customModels = [...profiles, profile.data]
  }
  const models = settings.translation.customModels
  if (models !== undefined) settings.translation.customModels = Array.isArray(models)
    ? [...new Map(models.flatMap(stored => {
      const parsed = customModelSchema.safeParse(stored)
      if (!parsed.success) return []
      const model = { ...parsed.data, languages: [...LANGUAGE_CODES], sourceLanguages: [...SOURCE_LANGUAGE_OPTIONS] }
      return [[model.id, model] as const]
    })).values()].slice(0, 100)
    : []
  if (settings.translation.customModelId && !settings.translation.customModels?.some(model => model.id === settings.translation.customModelId)) settings.translation.customModelId = ''
  if (settings.translation.cloudLanguages !== undefined) {
    settings.translation.cloudLanguages = [...LANGUAGE_CODES]
  }
  if (settings.translation.cloudSourceLanguages !== undefined) {
    settings.translation.cloudSourceLanguages = [...SOURCE_LANGUAGE_OPTIONS]
  }
  settings.translation = synchronizeCustomModel(settings.translation)
  const recognition = settings.recognition
  recognition.provider = RECOGNITION_PROVIDERS.includes(recognition.provider ?? 'local') ? recognition.provider ?? 'local' : 'local'
  for (const [key, fallback, min, max] of [['max_segment_ms', 10000, 3000, 30000], ['silence_end_ms', 800, 300, 2000]] as const) {
    const value = recognition[key]
    recognition[key] = typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback
  }
  recognition.aliyunRegion = recognition.aliyunRegion === 'ap-southeast-1' ? 'ap-southeast-1' : 'cn-beijing'
  recognition.aliyunModel = ALIYUN_RECOGNITION_MODELS.includes(recognition.aliyunModel ?? ALIYUN_RECOGNITION_MODELS[0]) ? recognition.aliyunModel ?? ALIYUN_RECOGNITION_MODELS[0] : ALIYUN_RECOGNITION_MODELS[0]
  const bounded = (value: unknown, fallback: string, max: number) => typeof value === 'string' && value.length <= max ? value : fallback
  recognition.aliyunWorkspaceId = bounded(recognition.aliyunWorkspaceId, '', 128)
  recognition.minimaxEndpoint = bounded(recognition.minimaxEndpoint, DEFAULT_SETTINGS.recognition.minimaxEndpoint ?? '', 2048)
  recognition.minimaxModel = MINIMAX_RECOGNITION_MODELS.includes(recognition.minimaxModel ?? MINIMAX_RECOGNITION_MODELS[0]) ? recognition.minimaxModel ?? MINIMAX_RECOGNITION_MODELS[0] : MINIMAX_RECOGNITION_MODELS[0]
  settings.translation.mymemoryEndpoint = bounded(settings.translation.mymemoryEndpoint, DEFAULT_SETTINGS.translation.mymemoryEndpoint ?? '', 2048)
  settings.translation.mymemoryEmail = bounded(settings.translation.mymemoryEmail, '', 320)
  // A provider whose remote connection was just selected cannot hold a source language its
  // language table does not carry, so the saved choice falls back to detection rather than
  // reaching the engine as an unsupported code.
  if (recognition.provider !== 'local' && !remoteSourceLanguages(recognition).includes(recognition.sourceLanguage)) recognition.sourceLanguage = 'auto'
  // `translation.provider: 'recognition'` reuses one provider's socket; for the others it would
  // leave the target language untranslated, so it falls back rather than silently producing
  // source-only captions.
  if (!supportsRecognitionNativeTranslation(recognition) && settings.translation.provider === 'recognition') settings.translation.provider = 'mymemory'
  settings.translation.fallback ??= structuredClone(DEFAULT_SETTINGS.translation.fallback)
  const fallback = settings.translation.fallback
  if (!['disabled', 'local', 'cloud', 'microsoft', 'mymemory', 'google', 'index-translate'].includes(fallback.provider)) fallback.provider = 'disabled'
  // Fixed services own one connection slot; compatible cloud endpoints can each select a model.
  if (fallback.provider !== 'disabled' && fallback.provider !== 'cloud' && fallback.provider === settings.translation.provider) fallback.provider = 'disabled'
  fallback.mymemoryEndpoint = bounded(fallback.mymemoryEndpoint, DEFAULT_SETTINGS.translation.fallback.mymemoryEndpoint, 2048)
  fallback.mymemoryEmail = bounded(fallback.mymemoryEmail, '', 320)
  fallback.microsoftEndpoint = bounded(fallback.microsoftEndpoint, DEFAULT_SETTINGS.translation.fallback.microsoftEndpoint, 2048)
  fallback.microsoftRegion = bounded(fallback.microsoftRegion, '', 128)
  fallback.cloudEndpoint = bounded(fallback.cloudEndpoint, DEFAULT_SETTINGS.translation.fallback.cloudEndpoint, 2048)
  fallback.cloudModel = bounded(fallback.cloudModel, DEFAULT_SETTINGS.translation.fallback.cloudModel, 256)
}

function sanitizeTargetLanguage(value: unknown): string {
  return typeof value === 'string' && (TARGET_LANGUAGE_OPTIONS as readonly string[]).includes(value)
    ? value : DEFAULT_SETTINGS.translation.targetLanguage
}

function normalizeGithubAccelerate(raw: Partial<AppSettings['network']> | undefined) {
  const value = raw?.githubAccelerateUrl
  return { githubAccelerateUrl: raw?.useGithubAccelerate === false ? GITHUB_PROXY_OFF
    : typeof value === 'string' ? findGithubProxyNode(value.trim()) ?? GITHUB_PROXY_AUTO : GITHUB_PROXY_AUTO }
}

export function normalizeSettings(input: unknown, isAbsolute: (path: string) => boolean): AppSettings {
  if (input == null) {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.modelPolicy = modelPolicyOf(settings)
    return settings
  }
  const raw = input as Partial<AppSettings> & {
    version?: unknown
    realtime?: unknown
    appearance?: Partial<AppSettings['appearance']> & { liquidGlass?: unknown }
    overlay?: Partial<AppSettings['overlay']> & {
      fontFamily?: unknown
    }
  }
  if (typeof raw.version === 'number' && raw.version > 3) throw new SettingsVersionError('Settings require a newer Nola version')
  const rawTranslation = { ...(raw.translation ?? {}) }
  const realtime = realtimeSettings(raw.realtime)
  const aliyunModel = raw.recognition?.aliyunModel
  const knownLiveTranslate = aliyunModel === 'qwen3.8-livetranslate-flash-realtime'
    || aliyunModel === 'qwen3.5-livetranslate-flash-realtime'
  if (raw.realtime?.s2sModel === undefined && raw.recognition?.provider === 'aliyun' &&
    (knownLiveTranslate || aliyunModel === undefined) && realtime.outputMode !== 'source' &&
    (realtime.outputMode === 'speech' || rawTranslation.provider === 'recognition')) {
    realtime.s2sModel = aliyunModel ?? 'qwen3.8-livetranslate-flash-realtime'
  }
  const rawOverlay = { ...(raw.overlay ?? {}) }
  delete rawOverlay.fontFamily
  const settings: AppSettings = {
    ...structuredClone(DEFAULT_SETTINGS),
    ...raw,
    version: 3,
    onboardingStatus: settingsPatchSchema.shape.onboardingStatus.safeParse(raw.onboardingStatus).data,
    realtime,
    voiceAssistant: assistantSchema.safeParse(raw.voiceAssistant).data,
    meetingMode: meetingModeSettingsSchema.safeParse(raw.meetingMode).data,
    modelPolicy: raw.modelPolicy === undefined ? undefined : (modelPolicySchema.safeParse(raw.modelPolicy).data ?? { enabled: {}, defaults: {}, selections: {} }),
    modelWorkspace: settingsPatchSchema.safeParse({ modelWorkspace: raw.modelWorkspace }).data?.modelWorkspace,
    closeBehavior: raw.closeBehavior === 'quit' ? 'quit' : 'tray',
    synthesis: {
      ...DEFAULT_SETTINGS.synthesis,
      ...(settingsPatchSchema.safeParse({ synthesis: raw.synthesis }).data?.synthesis ?? {}),
    },
    modelGateway: {
      ...DEFAULT_SETTINGS.modelGateway,
      ...(settingsPatchSchema.safeParse({ modelGateway: raw.modelGateway }).data?.modelGateway ?? {}),
    },
    uiLanguage: typeof raw.uiLanguage === 'string' && ['auto', 'zh-CN', 'zh-TW', 'zh-HK', 'ko', 'ja', 'en'].includes(raw.uiLanguage)
      ? raw.uiLanguage as AppSettings['uiLanguage']
      : DEFAULT_SETTINGS.uiLanguage,
    modelStoragePath: typeof raw.modelStoragePath === 'string' && isAbsolute(raw.modelStoragePath) ? raw.modelStoragePath : '',
    network: {
      ...DEFAULT_SETTINGS.network,
      ...(raw.network ?? {}),
      pypiMirrorUrl: raw.network?.usePypiMirror === false && raw.network.pypiMirrorUrl !== PYPI_MIRROR_OFF
        ? PYPI_MIRROR_OFF
        : typeof raw.network?.pypiMirrorUrl === 'string'
          ? findPypiMirrorNode(raw.network.pypiMirrorUrl) ?? PYPI_MIRROR_AUTO
          : PYPI_MIRROR_AUTO,
      pytorchWheelMirrorUrl: raw.network?.usePypiMirror === false && raw.network.pypiMirrorUrl !== PYPI_MIRROR_OFF
        ? PYTORCH_WHEEL_MIRROR_OFF
        : typeof raw.network?.pytorchWheelMirrorUrl === 'string'
          ? findPytorchWheelMirrorNode(raw.network.pytorchWheelMirrorUrl) ?? PYTORCH_WHEEL_MIRROR_AUTO
          : PYTORCH_WHEEL_MIRROR_AUTO,
      ...normalizeGithubAccelerate(raw.network),
    },
    recognition: { ...DEFAULT_SETTINGS.recognition, ...(raw.recognition ?? {}) },
    recording: { ...DEFAULT_SETTINGS.recording, ...(raw.recording ?? {}) },
    storagePolicy: {
      cacheLimitGb: storagePolicyShape.cacheLimitGb.safeParse(raw.storagePolicy?.cacheLimitGb).data
        ?? DEFAULT_SETTINGS.storagePolicy.cacheLimitGb,
      cacheDays: storagePolicyShape.cacheDays.safeParse(raw.storagePolicy?.cacheDays).data
        ?? DEFAULT_SETTINGS.storagePolicy.cacheDays,
      logLaunches: storagePolicyShape.logLaunches.safeParse(raw.storagePolicy?.logLaunches).data
        ?? DEFAULT_SETTINGS.storagePolicy.logLaunches,
    },
    appearance: restoreSavedDesktopTheme({
      ...DEFAULT_SETTINGS.appearance,
      ...(typeof raw.appearance?.liquidGlass === 'boolean'
        ? { glass: raw.appearance.liquidGlass ? 'standard' : 'off' }
        : {}),
      ...Object.fromEntries(Object.entries(desktopAppearanceSchema.shape).flatMap(([key, schema]) => {
        const result = schema.safeParse(raw.appearance?.[key as keyof AppSettings['appearance']])
        return result.success ? [[key, result.data]] : []
      })),
    }),
    videoShortcuts: {
      ...DEFAULT_SETTINGS.videoShortcuts,
      ...settingsPatchSchema.safeParse({ videoShortcuts: raw.videoShortcuts }).data?.videoShortcuts,
    },
    comicShortcuts: {
      ...DEFAULT_SETTINGS.comicShortcuts,
      ...(settingsPatchSchema.safeParse({ comicShortcuts: raw.comicShortcuts }).data?.comicShortcuts ?? {}),
    },
    browserConnection: {
      enabled: typeof raw.browserConnection?.enabled === 'boolean'
        ? raw.browserConnection.enabled
        : DEFAULT_SETTINGS.browserConnection.enabled,
    },
    compute: computeSettingsSchema.safeParse(raw.compute ?? {}).data ?? { ...DEFAULT_COMPUTE_SETTINGS },
    overlay: { ...DEFAULT_SETTINGS.overlay, ...rawOverlay },
    // Video-session capture remains run-scoped; browser caption appearance is a saved preference.
    videoCaptions: structuredClone(DEFAULT_SETTINGS.videoCaptions),
    browserCaptions: {
      ...DEFAULT_SETTINGS.browserCaptions,
      ...(settingsPatchSchema.safeParse({ browserCaptions: raw.browserCaptions }).data?.browserCaptions ?? {}),
    },
    translation: {
      ...DEFAULT_SETTINGS.translation,
      ...rawTranslation,
      fallback: { ...DEFAULT_SETTINGS.translation.fallback, ...(rawTranslation.fallback ?? {}) },
      translateIntermediate: typeof rawTranslation.translateIntermediate === 'boolean'
        ? rawTranslation.translateIntermediate
        : DEFAULT_SETTINGS.translation.translateIntermediate,
      intermediateTranslationIntervalMs: typeof rawTranslation.intermediateTranslationIntervalMs === 'number'
        ? Math.max(0, Math.min(2000, Math.round(rawTranslation.intermediateTranslationIntervalMs)))
        : DEFAULT_SETTINGS.translation.intermediateTranslationIntervalMs,
    },
  }
  if (!RECOGNITION_MODEL_IDS.some(id => id === settings.recognition.modelId) && !settings.recognition.modelId.startsWith('hub:')) {
    settings.recognition = { ...settings.recognition, modelId: 'qwen3-asr-1.7b-hf' }
  }
  settings.recognition = {
    ...settings.recognition,
    sourceLanguage: sanitizeSourceLanguage(settings.recognition.sourceLanguage),
  }
  settings.translation.targetLanguage = sanitizeTargetLanguage(
    settings.translation.targetLanguage,
  )
  if (!TRANSLATION_PROVIDERS.includes(settings.translation.provider)) {
    settings.translation.provider = 'local'
  }
  settings.translation.localModelId = sanitizeLocalModelId(
    settings.translation.localModelId,
  )
  sanitizeCloudSettings(settings)
  migrateTtsSettings(settings)
  migrateDefaultOpenAITranslationModel(settings)
  migrateRetiredTranslationModel(settings)
  migrateRetiredLocalModels(settings)
  settings.modelPolicy = modelPolicyOf(settings)
  return settings
}

export function applySettingsPatch(current: AppSettings, patch: StorePatch): AppSettings {
  const next: AppSettings = {
    ...current,
    ...patch,
    modelPolicy: mergeModelPolicy(current, patch.modelPolicy),
    version: 3,
    realtime: realtimeSettings({ ...current.realtime, ...patch.realtime }),
    synthesis: { ...current.synthesis, ...patch.synthesis },
    modelGateway: { ...current.modelGateway, ...patch.modelGateway,
      ...(patch.modelGateway?.concurrency ? { concurrency: { ...current.modelGateway.concurrency, ...patch.modelGateway.concurrency } } : {}) },
    recognition: { ...current.recognition, ...(patch.recognition ?? {}) },
    recording: { ...current.recording, ...(patch.recording ?? {}) },
    storagePolicy: { ...current.storagePolicy, ...patch.storagePolicy },
    appearance: mergeAppearance(current.appearance, patch.appearance),
    videoShortcuts: { ...current.videoShortcuts, ...patch.videoShortcuts },
    comicShortcuts: { ...current.comicShortcuts, ...(patch.comicShortcuts ?? {}) },
    overlay: { ...current.overlay, ...(patch.overlay ?? {}) },
    videoCaptions: { ...current.videoCaptions, ...(patch.videoCaptions ?? {}) },
    browserCaptions: { ...current.browserCaptions, ...(patch.browserCaptions ?? {}) },
    translation: {
      ...current.translation, ...(patch.translation ?? {}),
      fallback: { ...current.translation.fallback, ...(patch.translation?.fallback ?? {}) },
    },
    compute: { ...current.compute, ...(patch.compute ?? {}) },
    network: { ...current.network, ...(patch.network ?? {}) },
  }
  // Writes share the load-time allowlist so no write path can persist an invalid language code.
  next.translation = synchronizeCustomModel(next.translation, patch.translation)
  if (patch.synthesis?.voice !== undefined && patch.synthesis.voiceRef === undefined) next.synthesis.voiceRef = undefined
  migrateTtsSettings(next)
  next.recognition.sourceLanguage = sanitizeSourceLanguage(next.recognition.sourceLanguage)
  next.translation.targetLanguage = sanitizeTargetLanguage(next.translation.targetLanguage)
  next.translation.localModelId = sanitizeLocalModelId(next.translation.localModelId)
  sanitizeCloudSettings(next)
  migrateRetiredTranslationModel(next)
  migrateRetiredLocalModels(next)
  next.videoCaptions.audioSource = sanitizeVideoCaptionAudioSource(next.videoCaptions.audioSource)
  next.videoCaptions.audioDeviceId = next.videoCaptions.audioSource === 'system'
    ? sanitizeVideoCaptionDeviceId(next.videoCaptions.audioDeviceId)
    : undefined
  return next
}
