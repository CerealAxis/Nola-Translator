import { directSpeechSlot } from './live-translation'
import { MIMO_TTS_BINDING, MIMO_TTS_MODEL, type AppSettings } from './settings'
import { translationOptionsFor } from './cloud-config'
import { workspaceSpeechConnection } from './model-workspace'
import type { SessionConfig } from './contracts'

export const TTS_PROVIDER_RELAY_MODEL = 'nola-provider-tts'

export function backendAsrHeaders(options: SessionConfig['recognitionOptions']): Record<string, string> {
  if (!options?.apiKey) return {}
  return {
    'x-nola-asr-key': options.apiKey,
    ...(options?.model ? { 'x-nola-asr-model': options.model } : {}),
    ...(options?.region ? { 'x-nola-asr-region': options.region } : {}),
    ...(options?.workspaceId ? { 'x-nola-asr-workspace': options.workspaceId } : {}),
    ...(options?.endpoint ? { 'x-nola-asr-endpoint': options.endpoint } : {}),
  }
}

export function backendMtHeaders(translation: SessionConfig['translationOptions'], prefix = 'x-nola-provider-'): Record<string, string> {
  if (!translation) return {}
  const { apiKey, endpoint, region, email, model, apiFormat, apiVersion, apiService, reasoningEffort, contextWindow, maxOutputTokens } = translation
  return {
    ...(apiKey ? { [prefix + 'key']: apiKey } : {}),
    ...(endpoint ? { [prefix + 'endpoint']: endpoint } : {}),
    ...(region ? { [prefix + 'region']: region } : {}),
    ...(email ? { [prefix + 'email']: email } : {}),
    ...(model ? { [prefix + 'model']: model } : {}),
    ...(apiFormat ? { [prefix + 'api-format']: apiFormat } : {}),
    ...(apiVersion ? { [prefix + 'api-version']: apiVersion } : {}),
    ...(apiService ? { [prefix + 'api-service']: apiService } : {}),
    ...(reasoningEffort ? { [prefix + 'reasoning-effort']: reasoningEffort } : {}),
    ...(contextWindow ? { [prefix + 'context-window']: String(contextWindow) } : {}),
    ...(maxOutputTokens ? { [prefix + 'max-output-tokens']: String(maxOutputTokens) } : {}),
  }
}

export interface BackendSessionOptions {
  output?: 'source' | 'translation' | 'speech'
  speechLanguage?: string
  outputDeviceId?: string
  s2sModel?: string
  ttsApiKey?: string
}

export type BackendSessionConfig = SessionConfig & { fallbackTranslationModelId?: string;
  speechRelay?: { url: string; token: string };
  speechSnapshot?: import('../shared/tts/synthesis').ResolvedTtsRequest }

export interface MappedBackendSession {
  config: {
    pipeline: { kind: 'cascade'; asr_model: string; translation_model?: string; fallback_translation_model?: string; tts_model?: string; tts_voice?: string; tts_snapshot?: Record<string, unknown> }
      | { kind: 's2s'; s2s_model: string }
    input: {
      kind: 'microphone' | 'system_audio' | 'process_audio' | 'virtual_input' | 'browser_tab'
      browser_stream_id?: string
      device_id?: string
      capture_backend: 'device' | 'windows_process_include' | 'windows_process_exclude' | 'virtual_input' | 'browser_tab'
      process_selection_id?: string
      excluded_process_tree?: number[]
    }
    source_language: string
    target_languages: string[]
    required_outputs: ('source_text' | 'translated_text' | 'audio')[]
    speech_target_language?: string
    max_segment_ms?: number
    silence_end_ms?: number
    translation_preview?: boolean
    translation_preview_interval_ms?: number
  }
  headers: Record<string, string>
  outputDeviceId?: string
  browserTimeline?: NonNullable<SessionConfig['browserTimeline']>
}

export function mapBrowserSessionConfig(
  config: BackendSessionConfig, settings: AppSettings, enabledModelIds: ReadonlySet<string>,
  options: Pick<BackendSessionOptions, 's2sModel'> = {},
): MappedBackendSession | undefined {
  if (!config.browserTimeline || config.audioSource.kind === 'microphone' || config.audioSource.kind === 'virtualInput') return
  const s2sModel = options.s2sModel ?? config.s2sModel ?? undefined
  const mapped = mapSessionConfig({
    ...config, audioSource: config.audioSource.kind === 'browserTab' ? { kind: 'defaultOutput' } : config.audioSource,
    browserTimeline: undefined,
  }, settings, enabledModelIds, { s2sModel })
  if (!mapped) return
  if (config.audioSource.kind === 'browserTab') {
    mapped.config.input = { kind: 'browser_tab', capture_backend: 'browser_tab', browser_stream_id: config.audioSource.streamId }
  }
  mapped.browserTimeline = config.browserTimeline
  return mapped
}

/** Map only configurations whose selected models and capture behavior can be preserved. */
export function mapSessionConfig(
  config: BackendSessionConfig,
  settings: AppSettings,
  enabledModelIds: ReadonlySet<string>,
  options: BackendSessionOptions = {},
): MappedBackendSession | undefined {
  if (config.browserTimeline || config.audioSource.kind === 'browserTab') return
  const speech = options.output === 'speech'
  const targets = options.output === 'source' ? [] : config.targetLanguages
  if ((speech || options.output === 'translation') && targets.length === 0) return
  const speechLanguage = options.speechLanguage || config.speechTargetLanguage || targets[0]
  if (speech && !targets.includes(speechLanguage)) return
  const headers: Record<string, string> = {}
  let pipeline: MappedBackendSession['config']['pipeline']
  if (options.s2sModel) {
    const credentials = config.recognitionOptions
    if (!enabledModelIds.has(options.s2sModel) || targets.length !== 1 || !credentials?.apiKey) return
    headers['x-nola-provider-key'] = credentials.apiKey
    if (!directSpeechSlot(options.s2sModel)) {
      if (!credentials.workspaceId) return
      headers['x-nola-provider-workspace'] = credentials.workspaceId
      if (credentials.region) headers['x-nola-provider-region'] = credentials.region
      if (settings.recognition.aliyunS2sEndpoint) headers['x-nola-provider-endpoint'] = settings.recognition.aliyunS2sEndpoint
    }
    pipeline = { kind: 's2s', s2s_model: options.s2sModel }
  } else {
    const recognition = config.recognitionProvider ?? 'local'
    const asr = recognition === 'local' ? config.recognitionModelId : recognition
    if (!asr || !enabledModelIds.has(asr)) return
    if (recognition !== 'local') {
      if (!config.recognitionOptions?.apiKey) return
      Object.assign(headers, backendAsrHeaders(config.recognitionOptions))
    }
    pipeline = { kind: 'cascade', asr_model: asr }
    if (targets.length) {
      const provider = config.translationProvider ?? 'local'
      if (provider === 'recognition') return
      const mt = provider === 'local' ? config.translationModelId : provider === 'cloud' ? 'custom-mt' : provider
      if (!mt || !enabledModelIds.has(mt)) return
      const credentials = config.translationOptions
      if (provider === 'cloud' && (!credentials?.endpoint || !credentials.model)) return
      if (provider === 'cloud' || provider === 'mymemory') Object.assign(headers, backendMtHeaders(credentials))
      if ((provider === 'google' || provider === 'microsoft' || provider === 'index-translate') && settings.translation.providerOverrides?.[provider]) {
        Object.assign(headers, backendMtHeaders(translationOptionsFor(settings.translation, provider)))
      }
      pipeline.translation_model = mt
      const fallback = config.fallbackTranslationProvider
      if (fallback) {
        const fallbackModel = fallback === 'local' ? config.fallbackTranslationModelId ?? settings.translation.localModelId : fallback === 'cloud' ? 'custom-mt' : fallback
        const backup = config.fallbackTranslationOptions
        if (fallbackModel && enabledModelIds.has(fallbackModel) && (fallback !== 'cloud' || backup?.endpoint && backup.model)) {
          pipeline.fallback_translation_model = fallbackModel
          if (fallback === 'cloud' || fallback === 'mymemory') Object.assign(headers, backendMtHeaders(backup, 'x-nola-fallback-'))
        }
      }
    }
    if (speech) {
      const { modelId: binding, voice } = settings.synthesis
      const modelId = config.speechRelay ? TTS_PROVIDER_RELAY_MODEL : config.speechSnapshot?.modelId ?? (binding.startsWith(MIMO_TTS_BINDING) ? MIMO_TTS_MODEL : binding)
      if (!modelId || !enabledModelIds.has(modelId)) return
      if (config.speechRelay) {
        headers['x-nola-tts-relay-url'] = config.speechRelay.url
        headers['x-nola-tts-relay-token'] = config.speechRelay.token
      }
      if (modelId.startsWith(MIMO_TTS_MODEL)) {
        if (!options.ttsApiKey) return
        headers['x-nola-tts-key'] = options.ttsApiKey
        const source = workspaceSpeechConnection(settings.modelWorkspace, 'tts', config.speechSnapshot?.modelBinding ?? binding)
        if (source?.endpoint) headers['x-nola-tts-endpoint'] = source.endpoint
        headers['x-nola-tts-model'] = modelId
      }
      pipeline.tts_model = modelId
      if (config.speechSnapshot) {
        const snapshot = config.speechSnapshot
        pipeline.tts_snapshot = { schema_version: 1, conditioning: snapshot.conditioning,
          resolved_request: snapshot,
          controls: snapshot.controls ?? {}, output: snapshot.output ?? {},
          profile_id: snapshot.profileId, profile_revision: snapshot.profileRevision,
          voice_epoch: snapshot.voiceEpoch ?? 0 }
      } else if (voice) pipeline.tts_voice = voice
    }
  }

  const source = config.audioSource
  // Process loopback spans endpoints, so it cannot preserve an explicit endpoint selection.
  if (speech && source.kind === 'systemOutput') return
  const required: MappedBackendSession['config']['required_outputs'] = ['source_text']
  if (targets.length) required.push('translated_text')
  if (speech) required.push('audio')
  return {
    config: {
      pipeline,
      input: source.kind === 'processAudio' ? {
        kind: 'process_audio', capture_backend: 'windows_process_include', process_selection_id: source.deviceId.slice('process:'.length),
      } : speech && source.kind === 'defaultOutput' ? {
        kind: 'system_audio', capture_backend: 'windows_process_exclude',
      } : {
        kind: source.kind === 'virtualInput' ? 'virtual_input' : source.kind === 'microphone' ? 'microphone' : 'system_audio',
        capture_backend: source.kind === 'virtualInput' ? 'virtual_input' : 'device',
        ...('deviceId' in source ? { device_id: source.deviceId } : {}),
      },
      source_language: config.sourceLanguage, target_languages: targets, required_outputs: required,
      ...(speech ? { speech_target_language: speechLanguage } : {}),
      max_segment_ms: config.max_segment_ms, silence_end_ms: config.silence_end_ms,
      translation_preview: config.allowIntermediateTranslation,
      translation_preview_interval_ms: config.intermediateTranslationIntervalMs,
    },
    headers,
    outputDeviceId: options.outputDeviceId,
  }
}
