import { directSource, directSpeechSlot, directTargets, isDirectTranslator } from './live-translation'
import { MIMO_TTS_BINDING, MIMO_TTS_MODEL, type AppSettings } from './settings'
import type { SessionConfig } from './contracts'

export const TTS_PROVIDER_RELAY_MODEL = 'nola-provider-tts'

export interface BackendSessionOptions {
  output?: 'source' | 'translation' | 'speech'
  speechLanguage?: string
  outputDeviceId?: string
  s2sModel?: string
}

export type BackendSessionConfig = SessionConfig & { fallbackTranslationModelId?: string;
  speechRelay?: boolean;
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
  let sourceLanguage = config.sourceLanguage
  let pipeline: MappedBackendSession['config']['pipeline']
  if (options.s2sModel) {
    if (!enabledModelIds.has(options.s2sModel) || targets.length !== 1) return
    if (isDirectTranslator(options.s2sModel)) {
      if (!directSpeechSlot(options.s2sModel, settings)) return
      sourceLanguage = directSource(options.s2sModel, sourceLanguage)
      if (!directTargets(options.s2sModel, sourceLanguage).includes(targets[0])) return
    } else if (!settings.recognition.aliyunWorkspaceId) return
    pipeline = { kind: 's2s', s2s_model: options.s2sModel }
  } else {
    const recognition = config.recognitionProvider ?? 'local'
    const asr = recognition === 'local' ? config.recognitionModelId : recognition
    if (!asr || !enabledModelIds.has(asr)) return
    pipeline = { kind: 'cascade', asr_model: asr }
    if (targets.length) {
      const provider = config.translationProvider ?? 'local'
      if (provider === 'recognition') return
      const mt = provider === 'local' ? config.translationModelId : provider === 'cloud' ? 'custom-mt' : provider
      if (!mt || !enabledModelIds.has(mt)) return
      const credentials = config.translationOptions
      if (provider === 'cloud' && (!credentials?.endpoint || !credentials.model)) return
      pipeline.translation_model = mt
      const fallback = config.fallbackTranslationProvider
      if (fallback) {
        const fallbackModel = fallback === 'local' ? config.fallbackTranslationModelId ?? settings.translation.localModelId : fallback === 'cloud' ? 'custom-mt' : fallback
        const backup = config.fallbackTranslationOptions
        if (fallbackModel && enabledModelIds.has(fallbackModel) && (fallback !== 'cloud' || backup?.endpoint && backup.model)) {
          pipeline.fallback_translation_model = fallbackModel
        }
      }
    }
    if (speech) {
      const { modelId: binding, voice } = settings.synthesis
      const modelId = config.speechRelay ? TTS_PROVIDER_RELAY_MODEL : config.speechSnapshot?.modelId ?? (binding.startsWith(MIMO_TTS_BINDING) ? MIMO_TTS_MODEL : binding)
      if (!modelId || !enabledModelIds.has(modelId)) return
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
      source_language: sourceLanguage, target_languages: targets, required_outputs: required,
      ...(speech ? { speech_target_language: speechLanguage } : {}),
      max_segment_ms: config.max_segment_ms, silence_end_ms: config.silence_end_ms,
      translation_preview: config.allowIntermediateTranslation,
      translation_preview_interval_ms: config.intermediateTranslationIntervalMs,
    },
    outputDeviceId: options.outputDeviceId,
  }
}
