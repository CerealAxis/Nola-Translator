import { followGatewayBinding } from './model-policy'
import type { BrowserCaptionConfig, BrowserRequest } from './browser'
import type { SessionConfig } from './contracts'
import { defaultDesktopS2s, directSource, directTargets, isDirectTranslator } from './live-translation'
import { NO_TRANSLATION_LANGUAGE, REALTIME_S2S_MODELS, type AppSettings } from './settings'
import { ALIYUN_S2S_SPEECH_LANGUAGES, fallbackTranslationFieldsOf, recognitionFieldsOf, remoteSourceLanguages, supportsIntermediateTranslation, translationOptionsOf } from './cloud-config'

/** The desktop's independent browser caption appearance and session audio source. */
export function browserCaptionConfig(settings: AppSettings): BrowserCaptionConfig {
  const s2s = settings.realtime?.browserS2sModel === undefined ? defaultDesktopS2s(settings) : settings.realtime.browserS2sModel
  return {
    appearance: settings.browserCaptions,
    pipeline: s2s ? 's2s' : 'cascade',
    desktopApplicationAudio: settings.videoCaptions.audioSource === 'system' && settings.videoCaptions.audioDeviceId?.startsWith('process:'),
    audioSource: settings.videoCaptions.audioSource ?? 'system',
    audioDeviceId: settings.videoCaptions.audioDeviceId?.startsWith('process:') ? undefined : settings.videoCaptions.audioDeviceId,
    sourceLanguage: isDirectTranslator(s2s) ? directSource(s2s, settings.recognition.sourceLanguage) : settings.recognition.sourceLanguage,
    targetLanguage: settings.translation.targetLanguage,
  }
}

export function browserSessionConfig(settings: AppSettings, request: Extract<BrowserRequest, { type: 'start' }>): SessionConfig {
  const translation = settings.translation
  const configuredS2s = settings.realtime?.browserS2sModel === undefined ? defaultDesktopS2s(settings) : settings.realtime.browserS2sModel
  const s2sModel = request.pipeline === 'cascade' ? undefined : request.model ?? configuredS2s ?? (request.pipeline === 's2s' ? settings.realtime?.s2sModel ?? REALTIME_S2S_MODELS[0] : undefined)
  const sourceLanguage = request.pipeline ? request.sourceLanguage ?? settings.recognition.sourceLanguage : settings.recognition.sourceLanguage
  const targetLanguage = request.pipeline ? request.targetLanguage ?? translation.targetLanguage : translation.targetLanguage
  const directLanguage = isDirectTranslator(s2sModel) ? directSource(s2sModel, sourceLanguage) : undefined
  if (isDirectTranslator(s2sModel) ? !directTargets(s2sModel, directLanguage).includes(targetLanguage)
    : s2sModel && request.pipeline && !ALIYUN_S2S_SPEECH_LANGUAGES.includes(targetLanguage)) {
    throw new Error('browserS2sTargetUnsupported')
  }
  const recognitionBinding = followGatewayBinding(settings, 'asr')
  const translationBinding = followGatewayBinding(settings, 'mt')
  if (!s2sModel && (!recognitionBinding || targetLanguage !== NO_TRANSLATION_LANGUAGE && !translationBinding)) {
    throw new Error('modelUnavailable')
  }
  const recognition = s2sModel && !isDirectTranslator(s2sModel) ? { ...settings.recognition, provider: 'aliyun' as const, aliyunModel: s2sModel } : settings.recognition
  // `defaultOutput` is a UI sentinel, not a WASAPI loopback device id. Older settings may still
  // carry it from the browser caption picker, so resolve it as the live system default.
  const deviceId = request.deviceId === 'defaultOutput' ? undefined : request.deviceId
  const processId = settings.videoCaptions.audioSource === 'system' && settings.videoCaptions.audioDeviceId?.startsWith('process:')
    ? settings.videoCaptions.audioDeviceId : undefined
  return {
    s2sModel,
    recognitionBinding, translationBinding,
    audioSource: request.source === 'tab' ? { kind: 'browserTab', streamId: request.streamId }
      : processId ? { kind: 'processAudio', deviceId: processId }
        : deviceId ? { kind: 'systemOutput', deviceId } : { kind: 'defaultOutput' },
    recognitionMode: 'realtime', recognitionModelId: settings.recognition.modelId,
    ...recognitionFieldsOf(recognition),
    sourceLanguage: directLanguage ?? (s2sModel && !remoteSourceLanguages(recognition).includes(sourceLanguage) ? 'auto' : sourceLanguage),
    targetLanguages: targetLanguage === NO_TRANSLATION_LANGUAGE ? [] : [targetLanguage],
    translationProvider: s2sModel ? 'recognition' : translation.provider, translationModelId: translation.localModelId,
    allowIntermediateTranslation: supportsIntermediateTranslation(translation.provider) && translation.translateIntermediate,
    intermediateTranslationIntervalMs: translation.intermediateTranslationIntervalMs,
    translationOptions: translationOptionsOf(translation, settings.modelWorkspace),
    ...fallbackTranslationFieldsOf(translation),
    browserTimeline: { epoch: request.epoch, videoTimeMs: request.videoTimeMs, playbackRate: request.playbackRate },
  }
}

import { isModelEnabled } from './model-policy'
import { needsPreloadedModel, type ModelGatewaySnapshot } from './model-gateway'
import type { BrowserWireErrorCode } from './browser'

export function browserTextModel(settings: AppSettings, gateway?: { state: ModelGatewaySnapshot['state']; services: Pick<ModelGatewaySnapshot['services'], 'mt'> }): string {
  const service = gateway?.services.mt
  const active = gateway?.state === 'running' && service?.state === 'ready' ? service.model : ''
  const model = followGatewayBinding(settings, 'mt')
  return model && model !== 'cloud:recognition' && isModelEnabled(settings, 'mt', model)
    && (!needsPreloadedModel(settings.modelGateway, model) || model === active) ? model : ''
}
const LEGACY_BROWSER_ERROR_CODES: Readonly<Record<string, BrowserWireErrorCode>> = {
  sessionAlreadyRunning: 'browserSessionAlreadyRunning',
  sessionNotRunning: 'browserSessionNotRunning',
  browserConnectionDisabled: 'browserIntegrationDisabled',
  captionServiceOff: 'browserCaptionServiceDisabled',
  extensionVersionMismatch: 'browserExtensionVersionMismatch',
  audioBufferOverflow: 'browserAudioBacklog',
  appUnavailable: 'browserConnectionUnavailable',
  connectionLost: 'browserConnectionLost',
  permissionFailed: 'browserPermissionDenied',
  captureUnsupported: 'browserCaptureUnsupported',
  wrongCapture: 'browserCaptureTargetMismatch',
  captureCancelled: 'browserCaptureCancelled',
  tabAudioSilent: 'browserAudioSilent',
  slowAudio: 'browserAudioBacklog',
  S2S_CONFIGURATION_MISSING: 'browserS2sUnavailable',
  model_not_loaded: 'modelNotLoaded',
  model_disabled: 'modelDisabled',
  resource_busy: 'resourceBusy',
  model_unavailable: 'modelUnavailable',
  authentication_failed: 'invalidCredential',
  request_timeout: 'translationTimeout',
  rate_limited: 'browserTranslationRateLimited',
  network_unavailable: 'translationNetworkUnavailable',
  gateway_not_running: 'gatewayNotRunning',
}
const PUBLIC_ERRORS = new Set<BrowserWireErrorCode>([
  'browserConnectionUnavailable', 'browserConnectionLost', 'browserPermissionDenied',
  'browserExtensionVersionMismatch', 'browserProtocolMismatch', 'browserCaptureUnsupported',
  'browserCaptureTargetMismatch', 'browserCaptureCancelled', 'browserAudioSilent',
  'browserAudioBacklog', 'browserSessionAlreadyRunning', 'browserSessionNotRunning',
  'browserCaptionServiceDisabled', 'browserIntegrationDisabled', 'internalError',
  'browserTextModelUnavailable', 'browserTranslationTimeout', 'browserTranslationRateLimited', 'browserS2sUnavailable', 'browserS2sTargetUnsupported',
  'gatewayNotRunning', 'realtimeBackendUnavailable', 'modelNotLoaded', 'modelDisabled',
  'invalidCredential', 'translationTimeout', 'translationNetworkUnavailable', 's2sConfigurationMissing', 's2sConnectionLost',
  'torchUnavailable', 'llamaUnavailable',
  'modelOutOfMemory', 'modelDependencyMissing', 'modelWeightsInvalid',
  'recognitionClosed', 'recognitionFailed', 'recognitionOutputLimit', 'recognitionTimeout',
  'translationFailed', 'translationOutputTooLong', 'glossaryBudgetExceeded', 'glossaryUnsupported',
  'invalidMessage', 'unsupportedProtocol', 'invalidConfiguration', 'audioDeviceUnavailable', 'audioCaptureStartFailed',
  'vadUnavailable', 'sessionError', 'modelLoadFailed',
  'modelUnavailable', 'modelMissing', 'resourceUnavailable', 'resourceBusy', 'engineTransportUnavailable', 'lineTooLarge',
])

export function publicErrorCode(error: unknown): BrowserWireErrorCode {
  const message = error instanceof Error ? error.message : ''
  if (message.startsWith('FEATURE_CONFLICT:')) return 'browserSessionAlreadyRunning'
  const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined
  const legacy = [message, code].find(value => value && Object.hasOwn(LEGACY_BROWSER_ERROR_CODES, value))
  if (legacy) return LEGACY_BROWSER_ERROR_CODES[legacy]
  if (message.startsWith('RUNTIME_TORCH:')) return 'torchUnavailable'
  if (message.startsWith('RUNTIME_LLAMA:')) return 'llamaUnavailable'
  if (PUBLIC_ERRORS.has(message as BrowserWireErrorCode)) return message as BrowserWireErrorCode
  return 'internalError'
}
