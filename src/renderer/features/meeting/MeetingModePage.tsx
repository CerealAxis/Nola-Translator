import { ObsCaptions } from '../workspace/ObsCaptions'
import { RunActionLabel } from '@/components/primitives/RunActionLabel'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Captions, CircleHelp, Copy, MessagesSquare } from 'lucide-react'
import { ALIYUN_LANGUAGES, ALIYUN_S2S_SPEECH_LANGUAGES } from '../../../shared/cloud-config'
import { normalizeLanguage } from '../../../shared/languages'
import { internalRealtimeResource, intersectLanguages, useModelOptions } from '@/model-options'
import { useAvailableModels, useGatewaySnapshot } from '@/available-models'
import { bindingIsLocal } from '../../../shared/model-gateway'
import { followGatewayBinding } from '../../../shared/model-policy'
import { TtsVoiceSelector } from '@/components/tts/TtsVoiceSelector'
import { useTtsCapabilities } from '@/components/tts/use-tts-capabilities'
import { ttsLanguageCompatibility } from '../../../shared/tts/compatibility'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { DEFAULT_MEETING_MODE, meetingAudioIssue, meetingModeSettingsSchema, type MeetingModeSettings, type MeetingModeSnapshot, type MeetingSurface } from '../../../shared/meeting-mode'
import { isVbCableEndpoint, meetingCable } from '../../../shared/virtual-audio'
import { DEFAULT_SETTINGS, defaultRealtimeS2s } from '../../../shared/settings'
import { PageHeader } from '@/components/primitives'
import { PageLoading } from '@/components/primitives/PageLoading'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { RealtimeProcessingField } from '../workspace/RealtimePipelineSelect'
import { Spinner } from '@/components/ui/spinner'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipHint, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n, type TranslationKey } from '@/i18n'
import { MEETING_READER_PATH, pathOf, useRoute } from '@/routes'
import { actions, getBridge, stores, useStore } from '@/store'
import { SettingSelect, type PickerOption } from '../settings/SettingsPage'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useVirtualCableInstaller } from '@/use-virtual-cable-installer'
import { MeetingStage } from './MeetingStage'
import { useMeetingErrorNotice } from './useMeetingErrorNotice'
import { ModelAvailabilityLabel } from '../workspace/ModelAvailabilityLabel'

const IDLE: MeetingModeSnapshot = { state: 'idle', passthroughActive: false }
type DeviceField = 'microphoneId' | 'headphonesId'
const deviceLabels = {
  microphoneId: 'meeting.microphone', headphonesId: 'meeting.headphones',
} as const

const gameSettingsKey = 'nola:game-voice-settings:v1'

export function useMeetingTranslation(surface: MeetingSurface = 'meeting', enabled = true) {
  const { t } = useI18n()
  const game = surface === 'game'
  const api = getBridge()?.meetingMode
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const saved = game ? undefined : settings.meetingMode
  const devices = useStore(stores.models, state => state.devices)
  const resources = useStore(stores.models, state => state.resources)
  const catalog = useAvailableModels()
  const gateway = useGatewaySnapshot()
  const ttsBinding = followGatewayBinding(settings, 'tts')
  const [draft, setDraft] = useState<MeetingModeSettings | undefined>(() => {
    if (!game) return undefined
    try {
      const stored = meetingModeSettingsSchema.parse(JSON.parse(localStorage.getItem(gameSettingsKey) ?? 'null'))
      return stored.uplinkSourceLanguage ? stored : { ...stored, captionScope: 'both' }
    } catch { return { ...DEFAULT_MEETING_MODE, captionScope: 'both' } }
  })
  const preferenceRevision = useRef({ captionScope: 0, showSpeaker: 0 })
  const [snapshot, setSnapshot] = useState(IDLE)
  const [statusLoading, setStatusLoading] = useState(true)
  const [deviceState, setDeviceState] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const [initialDevicesReady, setInitialDevicesReady] = useState(false)
  const configured = draft ?? saved ?? DEFAULT_MEETING_MODE
  const mode = game ? { ...configured,
    uplinkEnabled: true, downlinkEnabled: true,
    uplinkSourceLanguage: configured.uplinkSourceLanguage ?? configured.localLanguage,
    downlinkSourceLanguage: configured.downlinkSourceLanguage ?? configured.remoteLanguage,
    passthroughKey: settings.meetingMode?.passthroughKey ?? configured.passthroughKey } : configured
  const voiceFor = (key: 'uplinkVoiceRef' | 'downlinkVoiceRef') => {
    const ref = mode[key] ?? mode.voiceRef
    return !ref || ref.kind === 'preset' && ref.modelBinding !== ttsBinding ? { kind: 'engine-default' as const } : ref
  }
  const recognitionModel = followGatewayBinding(settings, 'asr')
  const translationModel = followGatewayBinding(settings, 'mt')
  const modelOptions = useModelOptions(recognitionModel, translationModel, mode.localLanguage, mode.remoteLanguage, true)
  const pending = statusLoading || snapshot.state === 'starting' || snapshot.state === 'stopping'
  const ownsSession = (snapshot.surface ?? 'meeting') === surface
  const running = ownsSession && snapshot.state === 'running'
  const canStop = ownsSession && (running || snapshot.state === 'unknown')
  const occupied = !ownsSession && ['running', 'starting', 'stopping', 'unknown'].includes(snapshot.state)
  const locked = pending || canStop || occupied || !api
  const refresh = useCallback(async () => {
    setDeviceState('loading')
    try { await actions.models.probeAudioDevices(); setDeviceState('loaded') }
    catch (cause) { setDeviceState('failed'); notifyError(t('meeting.deviceListFailed'), { cause }) }
    finally { setInitialDevicesReady(true) }
  }, [t])
  useEffect(() => {
    if (!api) {
      setStatusLoading(false)
      setSnapshot({ state: 'unknown', passthroughActive: false, error: { key: 'meeting.statusFailed' } })
      return
    }
    let alive = true
    let changed = false
    const off = api.onChanged(value => { changed = true; setStatusLoading(false); setSnapshot(value) })
    void api.snapshot().then(value => { if (alive && !changed) { setSnapshot(value) } })
      .catch(error => {
        if (alive && !changed) {
          notifyError(t('meeting.statusFailed'), { cause: error })
          setSnapshot({ state: 'unknown', passthroughActive: false })
        }
      }).finally(() => { if (alive) setStatusLoading(false) })
    return () => { alive = false; off() }
  }, [api])
  useEffect(() => {
    if (api && enabled) void refresh()
  }, [api, enabled, refresh])
  const { installLabel, canInstall, installing, install } = useVirtualCableInstaller()
  const activeOutput = canStop ? mode.uplinkOutputId : undefined
  const cable = meetingCable(activeOutput
    ? devices.filter(device => device.kind !== 'systemOutput' || device.deviceId === activeOutput)
    : devices)
  const cableRequired = mode.uplinkEnabled && !cable
  const routes = {
    microphoneId: devices.filter(device => device.kind === 'microphone' && !isVbCableEndpoint(device.name)),
    headphonesId: devices.filter(device => device.kind === 'systemOutput' && !isVbCableEndpoint(device.name)),
  }
  const applications = devices.filter(device => device.kind === 'processAudio')
  const hasDevice = (field: DeviceField) => routes[field].some(device => device.deviceId === mode[field])
  const directSpeech = mode.pipeline === 's2s' || mode.pipeline === 'auto' && !!defaultRealtimeS2s(settings)
  const speechModel = catalog.tts.find(model => model.binding === ttsBinding)
  const speechResource = internalRealtimeResource('tts', ttsBinding, settings, resources, gateway)
  const speechConfigured = bindingIsLocal(ttsBinding) ? !!speechResource : !!speechModel
  const { capabilities: speechCapabilities } = useTtsCapabilities(!directSpeech && speechConfigured ? ttsBinding : '')
  const speechLanguages = !speechConfigured ? [] : speechCapabilities
    ? modelOptions.translationTargetLanguages.filter(code => ttsLanguageCompatibility(speechCapabilities, code) !== 'incompatible')
    : speechModel?.targetLanguages ?? speechResource?.languages ?? []
  const recognitionSources = modelOptions.recognitionSourceLanguages.length === 1 && modelOptions.recognitionSourceLanguages[0] === 'auto' && modelOptions.recognitionProvider === 'aliyun'
    ? (game ? ['auto', ...ALIYUN_LANGUAGES] : ALIYUN_LANGUAGES) : modelOptions.recognitionSourceLanguages
  const sources = intersectLanguages(recognitionSources, modelOptions.translationSourceLanguages.length ? modelOptions.translationSourceLanguages : undefined)
  const targets = game ? modelOptions.translationTargetLanguages : intersectLanguages(modelOptions.translationTargetLanguages, speechLanguages)
  const codes = directSpeech ? ALIYUN_S2S_SPEECH_LANGUAGES : [...new Set([...sources, ...targets].map(normalizeLanguage))].filter(code => code !== 'auto' && code !== 'none')
  const canTranslate = (from: string, to: string) => sources.includes(from) && targets.includes(to) && modelOptions.supportsTranslation(from, to)
  const pairSupported = (local: string, remote: string) => local !== remote && (directSpeech
    ? codes.includes(local) && codes.includes(remote)
    : (!mode.uplinkEnabled || canTranslate(local, remote)) && (!mode.downlinkEnabled || canTranslate(remote, local)))
  const meetingCodes = game ? [] : codes
  const localWithCurrentRemote = meetingCodes.filter(code => pairSupported(code, mode.remoteLanguage))
  const remoteWithCurrentLocal = meetingCodes.filter(code => pairSupported(mode.localLanguage, code))
  const localCodes = localWithCurrentRemote.length ? localWithCurrentRemote : meetingCodes.filter(local => codes.some(remote => pairSupported(local, remote)))
  const remoteCodes = remoteWithCurrentLocal.length ? remoteWithCurrentLocal : meetingCodes.filter(remote => codes.some(local => pairSupported(local, remote)))
  const languageIssue = directSpeech ? undefined
    : (modelOptions.languageUnavailable === 'models' || !speechLanguages.length) ? 'models'
      : !pairSupported(mode.localLanguage, mode.remoteLanguage) ? 'pair' : undefined

  const gameDirections = game ? ([
    { from: 'uplinkSourceLanguage', to: 'remoteLanguage', label: t('suite.gameVoiceSend') },
    { from: 'downlinkSourceLanguage', to: 'localLanguage', label: t('suite.gameVoiceReceive') },
  ] as const).map(({ from, to, label }) => {
    const source = mode[from] ?? 'auto'
    const target = mode[to]
    const needsVoice = from === 'uplinkSourceLanguage' && !directSpeech
    const sourceCodes = directSpeech ? ['auto', ...codes] : sources
    const available = directSpeech ? codes : targets.filter(code => code !== 'none' && code !== 'auto' && (!needsVoice || speechLanguages.includes(code)))
    const supports = (a: string, b: string) => a !== b && (directSpeech || modelOptions.supportsTranslation(a, b))
    const targetCodes = available.filter(code => supports(source, code))
    const missingVoice = needsVoice && !speechLanguages.length
    const unavailable = !directSpeech && (modelOptions.languageUnavailable === 'models' || missingVoice) ? 'models' as const
      : !sourceCodes.includes(source) || !targetCodes.includes(target) ? 'pair' as const : undefined
    const swap = sourceCodes.includes(target) && available.includes(source) && supports(target, source)
      ? () => setDraft({ ...mode, [from]: target, [to]: source }) : undefined
    return { from, to, label, source, target, sourceCodes, targetCodes, missingVoice, unavailable, swap }
  }) : []

  const change = <Key extends keyof MeetingModeSettings>(key: Key, value: MeetingModeSettings[Key]) => {
    setDraft(previous => ({ ...mode, ...previous, [key]: value }))
    if (!game && (key === 'captionScope' || key === 'showSpeaker')) {
      const preference = key === 'captionScope' ? 'captionScope' : 'showSpeaker'
      const revision = ++preferenceRevision.current[preference]
      void actions.settings.updateSettings({ meetingMode: { ...mode, [key]: value } }).catch(error => {
        if (preferenceRevision.current[preference] === revision) {
          const restored = stores.settings.getState().settings?.meetingMode?.[preference] ?? mode[preference]
          setDraft(previous => previous ? { ...previous, [preference]: restored } : previous)
        }
        notifyError(t('errors.settingsSaveFailed'), { cause: error })
      })
    }
  }
  const select = (key: keyof MeetingModeSettings, label: TranslationKey, value: string, options: readonly PickerOption[], onChange: (value: string) => void, disabled: boolean) =>
    <Field key={key} className="nola-settings-field">
      <FieldLabel htmlFor={`meeting-${key}`}>{t(label)}</FieldLabel>
      <SettingSelect id={`meeting-${key}`} value={value} ariaLabel={t(label)} options={options} onChange={onChange} isDisabled={locked || disabled}
        onOpenChange={open => { if (open && deviceState !== 'loading') void refresh() }} />
    </Field>
  const deviceSelect = (key: DeviceField, disabled: boolean) => select(key, deviceLabels[key], routes[key].some(device => device.deviceId === mode[key]) ? mode[key] : '',
    [{ value: '', label: t('meeting.select'), isDisabled: true }, ...routes[key].map(device => ({
      value: device.deviceId, label: device.name,
    }))], value => change(key, value), disabled)

  const inputSourceOptions: PickerOption[] = [
    { value: '', label: t('meeting.select'), isDisabled: true },
    ...applications.map(device => ({ value: device.deviceId, label: device.name })),
  ]

  async function copyMicrophoneName(name: string) {
    try {
      await navigator.clipboard.writeText(name)
      notifySuccess(t('common.copied'))
    } catch (cause) {
      notifyError(t('meeting.copyFailed'), { cause })
    }
  }

  const run = async () => {
    if (!api) return
    if (!canStop) {
      if (occupied) { notifyError(t('meeting.busy')); return }
      if (cableRequired) { notifyError(t('meeting.cableRequired')); return }
      const route = { ...mode, uplinkOutputId: mode.uplinkEnabled ? cable?.playback.deviceId ?? '' : '',
        ...(!directSpeech && mode.uplinkEnabled && { uplinkVoiceRef: voiceFor('uplinkVoiceRef') }),
        ...(!directSpeech && !game && mode.downlinkEnabled && { downlinkVoiceRef: voiceFor('downlinkVoiceRef') }) }
      const audioIssue = meetingAudioIssue({ ...route,
        microphoneId: hasDevice('microphoneId') ? route.microphoneId : '',
        applicationId: applications.some(device => device.deviceId === route.applicationId) ? route.applicationId : '',
        headphonesId: hasDevice('headphonesId') ? route.headphonesId : '',
      }, surface)
      const invalid = gameDirections.find(item => item.unavailable)
      const sameLanguage = game ? invalid && invalid.source === invalid.target : mode.localLanguage === mode.remoteLanguage
      const unavailable = game ? invalid?.unavailable : languageIssue
      const issue = audioIssue ?? (sameLanguage ? 'meeting.differentLanguagesRequired'
        : unavailable === 'models' ? 'meeting.modelConfiguration'
        : unavailable === 'pair' || (!game && !pairSupported(mode.localLanguage, mode.remoteLanguage)) ? 'meeting.languageUnsupported' : undefined)
      if (issue) {
        notifyError(t(issue))
        return
      }
      setSnapshot({ state: 'starting', passthroughActive: false, surface })
      let saving = true
      try {
        if (game) localStorage.setItem(gameSettingsKey, JSON.stringify(route))
        else await actions.settings.updateSettings({ meetingMode: route })
        saving = false
        const started = await (game ? api.start(route, surface) : api.start(route))
        setSnapshot(started)
        if (game && started.state === 'running' && started.surface === 'game') {
          try {
            if (!await actions.settings.showOverlay('workspace')) notifyError(t('workspaceUi.overlayFailed'))
          } catch (cause) { notifyError(t('workspaceUi.overlayFailed'), { cause }) }
        }
        return started
      } catch (error) {
        notifyError(t(saving ? 'notice.save' : 'notice.start'), { cause: error })
        setSnapshot({ state: 'failed', passthroughActive: false })
      }
    } else if (canStop) {
      try { setSnapshot(await api.stop()) }
      catch (error) {
        notifyError(t(game ? 'notice.voice' : 'notice.meeting'), { cause: error, description: t(game ? 'notice.gameStopFailed' : 'meeting.stopFailed') })
      }
    }
  }
  useMeetingErrorNotice(ownsSession ? snapshot.error : undefined, game)

  const captionField = <Field className="nola-settings-field">
    <FieldLabel htmlFor="meeting-captionScope">{t('meeting.captionScope')}</FieldLabel>
    <SettingSelect id="meeting-captionScope" value={mode.captionScope} isDisabled={game && locked}
      ariaLabel={t('meeting.captionScope')} options={[
        { value: 'uplink', label: t(game ? 'suite.gameVoiceSend' : 'meeting.me') },
        { value: 'downlink', label: t(game ? 'suite.gameVoiceReceive' : 'meeting.remote') },
        { value: 'both', label: t('meeting.both') },
      ]} onChange={value => { if (value === 'uplink' || value === 'downlink' || value === 'both') change('captionScope', value) }} />
  </Field>
  const processingFields = <>
    {game ? gameDirections.map(({ from, to, label, source, target, sourceCodes, targetCodes, missingVoice, unavailable, swap }) =>
      <Field key={from} className="nola-settings-field nola-language-pair-field">
        <FieldLabel>{label}</FieldLabel>
        <LanguageDirectionSelect source={source} target={target} sourceCodes={sourceCodes} targetCodes={targetCodes}
          sourceLabel={label + ' ' + t('session.sourceLanguage')} targetLabel={label + ' ' + t('session.targetLanguage')}
          unavailable={unavailable} requiredModels={[...modelOptions.requiredModels, ...(missingVoice ? ['TTS'] : [])]}
          disabled={locked} onSourceChange={value => change(from, value)} onTargetChange={value => change(to, value)} onSwap={swap} />
      </Field>) : <Field className="nola-settings-field nola-language-pair-field">
      <ModelAvailabilityLabel label={t('shellUi.languageDirection')} hint={t('meeting.languageDirectionHint')} />
      <LanguageDirectionSelect source={mode.localLanguage} target={mode.remoteLanguage} sourceCodes={localCodes} targetCodes={remoteCodes}
        unavailable={languageIssue} requiredModels={[...modelOptions.requiredModels, ...(!speechLanguages.length ? ['TTS'] : [])]} disabled={locked}
        sourceLabel={t('meeting.localLanguage')} targetLabel={t('meeting.remoteLanguage')}
        onSourceChange={value => change('localLanguage', value)} onTargetChange={value => change('remoteLanguage', value)}
        onSwap={localCodes.includes(mode.remoteLanguage) && remoteCodes.includes(mode.localLanguage) ? () => setDraft(previous => ({ ...(previous ?? mode), localLanguage: mode.remoteLanguage, remoteLanguage: mode.localLanguage })) : undefined} />
    </Field>}
    <RealtimeProcessingField id={game ? "game-voice-pipeline" : "meeting-pipeline"} className="nola-settings-field" disabled={locked} value={mode.pipeline === 'auto' ? 'default' : mode.pipeline} onChange={value => change('pipeline', value === 'default' ? 'auto' : value)} />
  </>
  const voiceFields = <>
    {!directSpeech && ([
      { enabled: mode.uplinkEnabled, key: 'uplinkVoiceRef', target: mode.remoteLanguage, label: 'meeting.uplinkVoice' },
      { enabled: mode.downlinkEnabled, key: 'downlinkVoiceRef', target: mode.localLanguage, label: 'meeting.downlinkVoice' },
    ] as const).filter(item => !game || item.key === 'uplinkVoiceRef').map(({ enabled, key, target, label }) => <Field key={key} className="nola-settings-field">
      <FieldLabel htmlFor={key}>{t(label)}</FieldLabel>
      <TtsVoiceSelector usage="realtime" id={key} label={t(label)} modelBinding={speechConfigured ? ttsBinding : ''} targetLanguage={target}
        value={voiceFor(key)} onChange={value => change(key, value)} disabled={locked || !enabled} />
    </Field>)}
  </>
  const deviceFields = <>
    {deviceSelect('microphoneId', !mode.uplinkEnabled)}
    {select('applicationId', 'session.processSelection', applications.some(device => device.deviceId === mode.applicationId) ? mode.applicationId : '', inputSourceOptions, value => change('applicationId', value), !mode.downlinkEnabled)}
    <Field className="nola-settings-field">
      <div className="inline-flex items-center gap-1">
        <FieldLabel htmlFor="meeting-virtual-microphone">{t('session.virtualCableRouting')}</FieldLabel>
        {!game && (
          <TooltipHint content={t('meeting.virtualMicrophoneHint')}>
            <button type="button" className="inline-flex shrink-0 text-muted" aria-label={t('session.virtualCableRouting')}>
              <CircleHelp className="size-3.5" aria-hidden="true" />
            </button>
          </TooltipHint>
        )}
      </div>
      {cable ? <InputGroup>
        <InputGroupInput id="meeting-virtual-microphone" value={cable.microphone.name} readOnly disabled={!mode.uplinkEnabled} className="truncate" />
        <InputGroupAddon align="inline-end">
          <Tooltip>
            <TooltipTrigger render={<Button type="button" variant="bare" size="icon-sm" aria-label={t('meeting.copyDevice')} disabled={!mode.uplinkEnabled}
              onClick={() => void copyMicrophoneName(cable.microphone.name)}><Copy aria-hidden="true" /></Button>} />
            <TooltipContent>{t('meeting.copyDevice')}</TooltipContent>
          </Tooltip>
        </InputGroupAddon>
      </InputGroup> : <Button id="meeting-virtual-microphone" type="button" variant="secondary"
        disabled={locked || installing || !mode.uplinkEnabled || deviceState === 'loading' || !canInstall}
        onClick={() => void install()}>
        {installing && <Spinner data-icon="inline-start" />}
        {installLabel}
      </Button>}
    </Field>
  </>
  const rules = <TextProcessingSceneField scene={game ? 'game:voice' : 'meeting'} disabled={locked}
    asrModel={directSpeech ? '' : recognitionModel} model={directSpeech ? '' : translationModel} />
  const fields = game ? <>
    {processingFields}{captionField}{voiceFields}{deviceFields}{rules}
  </> : <>
    <FieldGroup className="nola-settings-fields">
      <h4 className="nola-settings-heading">{t('session.processingGroup')}</h4>
      {processingFields}
      {rules}
    </FieldGroup>
    <FieldGroup className="nola-settings-fields">
      <h4 className="nola-settings-heading">{t('session.audioCaptionGroup')}</h4>
      <Field className="nola-settings-field"><FieldLabel htmlFor="meeting-send">{t('meeting.sendDirection')}</FieldLabel><Switch id="meeting-send" checked={mode.uplinkEnabled} onCheckedChange={value => change('uplinkEnabled', value)} disabled={locked}><SwitchThumb /></Switch></Field>
      <Field className="nola-settings-field"><FieldLabel htmlFor="meeting-receive">{t('meeting.receiveDirection')}</FieldLabel><Switch id="meeting-receive" checked={mode.downlinkEnabled} onCheckedChange={value => change('downlinkEnabled', value)} disabled={locked}><SwitchThumb /></Switch></Field>
      {deviceFields}
      {deviceSelect('headphonesId', !mode.downlinkEnabled)}
      {voiceFields}
      {captionField}
      <Field className="nola-settings-field"><FieldLabel htmlFor="meeting-speakers">{t('meeting.showSpeaker')}</FieldLabel><Switch id="meeting-speakers" checked={mode.showSpeaker} onCheckedChange={value => change('showSpeaker', value)}><SwitchThumb /></Switch></Field>
    </FieldGroup>
  </>
  return { fields, translationModel, directSpeech, run, mode, snapshot, running, canStop, pending, occupied, installing, cableRequired, loading: !!api && (statusLoading || !initialDevicesReady), available: !!api }
}

export function MeetingModePage() {
  const { t } = useI18n()
  const { navigate } = useRoute()
  const { fields, run, mode, snapshot, canStop, pending, occupied, installing, cableRequired, loading, available } = useMeetingTranslation()
  if (loading) return <PageLoading />
  return <section data-slot="meeting-page" className="flex min-w-0 flex-col gap-6">
    <PageHeader title={t('meeting.title')} subtitle={t('meeting.pageDescription')} actions={<>
      <Button variant="secondary" onClick={() => navigate(MEETING_READER_PATH)}><MessagesSquare data-icon="inline-start" />{t('meeting.conversation')}</Button>
      <Button variant="secondary" onClick={() => void actions.settings.showOverlay('workspace').then(opened => { if (opened === false) notifyError(t('workspaceUi.overlayFailed')) }).catch(error => notifyError(t('workspaceUi.overlayFailed'), { cause: error }))}><Captions data-icon="inline-start" />{t('workspaceUi.openOverlay')}</Button>
      <ObsCaptions meeting />
      <Button variant={canStop ? 'danger' : 'default'} disabled={!available || pending || occupied || installing || !canStop && cableRequired} onClick={() => void run().then(started => {
        if (started?.state === 'running' && window.location.hash === pathOf('meeting')) navigate(MEETING_READER_PATH)
      })}>
        <RunActionLabel active={canStop || snapshot.state === 'stopping'} busy={pending} />
      </Button>
    </>} />
    <MeetingStage mode={mode} snapshot={snapshot.surface === 'game' ? IDLE : snapshot} />
    <Card data-slot="meeting-settings" className="nola-section-card nola-settings-card nola-meeting-settings">
      <CardContent className="nola-settings-content">{fields}</CardContent>
    </Card>
  </section>
}
