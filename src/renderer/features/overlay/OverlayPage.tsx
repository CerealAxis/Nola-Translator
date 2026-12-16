import { ShareCaptions } from '../workspace/ShareCaptions'
import { ObsCaptions } from '../workspace/ObsCaptions'
import { RunActionLabel } from '@/components/primitives/RunActionLabel'
import { ModelAvailabilityLabel } from '@/features/workspace/ModelAvailabilityLabel'
import { useModelOptions } from '@/model-options'
import { translationLanguages } from '../../../shared/model-capabilities'
import { useEffect, useState } from 'react'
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
import { defaultDesktopS2s, desktopS2sChoices, quickTargets, isDirectTranslator, directTargets } from '../../../shared/live-translation'
import { liveText } from '@/i18n/live-translation'
import { pathOf, settingsPath, useRoute, WORKSPACE_START_PATH } from '@/routes'
import { actions, getBridge, sessionStore, stores, updateSettings, useStore } from '@/store'
import { swappedLanguagesOf, targetLanguagePatch, translationModelPatch } from '@/session-config'
import { PageHeader } from '@/components/primitives'
import { notifyOverlayError, notifyOverlayInfo } from '@/components/primitives/notify'
import { modelBindingPatch, savedBindingOf, useAvailableModels, useModelSelection, type AvailableModel } from '@/available-models'
import { SettingSelect, SettingSwitch } from '../settings/SettingsPage'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useSpeechOutputDevices } from '../workspace/SessionSetupDialog'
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
  const resources = useStore(stores.models, state => state.resources)
  const credentials = useStore(stores.models, state => state.credentials)
  // The overlay follows what is callable now: the model the gateway loaded, plus configured cloud
  // interfaces. A stale local selection moves on its own instead of failing when captions start.
  const catalog = useAvailableModels()
  const reportSwitch = (model: AvailableModel) => notifyOverlayInfo(t('gateway.modelSwitched', { name: model.name }))
  const translationDisabled = settings.translation.targetLanguage === NO_TRANSLATION_LANGUAGE
  const s2sModel = settings.realtime?.quickS2sModel === undefined
    ? translationDisabled ? null : defaultDesktopS2s(settings)
    : settings.realtime.quickS2sModel
  const asr = useModelSelection('asr', catalog.asr, settings, reportSwitch, !!s2sModel, inheritedAsr)
  // With translation switched off there is nothing to repair: replacing its model would re-enable it.
  const mt = useModelSelection('mt', catalog.mt, settings, reportSwitch, translationDisabled || !!s2sModel, inheritedMt)
  const asrOptions: { value: string; label: string; isDisabled?: boolean }[] = catalog.asr.length
    ? catalog.asr.map(model => ({ value: model.binding, label: model.name }))
    : [{ value: '', label: t('gateway.modelNoneShort'), isDisabled: true }]
  const translationValue = translationDisabled ? NO_TRANSLATION_LANGUAGE : mt.binding
  const translationChoices: { value: string; label: string; isDisabled?: boolean }[] = [{ value: NO_TRANSLATION_LANGUAGE, label: t('workspaceUi.translationOff') },
    ...catalog.mt.map(model => ({ value: model.binding, label: model.name }))]
  if (!translationChoices.some(model => model.value === translationValue)) translationChoices.push({ value: translationValue, label: t('gateway.modelNoneShort'), isDisabled: true })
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
  const outputDevices = useSpeechOutputDevices()
  const outputDevice = settings.realtime?.speechOutputDeviceId || 'default'
  const needsExplicitOutput = !!settings.realtime?.virtualInputDeviceId
    || devices.some(device => device.deviceId === selectedSource && device.kind === 'microphone' && vbCablePair(device.name, 'Output'))
  const outputOptions = speechOutputOptions(outputDevices, outputDevice, t, needsExplicitOutput)
  const session = useStore(sessionStore, state => state)
  const sessionActive = !['idle', 'error'].includes(session.status)
  const switching = session.status === 'starting' || session.status === 'stopping' || session.pausePending
  const [opening, setOpening] = useState(false)
  const [overlayVisible, setOverlayVisible] = useState(false)
  const config = settings.overlay
  const display = translationDisabled ? 'source' : config.showSource && config.showTranslation ? 'both' : config.showSource ? 'source' : 'translation'
  const patch = (value: AppSettingsPatch) => { void updateSettings(value).catch(cause => notifyOverlayError(t('errors.settingsSaveFailed'), { cause })) }
  useEffect(() => {
    const bridge = getBridge()
    if (!bridge) return
    let changed = false
    const unsubscribe = bridge.events.onOverlayVisibilityChanged(visible => {
      changed = true
      setOverlayVisible(visible)
    })
    void bridge.overlay.getVisibility().then(visible => {
      if (!changed) setOverlayVisible(visible)
    }).catch(() => undefined)
    return () => { changed = true; unsubscribe() }
  }, [])
  const open = async () => {
    setOpening(true)
    try {
      const bridge = getBridge()
      if (!bridge) throw new Error('Overlay bridge unavailable')
      if (overlayVisible) {
        await bridge.overlay.close()
        setOverlayVisible(false)
        return
      }
      const opened = await actions.settings.showOverlay()
      if (opened === false) notifyOverlayError(t('workspaceUi.overlayFailed'))
      else setOverlayVisible(true)
    } catch (error) {
      notifyOverlayError(t('workspaceUi.overlayFailed'), { cause: error })
    }
    finally { setOpening(false) }
  }
  const sourceLanguages = isDirectTranslator(s2sModel) ? ['auto'] : s2sModel ? remoteSourceLanguages({ ...settings.recognition, provider: 'aliyun', aliyunModel: s2sModel }) : modelOptions.sourceLanguages
  const sourceLanguage = s2sModel && !sourceLanguages.includes(settings.recognition.sourceLanguage) ? 'auto' : settings.recognition.sourceLanguage
  const targetLanguage = settings.translation.targetLanguage
  const { targets, speechLanguage } = quickTargets(settings, targetLanguage, !!s2sModel, modelOptions.targetLanguages)
  const targetLanguages = isDirectTranslator(s2sModel) ? directTargets(s2sModel) : s2sModel ? ALIYUN_LANGUAGES : modelOptions.targetLanguages
  const swappedLanguages = swappedLanguagesOf(sourceLanguage, targetLanguage, sourceLanguages, s2sModel ? targetLanguages : modelOptions.translation ? translationLanguages(modelOptions.translation, targetLanguage) : targetLanguages)
  return (
    <div className="nola-overlay-page">
      <PageHeader title={t('home.quickStart')} subtitle={t('workspace.pageDescription')}
        actions={<>
          <Button variant="secondary" onClick={() => navigate(settingsPath('appearance'))}>{t('shellUi.appearance')}</Button>
          <Button variant="secondary" onClick={() => void open()} disabled={opening} aria-busy={opening}>{t(overlayVisible ? 'overlay.close' : 'workspaceUi.openCaptions')}</Button>
          <ObsCaptions />
          <ShareCaptions />
          {sessionActive && <Button variant="secondary" onClick={() => navigate(pathOf('workspace'))}>{liveText(language, 'back')}</Button>}
          <Button disabled={switching} tooltip={sessionActive ? liveText(language, 'restartHint') : undefined} onClick={() => navigate(WORKSPACE_START_PATH)}>
            {sessionActive ? liveText(language, 'apply') : <RunActionLabel />}
          </Button>
        </>} />
      <OverlayCaptionPreview config={config} translationDisabled={translationDisabled} sessionActive={sessionActive} />
      <Card className="nola-section-card nola-settings-card">
        <CardContent className="nola-settings-content">
          <FieldGroup className="nola-settings-fields">
            <h4 className="nola-settings-heading">{t('session.processingGroup')}</h4>
            <div className="nola-settings-field nola-language-pair-field">
              <ModelAvailabilityLabel label={t('shellUi.languageDirection')} hint={t('shellUi.languageDirectionHint')} />
              <LanguageDirectionSelect source={sourceLanguage} target={targetLanguage} sourceCodes={sourceLanguages} targetCodes={targetLanguages} unavailable={s2sModel ? undefined : modelOptions.languageUnavailable} requiredModels={modelOptions.requiredModels} disabled={switching}
                multiple={s2sModel ? undefined : { values: targets, change: ([primary, ...extraTargets]) =>
                  patch({ ...targetLanguagePatch(primary, targetLanguage), realtime: { extraTargets } }) }}
                onSourceChange={sourceLanguage => patch({ recognition: { sourceLanguage },
                  realtime: { extraTargets: targets.slice(1).filter(code => code !== sourceLanguage) } })} onTargetChange={value => patch(targetLanguagePatch(value, targetLanguage))}
                onSwap={targets.length === 1 && swappedLanguages ? () => patch({ recognition: { sourceLanguage: swappedLanguages.sourceLanguage }, translation: { targetLanguage: swappedLanguages.targetLanguage } }) : undefined} />
            </div>
            <RealtimePipelineFields className="nola-settings-field" choices={desktopS2sChoices(settings, credentials)} model={settings.realtime?.quickS2sModel} gatewayModel={defaultDesktopS2s(settings)}
              disabled={switching} onChange={quickS2sModel => patch({ realtime: { quickS2sModel } })} />
            <TextProcessingSceneField scene="quick-interpret" disabled={switching}
              asrModel={s2sModel ? '' : inheritedAsr ?? asr.binding}
              model={s2sModel || translationDisabled ? '' : inheritedMt ?? mt.binding} />
            {settings.realtime?.quickS2sModel === null ? <>
            <div className="nola-settings-field">
              <span><ModelAvailabilityLabel label={t('session.recognitionModel')} hint={t('gateway.asrHint')} /></span>
              <SettingSelect value={asr.binding} ariaLabel={t('session.recognitionModel')} isDisabled={switching}
                options={asrOptions} onChange={value => asr.select(value)} />
            </div>
            <div className="nola-settings-field">
              <span><ModelAvailabilityLabel label={t('session.translationModel')} hint={t('gateway.mtHint')} /></span>
              <SettingSelect value={translationValue} ariaLabel={t('session.translationModel')} isDisabled={switching}
                options={translationChoices} onChange={value => {
                  if (value === NO_TRANSLATION_LANGUAGE) patch(targetLanguagePatch(value, targetLanguage))
                  else mt.select(value)
                }} />
            </div>
            {speechEnabled ? <div className="nola-settings-field">
              <ModelAvailabilityLabel label={t('session.speechModel')} hint={t('gateway.ttsHint')} />
              <SettingSelect value={speechModel} ariaLabel={t('session.speechModel')} isDisabled={switching}
                options={speechModelOptions} onChange={value => patch(modelBindingPatch('tts', value, settings))} />
            </div> : null}
            </> : null}
          </FieldGroup>
          <FieldGroup className="nola-settings-fields">
            <h4 className="nola-settings-heading">{t('session.audioCaptionGroup')}</h4>
            <div className="nola-settings-field">
              <ModelAvailabilityLabel label={t('shellUi.audioSource')} hint={selectedSource.startsWith('process:') ? t('session.applicationAudioHint') : liveText(language, 'inputHint')} />
              <SettingSelect value={selectedSource} ariaLabel={t('shellUi.audioSource')} isDisabled={switching}
                options={[{ value: 'defaultOutput', label: t('shellUi.audioSystem') }, ...audioSourceOptions]}
                onChange={audioSource => patch({ recognition: { audioSource }, realtime: { virtualInputDeviceId: '' } })} />
            </div>
            <div className="nola-settings-field" data-slot="quick-speech">
              <ModelAvailabilityLabel label={t('session.speakTranslation')} hint={liveText(language, 'speakHint')} />
              <SettingSwitch ariaLabel={t('session.speakTranslation')} isSelected={speechEnabled} isDisabled={switching || translationDisabled}
                onChange={enabled => patch({ realtime: { outputMode: enabled ? 'speech' : 'translation' } })} />
            </div>
            <div className="nola-settings-field">
              <ModelAvailabilityLabel label={t('shellUi.showContent')} hint={liveText(language, 'displayHint')} />
              <ToggleGroup aria-label={t('shellUi.showContent')} value={[display]} onValueChange={([next]) => { if (next) patch({ overlay: { showSource: next !== 'translation', showTranslation: next !== 'source' } }) }}>
                  {!translationDisabled && <ToggleGroupItem value="both">{t('workspace.modeBoth')}</ToggleGroupItem>}
                  <ToggleGroupItem value="source">{t('workspace.modeSource')}</ToggleGroupItem>
                  {!translationDisabled && <ToggleGroupItem value="translation">{t('workspace.modeTranslation')}</ToggleGroupItem>}
              </ToggleGroup>
            </div>
            {!translationDisabled && <div className="nola-settings-field">
              <ModelAvailabilityLabel label={t('shellUi.layout')} hint={liveText(language, 'layoutHint')} />
              <ToggleGroup aria-label={t('shellUi.layout')} value={[config.layout]} onValueChange={([next]) => { if (next === 'rolling' || next === 'sentence') patch({ overlay: { layout: next } }) }}>
                  <ToggleGroupItem value="rolling">{t('workspace.layoutSplit')}</ToggleGroupItem>
                  <ToggleGroupItem value="sentence">{t('workspace.layoutSentence')}</ToggleGroupItem>
              </ToggleGroup>
            </div>}
            <div className="nola-settings-field">
              <ChoiceLabel label={t('session.keepAudio')} hint={t('session.keepAudioHint')} />
              <SettingSwitch ariaLabel={t('session.keepAudio')} isSelected={settings.recording.keepAudio} isDisabled={switching}
                onChange={keepAudio => patch({ recording: { keepAudio } })} />
            </div>
            {speechEnabled && targets.length > 1 && <div className="nola-settings-field">
              <ChoiceLabel label={liveText(language, 'speak')} />
              <LanguageSelect value={speechLanguage} codes={targets} label={liveText(language, 'speak')} disabled={switching}
                onChange={speechTargetLanguage => patch({ realtime: { speechTargetLanguage } })} />
            </div>}
            {speechEnabled && !s2sModel ? <div className="nola-settings-field">
              <ChoiceLabel id="quick-voice" label={t('workbench.voice')} hint={liveText(language, 'voiceHint')} />
              <TtsVoiceSelector usage="realtime" id="quick-voice" modelBinding={tts.binding} targetLanguage={speechLanguage}
                value={synthesisVoiceRef(settings)} disabled={switching}
                onChange={voiceRef => patch({ synthesis: { voiceRef } })} />
            </div> : null}
            {speechEnabled ? <div className="nola-settings-field">
              <ModelAvailabilityLabel label={t('session.speechOutputDevice')} hint={liveText(language, 'outputHint')} />
              <SettingSelect value={outputDevice} ariaLabel={t('session.speechOutputDevice')} isDisabled={switching}
                options={outputOptions} onChange={value => patch({ realtime: { speechOutputDeviceId: value === 'default' ? '' : value } })} />
            </div> : null}
          </FieldGroup>
        </CardContent>
      </Card>
    </div>
  )
}
