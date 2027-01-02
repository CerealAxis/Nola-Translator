import { RunActionLabel } from '@/components/primitives/RunActionLabel'
import { modelBindingPatch, resolveModelBinding, savedBindingOf, useAvailableModels } from '@/available-models'
import { canSpeak } from '@/components/tts/use-voice-compatibility'
import { quickGatewayBinding } from '../../../shared/model-policy'
import { synthesisVoiceRef } from '../../../shared/tts/settings-migration'
import { useModelOptions } from '@/model-options'
import { useEffect, useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { HelpTooltip } from '@/components/primitives/HelpTooltip'
import { liveText } from '@/i18n/live-translation'
import { defaultDesktopS2s, desktopS2sChoices, quickTargets, directSources, directTargets, isDirectTranslator } from '../../../shared/live-translation'

import { DEFAULT_SETTINGS, NO_TRANSLATION_LANGUAGE } from '@/bridge'
import type { AudioDevice, AudioSourceOption, SessionConfig } from '@/bridge'
import { notifyError, notifyGatewayStartIssue, notifyInfo } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import type { UiLanguage } from '@/i18n'
import { autoMeetingTitle, nextDaySequence } from '@/meeting-format'
import { getBridge, stores, useStore } from '@/store'
import { translationFieldsOf } from '@/session-config'
import { ALIYUN_LANGUAGES, ALIYUN_S2S_SPEECH_LANGUAGES, recognitionFieldsOf, remoteSourceLanguages } from '../../../shared/cloud-config'
import { vbCablePair } from '../../../shared/virtual-audio'

export interface SetupDraft {
  title: string
  replaceId?: string
}

export interface SessionSetupDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  draft: SetupDraft
  onDraftChange: (draft: SetupDraft) => void
  devices: readonly AudioDevice[]
  /** Used to format the default meeting title. */
  language: UiLanguage
  onSubmit: (config: SessionConfig) => void
}

const REVEAL_OUTPUT_DEVICES = 'reveal-output-devices'

export function useSpeechOutputDevices(onChange: (deviceId: string) => void) {
  const { t, language } = useI18n()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [revealing, setRevealing] = useState(false)
  useEffect(() => {
    const mediaDevices = navigator.mediaDevices
    if (!mediaDevices?.enumerateDevices) return
    let mounted = true
    const read = (): void => {
      void mediaDevices.enumerateDevices().then(all => {
        if (mounted) setDevices(explicitOutputDevices(all))
      }).catch(() => { if (mounted) setDevices([]) })
    }
    read()
    mediaDevices.addEventListener?.('devicechange', read)
    return () => { mounted = false; mediaDevices.removeEventListener?.('devicechange', read) }
  }, [])
  const select = async (deviceId: string) => {
    if (deviceId !== REVEAL_OUTPUT_DEVICES) {
      onChange(deviceId === 'default' ? '' : deviceId)
      return
    }
    if (revealing) return
    setRevealing(true)
    let stream: MediaStream | undefined
    try {
      const media = navigator.mediaDevices
      stream = await media.getUserMedia({ audio: true })
      setDevices(explicitOutputDevices(await media.enumerateDevices()))
    } catch (cause) {
      notifyError(t('meeting.deviceListFailed'), { cause })
    } finally {
      stream?.getTracks().forEach(track => track.stop())
      setRevealing(false)
    }
  }
  const accessOptions = devices.some(device => device.deviceId !== 'communications') || !navigator.mediaDevices?.getUserMedia
    ? [] : [{ value: REVEAL_OUTPUT_DEVICES, label: liveText(language, 'revealOutputs'), isDisabled: revealing }]
  return { devices, accessOptions, select }
}

function explicitOutputDevices(devices: readonly MediaDeviceInfo[]) {
  return devices.filter(device => device.kind === 'audiooutput' && device.deviceId && device.deviceId !== 'default')
}

export function SessionSetupDialog({
  isOpen,
  onOpenChange,
  draft,
  onDraftChange,
  devices,
  language,
  onSubmit,
}: SessionSetupDialogProps) {
  const { t } = useI18n()
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const credentials = useStore(stores.models, state => state.credentials)
  const meetings = useStore(stores.meetings, state => state.meetings)
  const inheritedAsr = quickGatewayBinding(settings, 'asr')
  const inheritedMt = quickGatewayBinding(settings, 'mt')
  const modelOptions = useModelOptions(inheritedAsr, inheritedMt)
  const catalog = useAvailableModels()
  const { realtime, recognition, translation } = settings
  const targetLanguage = translation.targetLanguage
  const translationEnabled = targetLanguage !== NO_TRANSLATION_LANGUAGE
  const outputMode = !translationEnabled ? 'source' : realtime?.outputMode === 'speech' ? 'speech' : 'translation'
  const s2sModel = translationEnabled
    ? realtime?.quickS2sModel === undefined ? defaultDesktopS2s(settings) : realtime.quickS2sModel
    : null
  const needsMt = translationEnabled && !s2sModel
  const asr = resolveModelBinding('asr', savedBindingOf('asr', settings), catalog.asr, inheritedAsr)
  const mt = resolveModelBinding('mt', savedBindingOf('mt', settings), catalog.mt, inheritedMt)
  const tts = resolveModelBinding('tts', savedBindingOf('tts', settings), catalog.tts, quickGatewayBinding(settings, 'tts'))
  const voiceRef = synthesisVoiceRef(settings, tts.binding)
  const effectiveRecognition = s2sModel && !isDirectTranslator(s2sModel)
    ? { ...recognition, provider: 'aliyun' as const, aliyunModel: s2sModel }
    : { ...recognition, ...modelBindingPatch('asr', asr.binding, settings).recognition }
  const sourceLanguages = isDirectTranslator(s2sModel) ? directSources(s2sModel) : s2sModel ? remoteSourceLanguages(effectiveRecognition) : modelOptions.sourceLanguages
  const sourceLanguage = s2sModel && !sourceLanguages.includes(recognition.sourceLanguage) ? 'auto' : recognition.sourceLanguage
  const unsupportedSource = (!!s2sModel || !asr.unavailable) && !sourceLanguages.includes(sourceLanguage)
  const s2sReady = !s2sModel || desktopS2sChoices(settings, credentials).includes(s2sModel)
  const { targets, speechLanguage } = quickTargets(settings, targetLanguage, !!s2sModel, modelOptions.targetLanguages)
  const s2sTargets: readonly string[] = isDirectTranslator(s2sModel) ? directTargets(s2sModel, sourceLanguage) : outputMode === 'speech' ? ALIYUN_S2S_SPEECH_LANGUAGES : ALIYUN_LANGUAGES
  const s2sTargetValid = !s2sModel || s2sTargets.includes(targetLanguage)
  const incompatible = needsMt && !mt.unavailable
    && targets.some(code => !modelOptions.supportsTranslation(sourceLanguage, code))
  const audioSource = realtime?.virtualInputDeviceId
    ? { kind: 'virtualInput' as const, deviceId: realtime.virtualInputDeviceId }
    : audioSourceFrom(devices.find(device => device.deviceId === recognition.audioSource), recognition.audioSource)
  const speechOutputDeviceId = realtime?.speechOutputDeviceId ?? ''
  const missingExplicitOutput = outputMode === 'speech' && audioSource.kind === 'virtualInput'
    && (!speechOutputDeviceId || speechOutputDeviceId === 'default')
  const validationIssue = outputMode === 'speech' && audioSource.kind === 'systemOutput' ? 'errors.systemAudioSpeechUnavailable'
    : unsupportedSource ? 'modelConfig.sourceUnsupported' : incompatible ? 'modelConfig.incompatibleTitle'
    : s2sModel && !s2sReady ? 'session.s2sModelRequired'
      : !s2sTargetValid ? outputMode === 'speech' ? 'session.speechLanguageUnavailable' : 'errors.translationUnsupportedLanguagePair'
        : missingExplicitOutput ? 'session.explicitSpeechOutput' : undefined

  // Keep the title empty until edited so the session can assign its own sequence.
  const previewName = useMemo(() => {
    const now = Date.now()
    return autoMeetingTitle(now, nextDaySequence(meetings, now), language)
  }, [meetings, language])

  async function submit() {
    if (validationIssue) { notifyError(t(validationIssue)); return }
    const missing = !s2sModel && asr.unavailable ? 'asr'
      : needsMt && mt.unavailable ? 'mt'
        : !s2sModel && outputMode === 'speech' && tts.unavailable ? 'tts' : undefined
    if (missing) {
      await notifyGatewayStartIssue(t, missing, { asr, mt, tts }[missing].binding)
      return
    }
    if (outputMode === 'speech' && !s2sModel && getBridge()?.voices &&
      !await canSpeak(language, tts.binding, speechLanguage, voiceRef)) return
    for (const replacement of [s2sModel ? null : asr.replaced, needsMt ? mt.replaced : null]) {
      if (replacement) notifyInfo(t('gateway.modelSwitched', { name: replacement.name }))
    }
    const translationPatch = modelBindingPatch('mt', mt.binding, settings).translation
    const effectiveTranslation = { ...translation, ...translationPatch, fallback: { ...translation.fallback, ...translationPatch?.fallback } }
    onSubmit({
      audioSource,
      s2sModel,
      recognitionMode: 'realtime',
      recognitionModelId: effectiveRecognition.modelId,
      ...(!s2sModel ? { recognitionBinding: asr.binding } : {}),
      ...(needsMt ? { translationBinding: mt.binding } : {}),
      ...recognitionFieldsOf(effectiveRecognition),
      sourceLanguage,
      ...(s2sModel ? { targetLanguages: [targetLanguage], translationProvider: 'recognition' as const }
        : { ...translationFieldsOf(effectiveTranslation, { enabled: translationEnabled, targetLanguage }),
            ...(needsMt ? { targetLanguages: targets } : {}) }),
      outputMode,
      captionsEnabled: outputMode !== 'speech' || realtime?.captionsEnabled !== false,
      ...(outputMode === 'speech' ? { speechOutputDeviceId, speechTargetLanguage: speechLanguage } : {}),
      ...(outputMode === 'speech' && !s2sModel ? {
        speechModelId: tts.binding.replace(/^resource:/, ''),
        speechVoiceRef: voiceRef,
      } : {}),
    })
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl border border-border">
        <DialogHeader><DialogTitle>{draft.replaceId ? liveText(language, 'apply') : t('session.title')}</DialogTitle></DialogHeader>
        <div className="nola-dialog-body flex flex-col gap-[var(--field-gap)]">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1">
              <Label htmlFor="session-name">{t('session.name')}</Label>
              <HelpTooltip label={t('session.name')}>{t('session.nameHint')}</HelpTooltip>
            </div>
            <Input id="session-name" maxLength={120} placeholder={previewName} value={draft.title} onChange={event => onDraftChange({ ...draft, title: event.target.value })} />
          </div>
          {settings.recording.keepAudio && <p className="type-muted">{t('session.saveRecordHint')}</p>}
        </div>
        <DialogFooter>
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>{t('session.cancel')}</Button>
          <Button size="sm" onClick={submit} tooltip={draft.replaceId ? liveText(language, 'restartHint') : undefined}>
            {draft.replaceId ? liveText(language, 'next') : <RunActionLabel />}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function audioSourceFrom(option: Pick<AudioSourceOption, 'kind' | 'deviceId' | 'name'> | undefined, fallbackValue: string): SessionConfig['audioSource'] {
  if (fallbackValue.startsWith('process:')) return { kind: 'processAudio', deviceId: fallbackValue }
  if (!option && /^(wasapi|linux|darwin):microphone:/.test(fallbackValue)) return { kind: 'microphone', deviceId: fallbackValue }
  if (!option && /^(wasapi|linux|darwin):systemOutput:/.test(fallbackValue)) return { kind: 'systemOutput', deviceId: fallbackValue }
  if (!option || option.kind === 'defaultOutput' || option.deviceId === null) return { kind: 'defaultOutput' }
  if (option.kind === 'microphone' && vbCablePair(option.name, 'Output')) return { kind: 'virtualInput', deviceId: option.deviceId }
  return { kind: option.kind, deviceId: option.deviceId }
}
