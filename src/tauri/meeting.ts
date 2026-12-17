import { meetingAudioIssue, meetingModeSettingsSchema } from '../shared/meeting-mode'
import type { AppSettings } from '../shared/settings'
import { directSpeechSlot, directTargets, isDirectTranslator, meetingS2sModel } from '../shared/live-translation'
import { followGatewayBinding } from '../shared/model-policy'
import { ALIYUN_S2S_SPEECH_LANGUAGES, remoteSourceLanguages, recognitionFieldsOf, fallbackTranslationFieldsOf, translationOptionsFor } from '../shared/cloud-config'
import { aliyunConnectionReady } from '../shared/cloud-models'
import { resolveSessionModelBindings } from '../shared/model-gateway'
import { mapSessionConfig, type BackendSessionConfig } from '../shared/session-mapping'
import { storeInvoke } from './stores/adapter'
import { meetingRelay, prepareSpeech, syncGlossary } from './realtime'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
export async function meetingInvoke(channel: string, args: unknown[], invoke: Invoke) {
  if (channel !== 'meeting-mode:start' && channel !== 'meeting-mode:update') return invoke(channel, args)
  const mode = meetingModeSettingsSchema.parse(args[0])
  const surface = args[1] === 'game' ? 'game' : 'meeting'
  const issue = meetingAudioIssue(mode, surface)
  const fail = (key: string) => ({ state: 'failed', surface, passthroughActive: false, error: { key } })
  if (issue) return fail(issue)
  const offline = surface === 'meeting' && !!mode.offline
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const catalog = await invoke('meeting-mode:capabilities', []) as { models: Array<{ model_id: string; enabled: boolean }> }
  const enabled = new Set(catalog.models.filter(model => model.enabled).map(model => model.model_id))
  const s2sModel = meetingS2sModel(settings, mode.pipeline)
  if (s2sModel) {
    if (!enabled.has(s2sModel)) return fail('meeting.s2sModelUnavailable')
    const slot = directSpeechSlot(s2sModel)
    const configured = !!await invoke('translation:has-credential', [slot ?? 'aliyun-asr'])
    if (slot ? !configured : !aliyunConnectionReady(settings, configured)) return fail(slot ? 'session.s2sModelRequired' : 'meeting.s2sCredentials')
  }
  const s2sSources = s2sModel && !isDirectTranslator(s2sModel)
    ? remoteSourceLanguages({ ...settings.recognition, provider: 'aliyun', aliyunModel: s2sModel }) : undefined
  const extras = surface === 'game' || s2sModel ? [] : [...new Set(mode.extraTargets)]
    .filter(code => code !== mode.localLanguage && code !== mode.remoteLanguage)
  const recognitionBinding = followGatewayBinding(settings, 'asr')
  const translationBinding = followGatewayBinding(settings, 'mt')
  const speechModel = followGatewayBinding(settings, 'tts')
  if (!s2sModel && (!recognitionBinding || !translationBinding)) return fail('meeting.modelConfiguration')
  const synthesis = { ...settings.synthesis, modelId: speechModel.replace(/^resource:/, '') }
  const routes: Record<string, unknown> = {}
  const relays: BackendSessionConfig[] = []
  for (const direction of ['uplink', 'downlink'] as const) {
    const up = direction === 'uplink'
    if (!(up ? mode.uplinkEnabled : mode.downlinkEnabled)) continue
    const speech = surface === 'game' ? up : mode.speechEnabled !== false
    const source = up ? mode.localLanguage : mode.remoteLanguage
    const target = up ? mode.remoteLanguage : mode.localLanguage
    const sourceLanguage = isDirectTranslator(s2sModel) ? 'auto'
      : surface === 'game' ? (up ? mode.uplinkSourceLanguage : mode.downlinkSourceLanguage) ?? source : source
    if (sourceLanguage === target) return fail('meeting.differentLanguagesRequired')
    if (isDirectTranslator(s2sModel) ? !directTargets(s2sModel).includes(target)
      : speech && s2sModel && !ALIYUN_S2S_SPEECH_LANGUAGES.includes(target)) return fail('session.speechLanguageUnavailable')
    const config: BackendSessionConfig = resolveSessionModelBindings({
      ...recognitionFieldsOf(settings.recognition), ...fallbackTranslationFieldsOf(settings.translation),
      audioSource: up || offline ? { kind: 'microphone', deviceId: mode.microphoneId } : { kind: 'processAudio', deviceId: mode.applicationId },
      sourceLanguage: s2sSources && !s2sSources.includes(sourceLanguage) ? 'auto' : sourceLanguage,
      targetLanguages: [target, ...extras], recognitionMode: 'realtime', compute: settings.compute,
      recognitionModelId: settings.recognition.modelId, recognitionBinding,
      translationBinding, translationProvider: settings.translation.provider,
      translationModelId: settings.translation.localModelId, outputMode: speech ? 'speech' : 'translation',
      speechModelId: speech ? speechModel : undefined,
      speechVoiceRef: (up ? mode.uplinkVoiceRef : mode.downlinkVoiceRef) ?? mode.voiceRef,
    })
    const provider = s2sModel ? 'aliyun' : config.recognitionProvider
    if (isDirectTranslator(s2sModel)) {
      config.recognitionOptions = { apiKey: 'managed' }
    } else if (provider && provider !== 'local') {
      // Header values are resolved by the host from the saved provider, never from the webview.
      const fields = recognitionFieldsOf({ ...settings.recognition, provider })
      config.recognitionOptions = { ...fields.recognitionOptions, apiKey: 'managed' }
    }
    if (config.translationProvider) config.translationOptions = translationOptionsFor(settings.translation,
      config.translationProvider, config.translationBinding?.replace(/^mt-custom:/, ''), settings.modelWorkspace)
    if (speech && !s2sModel) {
      if (!speechModel) return fail('meeting.modelConfiguration')
      try { await prepareSpeech(config, settings, invoke) }
      catch { return fail('meeting.modelConfiguration') }
      if (config.speechRelay) relays.push(config)
    }
    const mapped = mapSessionConfig(config, { ...settings, synthesis }, enabled,
      { output: config.outputMode, s2sModel, ttsApiKey: 'managed' })
    if (!mapped) return fail('meeting.modelConfiguration')
    routes[direction] = mapped.config
  }
  if (!s2sModel) await syncGlossary(invoke)
  const relay = relays.length ? await meetingRelay(invoke, settings, relays) : undefined
  try {
    const result = await invoke(channel, [mode, surface, args[2], routes, relay?.lease]) as { state: string }
    if (result.state === 'failed' || result.state === 'idle') relay?.release()
    return result
  } catch (error) {
    relay?.release()
    throw error
  }
}
