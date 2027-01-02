import { ShareCaptions } from '../workspace/ShareCaptions'
import { ObsCaptions } from '../workspace/ObsCaptions'
import { RunActionLabel } from '@/components/primitives/RunActionLabel'
import { ModelAvailabilityLabel } from '@/features/workspace/ModelAvailabilityLabel'
import { useModelOptions } from '@/model-options'
import { translationLanguages } from '../../../shared/model-capabilities'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { TtsVoiceSelector } from '@/components/tts/TtsVoiceSelector'
import { synthesisVoiceRef } from '../../../shared/tts/settings-migration'
import { Card, CardContent } from '@/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

import { DEFAULT_SETTINGS, NO_TRANSLATION_LANGUAGE } from '@/bridge'
import { LanguageDirectionSelect, LanguageSelect } from '@/components/primitives/LanguageDirectionSelect'
import type { AppSettingsPatch } from '@/bridge'
import { ChoiceLabel } from '@/components/primitives/ChoiceField'
import { useI18n } from '@/i18n'
import { defaultDesktopS2s, desktopS2sChoices, quickTargets, isDirectTranslator, directSources, directTargets } from '../../../shared/live-translation'
import { liveText } from '@/i18n/live-translation'
import { modelManagementPath, pathOf, useRoute, WORKSPACE_START_PATH } from '@/routes'
import { sessionStore, stores, updateSettings, useStore } from '@/store'
import { swappedLanguagesOf } from '@/session-config'
import { PageHeader } from '@/components/primitives'
import { notifyOverlayError, notifyOverlayInfo } from '@/components/primitives/notify'
import { modelBindingPatch, savedBindingOf, useAvailableModels, useModelSelection, usePendingModelOptions, type AvailableModel } from '@/available-models'
import { SettingSelect } from '../settings/SettingsControls'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { audioSourceFrom, useSpeechOutputDevices } from '../workspace/SessionSetupDialog'
import { TranslationOutputTabs } from '../workspace/TranslationOutputTabs'
import { OverlayCaptionPreview } from './OverlayCaptionPreview'
import { speechOutputOptions, useAudioSourceOptions } from '@/audio-source-options'
import { RealtimePipelineFields } from '../workspace/RealtimePipelineSelect'
import { quickGatewayBinding } from '../../../shared/model-policy'
import { ALIYUN_LANGUAGES, remoteSourceLanguages } from '../../../shared/cloud-config'
import { vbCablePair } from '../../../shared/virtual-audio'

export function OverlayPage() {
  const { t, language } = useI18n()
  const { navigate } = useRoute()
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const inheritedAsr = quickGatewayBinding(settings, 'asr')
  const inheritedMt = quickGatewayBinding(settings, 'mt')
  const modelOptions = useModelOptions(inheritedAsr, inheritedMt)
  const credentials = useStore(stores.models, state => state.credentials)
  const catalog = useAvailableModels()
  const pendingModels = usePendingModelOptions()
  const reportSwitch = (model: AvailableModel) => notifyOverlayInfo(t('gateway.modelSwitched', { name: model.name }))
  const translationDisabled = settings.translation.targetLanguage === NO_TRANSLATION_LANGUAGE
  const selectedS2s = settings.realtime?.quickS2sModel === undefined
    ? defaultDesktopS2s(settings)
    : settings.realtime.quickS2sModel
  const s2sModel = translationDisabled ? null : selectedS2s
  const asr = useModelSelection('asr', catalog.asr, settings, reportSwitch, !!s2sModel, inheritedAsr)
  // With translation switched off there is nothing to repair: replacing its model would re-enable it.
  const mt = useModelSelection('mt', catalog.mt, settings, reportSwitch, translationDisabled || !!s2sModel, inheritedMt)
  const asrOptions: { value: string; label: string; isDisabled?: boolean }[] = catalog.asr.length
    ? catalog.asr.map(model => ({ value: model.binding, label: model.name }))
    : [{ value: '', label: t('gateway.modelNoneShort'), isDisabled: true }]
  const translationChoices: { value: string; label: string; isDisabled?: boolean }[] = catalog.mt.map(model => ({ value: model.binding, label: model.name }))
  if (!translationChoices.some(model => model.value === mt.binding)) translationChoices.push({ value: mt.binding, label: t('gateway.modelNoneShort'), isDisabled: true })
  const devices = useStore(stores.models, state => state.devices)
  const selectedSource = settings.realtime?.virtualInputDeviceId || settings.recognition.audioSource
  const audioSourceOptions = useAudioSourceOptions(devices, selectedSource)
  const speechEnabled = !translationDisabled && settings.realtime?.outputMode === 'speech'
  const tts = useModelSelection('tts', catalog.tts, settings, reportSwitch, !speechEnabled || !!s2sModel, quickGatewayBinding(settings, 'tts'))
  const savedSpeechModel = savedBindingOf('tts', settings)
  const speechModel = tts.binding || savedSpeechModel || 'unavailable'
  const speechModels = catalog.tts.map(model => ({ value: model.binding, label: model.name }))
  const speechModelOptions = speechModels.some(model => model.value === speechModel) ? speechModels
    : [...speechModels, { value: speechModel, label: t('gateway.modelNoneShort'), isDisabled: true }]
  const patch = (value: AppSettingsPatch) => { void updateSettings(value).catch(cause => notifyOverlayError(t('errors.settingsSaveFailed'), { cause })) }
  const outputDevices = useSpeechOutputDevices(speechOutputDeviceId => patch({ realtime: { speechOutputDeviceId } }))
  const outputDevice = settings.realtime?.speechOutputDeviceId || 'default'
  const selectedDevice = devices.find(device => device.deviceId === selectedSource)
  const inputCable = selectedDevice?.kind === 'microphone' ? vbCablePair(selectedDevice.name, 'Output') : undefined
  const needsExplicitOutput = !!settings.realtime?.virtualInputDeviceId || !!inputCable
  const outputOptions = speechOutputOptions(outputDevices.devices, outputDevice, t, needsExplicitOutput, inputCable)
  const session = useStore(sessionStore, state => state)
  const sessionActive = !['idle', 'error'].includes(session.status)
  const switching = session.status === 'starting' || session.status === 'stopping' || session.pausePending
  const config = settings.overlay
  const display = config.showSource && config.showTranslation ? 'both' : config.showSource ? 'source' : config.showTranslation ? 'translation' : undefined
  const captionsEnabled = !speechEnabled || settings.realtime?.captionsEnabled !== false
  const systemOutput = audioSourceFrom(selectedDevice, selectedSource).kind === 'systemOutput'
  const unsupportedSpeech = speechEnabled && systemOutput
  const modelsLoaded = useStore(stores.models, state => state.loaded)
  const missing = !s2sModel && modelsLoaded && !sessionActive
    ? asr.unavailable ? 'ASR' : mt.unavailable ? 'MT' : tts.unavailable ? 'TTS' : null
    : null
  const sourceLanguages = isDirectTranslator(s2sModel) ? directSources(s2sModel) : s2sModel ? remoteSourceLanguages({ ...settings.recognition, provider: 'aliyun', aliyunModel: s2sModel }) : modelOptions.sourceLanguages
  const sourceLanguage = s2sModel && !sourceLanguages.includes(settings.recognition.sourceLanguage) ? 'auto' : settings.recognition.sourceLanguage
  const targetLanguage = settings.translation.targetLanguage
  const { targets, speechLanguage } = quickTargets(settings, targetLanguage, !!s2sModel, modelOptions.targetLanguages)
  const targetLanguages: readonly string[] = isDirectTranslator(selectedS2s)
    ? [NO_TRANSLATION_LANGUAGE, ...directTargets(selectedS2s, sourceLanguage)]
    : selectedS2s ? [NO_TRANSLATION_LANGUAGE, ...ALIYUN_LANGUAGES] : modelOptions.targetLanguages
  const languageIssue = selectedS2s ? targetLanguages.includes(targetLanguage) ? undefined : 'pair' : modelOptions.languageUnavailable
  const reverseTargets = isDirectTranslator(s2sModel) ? directTargets(s2sModel, targetLanguage)
    : !s2sModel && modelOptions.translation ? translationLanguages(modelOptions.translation, targetLanguage) : targetLanguages
  const swappedLanguages = swappedLanguagesOf(sourceLanguage, targetLanguage, sourceLanguages, reverseTargets)
  return (
    <div className="nola-overlay-page">
      <PageHeader title={t('nav.workspace')} subtitle={t('workspace.pageDescription')}
        actions={<>
          {sessionActive && <Button variant="secondary" onClick={() => navigate(pathOf('workspace'))}>{liveText(language, 'back')}</Button>}
          <Button disabled={switching} tooltip={unsupportedSpeech ? t('errors.systemAudioSpeechUnavailable') : sessionActive ? liveText(language, 'restartHint') : undefined}
            onClick={() => unsupportedSpeech ? notifyOverlayError(t('errors.systemAudioSpeechUnavailable')) : navigate(WORKSPACE_START_PATH)}>
            {sessionActive ? liveText(language, 'apply') : <RunActionLabel />}
          </Button>
        </>} />
      <Card className="nola-section-card nola-settings-card">
        <CardContent className="nola-settings-content">
          <FieldGroup className="nola-settings-fields">
            <h4 className="nola-settings-heading">{t('session.processingGroup')}</h4>
            <div className="nola-settings-field">
              <ModelAvailabilityLabel label={t('shellUi.audioSource')} hint={selectedSource.startsWith('process:') ? t('session.applicationAudioHint') : liveText(language, 'inputHint')} />
              <SettingSelect value={selectedSource} ariaLabel={t('shellUi.audioSource')} isDisabled={switching}
                options={[{ value: 'defaultOutput', label: t('shellUi.audioSystem') }, ...audioSourceOptions]}
                onChange={audioSource => patch({ recognition: { audioSource }, realtime: { virtualInputDeviceId: '' } })} />
            </div>
            <div className="nola-settings-field nola-language-pair-field">
              <ModelAvailabilityLabel label={t('shellUi.languageDirection')} hint={t('shellUi.languageDirectionHint')} />
              <LanguageDirectionSelect source={sourceLanguage} target={targetLanguage} sourceCodes={sourceLanguages} targetCodes={targetLanguages} unavailable={languageIssue} requiredModels={modelOptions.requiredModels} disabled={switching}
                multiple={selectedS2s ? undefined : { values: translationDisabled ? [NO_TRANSLATION_LANGUAGE] : targets, change: ([primary, ...extraTargets]) =>
                  patch({ translation: { targetLanguage: primary }, ...(primary !== NO_TRANSLATION_LANGUAGE && { realtime: { extraTargets } }) }) }}
                onSourceChange={sourceLanguage => patch({ recognition: { sourceLanguage },
                  realtime: { extraTargets: targets.slice(1).filter(code => code !== sourceLanguage) } })} onTargetChange={targetLanguage => patch({ translation: { targetLanguage } })}
                onSwap={targets.length === 1 && swappedLanguages ? () => patch({ recognition: { sourceLanguage: swappedLanguages.sourceLanguage }, translation: { targetLanguage: swappedLanguages.targetLanguage } }) : undefined} />
            </div>
            <RealtimePipelineFields className="nola-settings-field" choices={desktopS2sChoices(settings, credentials)} model={settings.realtime?.quickS2sModel} gatewayModel={defaultDesktopS2s(settings)}
              disabled={switching} onChange={quickS2sModel => patch({ realtime: { quickS2sModel } })} />
            <TranslationOutputTabs speech={speechEnabled} captions={captionsEnabled} disabled={switching || translationDisabled}
              onChange={(speech, captionsEnabled) => patch({ realtime: { outputMode: speech ? 'speech' : 'translation', captionsEnabled } })} />
            {unsupportedSpeech && <div className="nola-settings-field">
              <span className="type-body">{t('errors.systemAudioSpeechUnavailable')}</span>
              <Button variant="secondary" disabled={switching} onClick={() => patch({ realtime: { outputMode: 'translation', captionsEnabled: true } })}>
                {t('session.captionsOnly')}
              </Button>
            </div>}
            <TextProcessingSceneField scene="quick-interpret" disabled={switching}
              asrModel={s2sModel ? '' : inheritedAsr ?? asr.binding}
              model={s2sModel || translationDisabled ? '' : inheritedMt ?? mt.binding} />
            {missing && <div className="nola-settings-field">
              <span>{t('modelWorkspace.missingModel', { model: t(`modelWorkspace.${missing}`) })}</span>
              <div className="flex flex-wrap gap-[var(--label-gap)]">
                <Button variant="secondary" onClick={() => navigate(modelManagementPath(missing))}>{t('nav.models')}</Button>
                <Button variant="secondary" onClick={() => navigate(pathOf('model-gateway'))}>{t('nav.modelGateway')}</Button>
              </div>
            </div>}
            {settings.realtime?.quickS2sModel === null ? <>
            <div className="nola-settings-field">
              <span><ModelAvailabilityLabel label={t('session.recognitionModel')} hint={t('gateway.asrHint')} /></span>
              <SettingSelect value={asr.binding} ariaLabel={t('session.recognitionModel')} isDisabled={switching}
                options={[...asrOptions, ...pendingModels.asr]} onChange={value => asr.select(value)} />
            </div>
            {!translationDisabled && <div className="nola-settings-field">
              <span><ModelAvailabilityLabel label={t('session.translationModel')} hint={t('gateway.mtHint')} /></span>
              <SettingSelect value={mt.binding} ariaLabel={t('session.translationModel')} isDisabled={switching}
                options={[...translationChoices, ...pendingModels.mt]} onChange={mt.select} />
            </div>}
            {speechEnabled ? <div className="nola-settings-field">
              <ModelAvailabilityLabel label={t('session.speechModel')} hint={t('gateway.ttsHint')} />
              <SettingSelect value={speechModel} ariaLabel={t('session.speechModel')} isDisabled={switching}
                options={speechModelOptions} onChange={value => patch(modelBindingPatch('tts', value, settings))} />
            </div> : null}
            </> : null}
          </FieldGroup>
        </CardContent>
      </Card>
      {!translationDisabled && <Card className="nola-section-card nola-settings-card">
        <CardContent className="nola-settings-content">
          <FieldGroup className="nola-settings-fields">
            <h4 className="nola-settings-heading">{t('session.audioCaptionGroup')}</h4>
            {speechEnabled && <div className="nola-settings-field">
              <ModelAvailabilityLabel label={t('session.speechOutputDevice')} hint={liveText(language, 'outputHint')} />
              <SettingSelect value={outputDevice} ariaLabel={t('session.speechOutputDevice')} isDisabled={switching}
                options={[...outputOptions, ...outputDevices.accessOptions]} onChange={outputDevices.select} />
            </div>}
            {captionsEnabled && <>
              <div className="nola-settings-field">
                <ModelAvailabilityLabel label={t('shellUi.showContent')} hint={liveText(language, 'displayHint')} />
                <div className="min-w-0">
                  <ToggleGroup aria-label={t('shellUi.showContent')} disabled={switching} value={display ? [display] : []}
                    onValueChange={([next]) => {
                      if (next) patch({ overlay: { showSource: next !== 'translation', showTranslation: next !== 'source' } })
                    }}>
                    <ToggleGroupItem value="both">{t('workspace.modeBoth')}</ToggleGroupItem>
                    <ToggleGroupItem value="source">{t('workspace.modeSource')}</ToggleGroupItem>
                    <ToggleGroupItem value="translation">{t('workspace.modeTranslation')}</ToggleGroupItem>
                  </ToggleGroup>
                  {!display && <p className="type-muted">{t('session.captionsHidden')}</p>}
                </div>
              </div>
              {display === 'both' && <div className="nola-settings-field">
                <ModelAvailabilityLabel label={t('shellUi.layout')} hint={liveText(language, 'layoutHint')} />
                <ToggleGroup aria-label={t('shellUi.layout')} disabled={switching} value={[config.layout]} onValueChange={([next]) => {
                  if (next === 'rolling' || next === 'sentence') patch({ overlay: { layout: next } })
                }}>
                  <ToggleGroupItem value="rolling">{t('workspace.layoutSplit')}</ToggleGroupItem>
                  <ToggleGroupItem value="sentence">{t('workspace.layoutSentence')}</ToggleGroupItem>
                </ToggleGroup>
              </div>}
            </>}
            {speechEnabled && !s2sModel && <div className="nola-settings-field">
              <ChoiceLabel id="quick-voice" label={t('workbench.voice')} hint={liveText(language, 'voiceHint')} />
              <TtsVoiceSelector usage="realtime" id="quick-voice" modelBinding={tts.binding} targetLanguage={speechLanguage}
                value={synthesisVoiceRef(settings, tts.binding)} disabled={switching}
                onChange={voiceRef => patch({ synthesis: { voiceRef } })} />
            </div>}
            {speechEnabled && targets.length > 1 && <div className="nola-settings-field">
              <ChoiceLabel label={liveText(language, 'speak')} />
              <LanguageSelect value={speechLanguage} codes={targets} label={liveText(language, 'speak')} disabled={switching}
                onChange={speechTargetLanguage => patch({ realtime: { speechTargetLanguage } })} />
            </div>}
          </FieldGroup>
        </CardContent>
      </Card>}
      {captionsEnabled && <>
        <OverlayCaptionPreview config={config} translationDisabled={translationDisabled} sessionActive={sessionActive} />
        <ObsCaptions targets={targets} />
        <ShareCaptions targets={targets} />
      </>}
    </div>
  )
}
