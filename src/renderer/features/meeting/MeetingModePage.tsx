import { ShareCaptions } from '../workspace/ShareCaptions'
import { ObsCaptions } from '../workspace/ObsCaptions'
import { RunActionLabel } from '@/components/primitives/RunActionLabel'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Select as SelectPrimitive } from '@base-ui/react/select'
import { Select, SelectContent, SelectItem } from '@/components/ui/select'
import { ChevronDown, Copy, MessagesSquare } from 'lucide-react'
import { ALIYUN_LANGUAGES, ALIYUN_S2S_SPEECH_LANGUAGES } from '../../../shared/cloud-config'
import { normalizeLanguage } from '../../../shared/languages'
import { intersectLanguages, useModelOptions } from '@/model-options'
import { followGatewayBinding } from '../../../shared/model-policy'
import { TtsVoiceSelector } from '@/components/tts/TtsVoiceSelector'
import { canSpeak } from '@/components/tts/use-voice-compatibility'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { DEFAULT_MEETING_MODE, gameSettingsKey, meetingAudioIssue, meetingModeSettingsSchema, type MeetingModeSettings, type MeetingModeSnapshot, type MeetingSurface } from '../../../shared/meeting-mode'
import { isVbCableEndpoint, meetingCables } from '../../../shared/virtual-audio'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { directSource, directSources, directTargets, isDirectTranslator, meetingS2sModel } from '../../../shared/live-translation'
import { PageHeader } from '@/components/primitives'
import { PageLoading } from '@/components/primitives/PageLoading'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldGroup } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { RealtimeProcessingField } from '../workspace/RealtimePipelineSelect'
import { Spinner } from '@/components/ui/spinner'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n, type TranslationKey } from '@/i18n'
import { MEETING_READER_PATH, pathOf, useRoute } from '@/routes'
import { actions, getBridge, stores, useStore } from '@/store'
import { SettingSelect, type PickerOption } from '../settings/SettingsControls'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useVirtualCableInstaller } from '@/use-virtual-cable-installer'
import { MeetingReader } from './MeetingReader'
import { MeetingStage } from './MeetingStage'
import { useMeetingErrorNotice } from './useMeetingErrorNotice'
import { ModelAvailabilityLabel } from '../workspace/ModelAvailabilityLabel'
import { useMeetingCopy } from './meeting-copy'
import { liveText } from '@/i18n/live-translation'
import { ChoiceLabel as MeetingLabel } from '@/components/primitives/ChoiceField'
import { TranslationOutputTabs } from '../workspace/TranslationOutputTabs'
import { useFaceConversation } from './FaceConversation'

const IDLE: MeetingModeSnapshot = { state: 'idle', passthroughActive: false }
type DeviceField = 'microphoneId' | 'headphonesId'
const deviceLabels = {
  microphoneId: 'meeting.microphone', headphonesId: 'meeting.headphones',
} as const


export function useMeetingTranslation(surface: MeetingSurface = 'meeting', enabled = true) {
  const copy = useMeetingCopy()
  const { t, language } = useI18n()
  const game = surface === 'game'
  const api = getBridge()?.meetingMode
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const devices = useStore(stores.models, state => state.devices)
  const ttsBinding = followGatewayBinding(settings, 'tts')
  const [gameSaved, setGameSaved] = useState<MeetingModeSettings | undefined>(() => {
    if (!game) return undefined
    try {
      const stored = meetingModeSettingsSchema.parse(JSON.parse(localStorage.getItem(gameSettingsKey) ?? 'null'))
      return stored.uplinkSourceLanguage ? stored : { ...stored, captionScope: 'both' }
    } catch { return { ...DEFAULT_MEETING_MODE, captionScope: 'both' } }
  })
  const saved = game ? gameSaved : settings.meetingMode
  const initial = !game && saved?.offline && saved.speechEnabled === undefined
    ? { ...saved, uplinkEnabled: true, captionScope: 'both' as const } : saved
  const [draft, setDraft] = useState<MeetingModeSettings>()
  const [applying, setApplying] = useState(false)
  const [edited, setEdited] = useState(false)
  const previousMode = useRef<MeetingModeSettings | undefined>(undefined)
  const [snapshot, setSnapshot] = useState(IDLE)
  const [statusLoading, setStatusLoading] = useState(true)
  const [deviceState, setDeviceState] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const [initialDevicesReady, setInitialDevicesReady] = useState(false)
  const configured = draft ?? initial ?? DEFAULT_MEETING_MODE
  const mode = game ? { ...configured,
    offline: false, saveTranscript: false, uplinkEnabled: true, downlinkEnabled: true,
    uplinkSourceLanguage: configured.uplinkSourceLanguage ?? configured.localLanguage,
    downlinkSourceLanguage: configured.downlinkSourceLanguage ?? configured.remoteLanguage,
    passthroughKey: settings.meetingMode?.passthroughKey ?? configured.passthroughKey } : configured
  const voiceFor = (key: 'uplinkVoiceRef' | 'downlinkVoiceRef') => {
    const ref = mode[key] ?? mode.voiceRef
    return !ref || ref.kind === 'preset' && ref.modelBinding !== ttsBinding ? { kind: 'engine-default' as const } : ref
  }
  const recognitionModel = followGatewayBinding(settings, 'asr')
  const translationModel = followGatewayBinding(settings, 'mt')
  const modelOptions = useModelOptions(recognitionModel, translationModel, mode.localLanguage, mode.remoteLanguage)
  const pending = applying || statusLoading || snapshot.state === 'starting' || snapshot.state === 'stopping'
  const ownsSession = (snapshot.surface ?? 'meeting') === surface
  const running = ownsSession && snapshot.state === 'running'
  const canStop = ownsSession && (running || snapshot.state === 'unknown')
  const occupied = !ownsSession && ['running', 'starting', 'stopping', 'unknown'].includes(snapshot.state)
  const locked = pending || (canStop && !running) || occupied || !api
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
  useEffect(() => {
    if (!api || !enabled || mode.offline || !mode.downlinkEnabled || !mode.applicationId || running) return
    // Keep the selected process token alive while the user sets up the other devices.
    const timer = window.setInterval(() => {
      void actions.models.probeAudioDevices().catch(() => undefined)
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [api, enabled, mode.offline, mode.downlinkEnabled, mode.applicationId, running])
  const { installLabel, canInstall, installing, install } = useVirtualCableInstaller()
  const cables = meetingCables(devices)
  const selectedCable = cables.find(pair => pair.playback.deviceId === mode.uplinkOutputId)
  const cable = selectedCable ?? cables.at(0)
  const hasDirections = mode.uplinkEnabled || mode.downlinkEnabled
  const speech = game || mode.speechEnabled !== false
  const captionsEnabled = !speech || game || mode.captionsEnabled !== false
  const direction = !mode.uplinkEnabled && !mode.downlinkEnabled ? ''
    : !mode.uplinkEnabled ? 'downlink' : !mode.downlinkEnabled ? 'uplink' : 'both'
  const needsCable = !mode.offline && speech && mode.uplinkEnabled
  const cableRequired = needsCable && !cable
  const routes = {
    microphoneId: devices.filter(device => device.kind === 'microphone' && !isVbCableEndpoint(device.name)),
    headphonesId: devices.filter(device => device.kind === 'systemOutput' && !isVbCableEndpoint(device.name)),
  }
  const applications = devices.filter(device => device.kind === 'processAudio')
  const hasDevice = (field: DeviceField) => routes[field].some(device => device.deviceId === mode[field])
  const s2sModel = meetingS2sModel(settings, mode.pipeline)
  const directSpeech = !!s2sModel
  const directLanguages = isDirectTranslator(s2sModel) ? directTargets(s2sModel) : undefined
  const recognitionSources = modelOptions.recognitionSourceLanguages.length === 1 && modelOptions.recognitionSourceLanguages[0] === 'auto' && modelOptions.recognitionProvider === 'aliyun'
    ? (game ? ['auto', ...ALIYUN_LANGUAGES] : ALIYUN_LANGUAGES) : modelOptions.recognitionSourceLanguages
  const sources = intersectLanguages(recognitionSources, modelOptions.translationSourceLanguages.length ? modelOptions.translationSourceLanguages : undefined)
  const targets = modelOptions.translationTargetLanguages
  const codes: readonly string[] = directSpeech ? directLanguages ?? ALIYUN_LANGUAGES : [...new Set([...sources, ...targets].map(normalizeLanguage))].filter(code => code !== 'auto' && code !== 'none')
  const canTranslate = (from: string, to: string) => sources.includes(from) && targets.includes(to) && modelOptions.supportsTranslation(from, to)
  const pairSupported = (local: string, remote: string) => local !== remote && (directSpeech
    ? codes.includes(local) && codes.includes(remote) && (!isDirectTranslator(s2sModel) || directTargets(s2sModel, local).includes(remote))
    : (!mode.uplinkEnabled || canTranslate(local, remote)) && (!mode.downlinkEnabled || canTranslate(remote, local)))
  const meetingCodes = game ? [] : codes
  const localWithCurrentRemote = meetingCodes.filter(code => pairSupported(code, mode.remoteLanguage))
  const remoteWithCurrentLocal = meetingCodes.filter(code => pairSupported(mode.localLanguage, code))
  const localCodes = localWithCurrentRemote.length ? localWithCurrentRemote : meetingCodes.filter(local => codes.some(remote => pairSupported(local, remote)))
  const remoteCodes = remoteWithCurrentLocal.length ? remoteWithCurrentLocal : meetingCodes.filter(remote => codes.some(local => pairSupported(local, remote)))
  const languageIssue = !directSpeech && modelOptions.languageUnavailable === 'models' ? 'models'
    : !pairSupported(mode.localLanguage, mode.remoteLanguage) ? 'pair' : undefined

  const receiveOnly = !mode.uplinkEnabled && mode.downlinkEnabled
  const primary = receiveOnly ? mode.localLanguage : mode.remoteLanguage
  const primaryCodes = receiveOnly ? localCodes : remoteCodes
  const extraCodes = game || directSpeech ? [] : targets.filter(code =>
    code !== 'auto' && code !== 'none' && code !== mode.localLanguage && code !== mode.remoteLanguage
    && (!mode.uplinkEnabled || canTranslate(mode.localLanguage, code))
    && (!mode.downlinkEnabled || canTranslate(mode.remoteLanguage, code)))
  const extras = (mode.extraTargets ?? []).filter(code => extraCodes.includes(code))
  const gameDirections = game ? ([
    { from: 'uplinkSourceLanguage', to: 'remoteLanguage', label: t('suite.gameVoiceSend') },
    { from: 'downlinkSourceLanguage', to: 'localLanguage', label: t('suite.gameVoiceReceive') },
  ] as const).map(({ from, to, label }) => {
    const source = isDirectTranslator(s2sModel) ? directSource(s2sModel, mode[from] ?? 'auto') : mode[from] ?? 'auto'
    const target = mode[to]
    const sourceCodes = isDirectTranslator(s2sModel) ? directSources(s2sModel) : directSpeech ? ['auto', ...codes] : sources
    const available = directSpeech ? codes : targets.filter(code => code !== 'none' && code !== 'auto')
    const supports = (a: string, b: string) => a !== b && (isDirectTranslator(s2sModel)
      ? directTargets(s2sModel, a).includes(b) : directSpeech || modelOptions.supportsTranslation(a, b))
    const targetCodes = available.filter(code => supports(source, code))
    const unavailable = !directSpeech && modelOptions.languageUnavailable === 'models' ? 'models' as const
      : !sourceCodes.includes(source) || !targetCodes.includes(target) ? 'pair' as const : undefined
    const swap = sourceCodes.includes(target) && available.includes(source) && supports(target, source)
      ? () => edit({ [from]: target, [to]: source }) : undefined
    return { from, to, label, source, target, sourceCodes, targetCodes, unavailable, swap }
  }) : []

  function switchMode(offline: boolean) {
    if (!!mode.offline === offline) return
    const previous = previousMode.current
    previousMode.current = mode
    if (previous) { setDraft(previous); return }
    const defaultId = (field: DeviceField) => hasDevice(field) ? mode[field]
      : (routes[field].find(device => device.isDefault) ?? routes[field][0])?.deviceId ?? ''
    setDraft(offline
      ? { ...mode, offline, uplinkEnabled: true, downlinkEnabled: true, captionScope: 'both',
          microphoneId: defaultId('microphoneId'), headphonesId: defaultId('headphonesId') }
      : { ...mode, offline, uplinkEnabled: true, downlinkEnabled: true })
  }

  function edit(patch: Partial<MeetingModeSettings>) {
    setDraft(previous => ({ ...(previous ?? mode), ...patch }))
    if (running) setEdited(true)
  }
  const change = <Key extends keyof MeetingModeSettings>(key: Key, value: MeetingModeSettings[Key]) => {
    edit({ [key]: value })
  }
  const select = (key: DeviceField | 'applicationId', label: TranslationKey, value: string, options: readonly PickerOption[], onChange: (value: string) => void) =>
    <Field key={key} className="nola-settings-field">
      <MeetingLabel id={`meeting-${key}`} label={t(label)} hint={key === 'applicationId'
        ? copy('applicationHint') : liveText(language, key === 'microphoneId' ? 'micHint' : 'outputHint')} />
      <SettingSelect id={`meeting-${key}`} value={value} ariaLabel={t(label)} options={options} onChange={onChange} isDisabled={locked}
        onOpenChange={open => { if (open && deviceState !== 'loading') void refresh() }} />
    </Field>
  const deviceSelect = (key: DeviceField) => select(key, deviceLabels[key], routes[key].some(device => device.deviceId === mode[key]) ? mode[key] : '',
    [{ value: '', label: t(key === 'microphoneId' ? 'meeting.microphoneRequired' : 'meeting.outputRequired'), isDisabled: true }, ...routes[key].map(device => ({
      value: device.deviceId, label: device.name,
    }))], value => change(key, value))

  const inputSourceOptions: PickerOption[] = [
    { value: '', label: t('session.selectProcess'), isDisabled: true },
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

  async function saveMode(route: MeetingModeSettings) {
    if (game) {
      localStorage.setItem(gameSettingsKey, JSON.stringify(route))
      setGameSaved(route)
    } else await actions.settings.updateSettings({ meetingMode: route })
  }

  const run = async (apply = false) => {
    if (!api) return
    if (!canStop || apply) {
      if (occupied) { notifyError(t('meeting.busy')); return }
      if (cableRequired) { notifyError(t('meeting.cableRequired')); return }
      const route = { ...mode, speechEnabled: speech, captionsEnabled, extraTargets: extras, uplinkOutputId: needsCable ? cable?.playback.deviceId ?? '' : '',
        ...(!directSpeech && mode.uplinkEnabled && { uplinkVoiceRef: voiceFor('uplinkVoiceRef') }),
        ...(!directSpeech && !game && mode.downlinkEnabled && { downlinkVoiceRef: voiceFor('downlinkVoiceRef') }) }
      const audioIssue = meetingAudioIssue({ ...route,
        microphoneId: hasDevice('microphoneId') ? route.microphoneId : '',
        applicationId: applications.some(device => device.deviceId === route.applicationId) ? route.applicationId : '',
        headphonesId: hasDevice('headphonesId') ? route.headphonesId : '',
      }, surface)
      const invalid = gameDirections.find(item => item.unavailable &&
        (item.from === 'uplinkSourceLanguage' ? mode.uplinkEnabled : mode.downlinkEnabled))
      const sameLanguage = game ? invalid && invalid.source === invalid.target : mode.localLanguage === mode.remoteLanguage
      const unavailable = game ? invalid?.unavailable : languageIssue
      const issue = audioIssue ?? (sameLanguage ? 'meeting.differentLanguagesRequired'
        : unavailable === 'models' ? 'meeting.modelConfiguration'
        : unavailable === 'pair' || (!game && !pairSupported(mode.localLanguage, mode.remoteLanguage)) ? 'meeting.languageUnsupported' : undefined)
      if (issue) {
        notifyError(t(issue))
        return
      }
      const spoken = [
        ...(mode.uplinkEnabled ? [{ target: mode.remoteLanguage, voice: voiceFor('uplinkVoiceRef') }] : []),
        ...(!game && mode.downlinkEnabled ? [{ target: mode.localLanguage, voice: voiceFor('downlinkVoiceRef') }] : []),
      ]
      if (speech && directSpeech && spoken.some(({ target }) => !(directLanguages ?? ALIYUN_S2S_SPEECH_LANGUAGES).includes(target))) {
        notifyError(t('session.speechLanguageUnavailable'))
        return
      }
      if (speech && !directSpeech && spoken.length) {
        if (!ttsBinding) { notifyError(t('meeting.modelConfiguration')); return }
        for (const { target, voice } of spoken) {
          if (!await canSpeak(language, ttsBinding, target, voice)) return
        }
      }
      if (apply) {
        if (!running || applying || !snapshot.meetingId) return
        setApplying(true)
        try {
          const updated = await api.update(route, surface, snapshot.meetingId)
          setSnapshot(updated)
          if (updated.state !== 'running' || updated.error || updated.meetingId !== snapshot.meetingId) return
          try {
            await saveMode(route)
          } catch (cause) {
            if (saved) setSnapshot(await api.update(saved, surface, snapshot.meetingId))
            notifyError(t('errors.settingsSaveFailed'), { cause })
            return
          }
          setDraft(undefined)
          setEdited(false)
          return updated
        } catch (cause) {
          notifyError(t('suite.actionFailed'), { cause })
        } finally { setApplying(false) }
        return
      }
      setSnapshot({ state: 'starting', passthroughActive: false, surface })
      let saving = true
      try {
        await saveMode(route)
        saving = false
        const started = await (game ? api.start(route, surface) : api.start(route))
        setSnapshot(started)
        if (game && started.state === 'running') setDraft(undefined)
        setEdited(false)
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
      try { setSnapshot(await api.stop(snapshot.meetingId)) }
      catch (error) {
        notifyError(t(game ? 'notice.voice' : 'notice.meeting'), { cause: error, description: t(game ? 'notice.gameStopFailed' : 'meeting.stopFailed') })
      }
    }
  }
  useMeetingErrorNotice(ownsSession ? snapshot.error : undefined, game)

  const captionField = <Field className="nola-settings-field">
    <MeetingLabel id="meeting-captionScope" label={t('meeting.captionScope')} hint={copy('scopeHint')} />
    <SettingSelect id="meeting-captionScope" value={mode.captionScope} isDisabled={locked}
      ariaLabel={t('meeting.captionScope')} options={[
        { value: 'uplink', label: t(game ? 'suite.gameVoiceSend' : 'meeting.me') },
        { value: 'downlink', label: t(game ? 'suite.gameVoiceReceive' : 'meeting.remote') },
        { value: 'both', label: t('meeting.both') },
      ]} onChange={value => { if (value === 'uplink' || value === 'downlink' || value === 'both') change('captionScope', value) }} />
  </Field>
  const processingFields = <>
    {game ? gameDirections.map(({ from, to, label, source, target, sourceCodes, targetCodes, unavailable, swap }) =>
      <Field key={from} className="nola-settings-field nola-language-pair-field">
        <ModelAvailabilityLabel label={label} hint={copy(from === 'uplinkSourceLanguage' ? 'gameSendHint' : 'gameReceiveHint')} />
        <LanguageDirectionSelect source={source} target={target} sourceCodes={sourceCodes} targetCodes={targetCodes}
          sourceLabel={label + ' ' + t('session.sourceLanguage')} targetLabel={label + ' ' + t('session.targetLanguage')}
          unavailable={unavailable} requiredModels={modelOptions.requiredModels}
          disabled={locked} onSourceChange={value => change(from, value)} onTargetChange={value => change(to, value)} onSwap={swap} />
      </Field>) : <Field className="nola-settings-field nola-language-pair-field">
      <ModelAvailabilityLabel label={t('shellUi.languageDirection')} hint={receiveOnly ? copy('localHint') : t('meeting.languageDirectionHint')} />
      <LanguageDirectionSelect source={receiveOnly ? mode.remoteLanguage : mode.localLanguage}
        target={primary} sourceCodes={receiveOnly ? remoteCodes : localCodes}
        targetCodes={[...new Set([...primaryCodes, ...extraCodes])]}
        multiple={directSpeech ? undefined : { values: [primary, ...extras], change: ([next, ...extraTargets]) => {
          const alternative = extraTargets.find(code => !extraCodes.includes(code))
          const target = alternative ?? next
          if (!primaryCodes.includes(target)) { notifyError(t('meeting.languageUnsupported')); return }
          edit({ [receiveOnly ? 'localLanguage' : 'remoteLanguage']: target,
            extraTargets: extraTargets.filter(code => code !== target) })
        } }}
        unavailable={languageIssue} requiredModels={modelOptions.requiredModels} disabled={locked}
        sourceLabel={t(receiveOnly ? 'meeting.remoteLanguage' : 'meeting.localLanguage')}
        targetLabel={t(receiveOnly ? 'meeting.localLanguage' : 'meeting.remoteLanguage')}
        onSourceChange={value => change(receiveOnly ? 'remoteLanguage' : 'localLanguage', value)}
        onTargetChange={value => change(receiveOnly ? 'localLanguage' : 'remoteLanguage', value)}
        onSwap={pairSupported(mode.remoteLanguage, mode.localLanguage)
          ? () => edit({ localLanguage: mode.remoteLanguage, remoteLanguage: mode.localLanguage }) : undefined} />
    </Field>}
    <RealtimeProcessingField id={game ? "game-voice-pipeline" : "meeting-pipeline"} className="nola-settings-field" disabled={locked} value={mode.pipeline === 'auto' ? 'default' : mode.pipeline} onChange={value => change('pipeline', value === 'default' ? 'auto' : value)} />
  </>
  const voiceFields = <>
    {speech && !directSpeech && ([
      { enabled: mode.uplinkEnabled, key: 'uplinkVoiceRef', target: mode.remoteLanguage, label: 'meeting.uplinkVoice' },
      { enabled: mode.downlinkEnabled, key: 'downlinkVoiceRef', target: mode.localLanguage, label: 'meeting.downlinkVoice' },
    ] as const).filter(item => item.enabled && (!game || item.key === 'uplinkVoiceRef')).map(({ key, target, label }) => <Field key={key} className="nola-settings-field">
      <MeetingLabel id={key} label={t(label)} hint={liveText(language, 'voiceHint')} />
      <TtsVoiceSelector usage="realtime" id={key} label={t(label)} modelBinding={ttsBinding} targetLanguage={target}
        value={voiceFor(key)} onChange={value => change(key, value)} disabled={locked} />
    </Field>)}
  </>
  const deviceFields = <>
    {(mode.uplinkEnabled || mode.offline) && deviceSelect('microphoneId')}
    {!mode.offline && <>
      {mode.downlinkEnabled && select('applicationId', 'session.processSelection', applications.some(device => device.deviceId === mode.applicationId) ? mode.applicationId : '', inputSourceOptions, value => change('applicationId', value))}
      {needsCable && <Field className="nola-settings-field">
        <MeetingLabel id="meeting-virtual-microphone" label={t('session.virtualCableRouting')}
          hint={game ? copy('gameCableHint') : t('meeting.virtualMicrophoneHint')} />
        {cable ? <InputGroup>
          <InputGroupInput id="meeting-virtual-microphone" value={cable.microphone.name} readOnly disabled={!mode.uplinkEnabled} className="truncate" />
          <InputGroupAddon align="inline-end" className="gap-0 has-[>button]:mr-0">
            {cables.length > 1 && <Select value={cable.playback.deviceId} disabled={locked || !mode.uplinkEnabled}
              onValueChange={value => { if (value) change('uplinkOutputId', value) }}>
              <SelectPrimitive.Trigger aria-label={t('session.virtualCableRouting')} render={<Button variant="bare" size="icon-sm" tooltip={t('session.virtualCableRouting')} />}>
                <ChevronDown />
              </SelectPrimitive.Trigger>
              <SelectContent align="end" className="w-max">
                {cables.map(({ playback, microphone }) => <SelectItem key={playback.deviceId} value={playback.deviceId}>{microphone.name}</SelectItem>)}
              </SelectContent>
            </Select>}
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
      </Field>}
    </>}
  </>
  const rules = <TextProcessingSceneField scene={game ? 'game:voice' : 'meeting'} disabled={locked}
    asrModel={directSpeech ? '' : recognitionModel} model={directSpeech ? '' : translationModel} />
  const fields = <>{processingFields}{captionField}{voiceFields}{deviceFields}{rules}</>
  const audioFields = <>
    {!mode.offline && <Field className="nola-settings-field">
      <MeetingLabel id="meeting-direction" label={t('session.meetingDirection')} />
      <SettingSelect id="meeting-direction" ariaLabel={t('session.meetingDirection')} value={direction}
        isDisabled={locked} options={[
          { value: 'uplink', label: t('meeting.sendDirection') },
          { value: 'downlink', label: t('meeting.receiveDirection') },
          { value: 'both', label: t('session.bothDirections') },
        ]} onChange={value => edit({ uplinkEnabled: value !== 'downlink', downlinkEnabled: value !== 'uplink' })} />
    </Field>}
    {hasDirections && <>
      {deviceFields}
      {speech && (mode.downlinkEnabled || mode.offline) && deviceSelect('headphonesId')}
      {voiceFields}
      {captionsEnabled && direction === 'both' && captionField}
      {captionsEnabled && <Field className="nola-settings-field"><MeetingLabel id="meeting-speakers" label={t('meeting.showSpeaker')} hint={copy('speakerHint')} /><Switch id="meeting-speakers" disabled={locked} checked={mode.showSpeaker} onCheckedChange={value => change('showSpeaker', value)}><SwitchThumb /></Switch></Field>}
    </>}
    <Field className="nola-settings-field"><MeetingLabel id="meeting-save" label={copy('save')} hint={copy('saveHint')} /><Switch id="meeting-save" disabled={locked} checked={!!mode.saveTranscript} onCheckedChange={value => change('saveTranscript', value)}><SwitchThumb /></Switch></Field>
  </>
  return { fields, setOutput: (speechEnabled: boolean, captionsEnabled: boolean) => edit({ speechEnabled, captionsEnabled }), processingFields: <>{processingFields}{rules}</>, audioFields, translationModel, directSpeech, run, switchMode, edited, mode, hasDirections, snapshot, running, canStop, pending, occupied, installing, cableRequired, loading: !!api && (statusLoading || !initialDevicesReady), available: !!api }
}

export function MeetingModePage() {
  const { t } = useI18n()
  const copy = useMeetingCopy()
  const [face, setFace] = useState(false)
  const { reader, navigate } = useRoute()
  const online = useMeetingTranslation()
  const { run, mode, snapshot, canStop, pending, occupied, installing, cableRequired, loading, available } = online
  const conversation = useFaceConversation(mode, face)
  const selected = face ? conversation : online
  const meetingTargets = online.hasDirections ? [
    ...(mode.downlinkEnabled ? [mode.localLanguage] : []),
    ...(mode.uplinkEnabled ? [mode.remoteLanguage] : []), ...mode.extraTargets ?? [],
  ] : []
  const active = face ? conversation.running : canStop
  const disabled = face ? conversation.pending || !active && (occupied || pending || canStop)
    : !available || pending || occupied || installing || !canStop && cableRequired
  async function toggle() {
    if (face) {
      if (await conversation.toggle()) navigate(MEETING_READER_PATH)
      return
    }
    const started = await run()
    if (started?.state === 'running' && window.location.hash === pathOf('meeting')) navigate(MEETING_READER_PATH)
  }
  const changes = !face && online.running && online.edited
  async function openReader() {
    if (changes && !(await run(true))) return
    if (window.location.hash === pathOf('meeting')) navigate(MEETING_READER_PATH)
  }
  if (!reader && !face && !occupied && snapshot.state === 'starting') return <MeetingReader starting />
  if (reader) return face && conversation.running ? conversation.stage : <MeetingReader />
  if (loading && !face) return <PageLoading />
  return <section data-slot="meeting-page" className="flex min-w-0 flex-col gap-6">
    <PageHeader title={t('meeting.navTitle')} subtitle={t('meeting.pageDescription')} actions={<>
      {active && <Button variant={changes ? 'default' : 'secondary'} disabled={pending} onClick={() => void openReader()}>
        <MessagesSquare data-icon="inline-start" />{changes ? copy('apply') : t('meeting.conversation')}
      </Button>}
      <Button variant={active ? 'danger' : 'default'} disabled={disabled} onClick={() => void toggle()}>
        <RunActionLabel active={active || !face && snapshot.state === 'stopping'} busy={!face && pending} />
      </Button>
    </>} />
    <MeetingStage mode={selected.mode} face={face} snapshot={face || snapshot.surface === 'game' ? IDLE : snapshot} />
    <Card data-slot="meeting-settings" className="nola-section-card nola-settings-card nola-meeting-settings">
      <CardContent className="nola-settings-content">
        <FieldGroup className="nola-settings-fields">
          <h4 className="nola-settings-heading">{t('session.processingGroup')}</h4>
          <Field className="nola-settings-field">
            <MeetingLabel id="meeting-mode" label={copy('mode')} hint={copy('modeHint')} />
            <SettingSelect id="meeting-mode" ariaLabel={copy('mode')} value={face ? 'face' : mode.offline ? 'offline' : 'online'}
              options={[{ value: 'online', label: copy('online') }, { value: 'offline', label: copy('offline') }, { value: 'face', label: copy('face') }]}
              isDisabled={conversation.running || !face && (pending || occupied || canStop || installing)}
              onChange={value => {
                setFace(value === 'face')
                if (value !== 'face') online.switchMode(value === 'offline')
              }} />
          </Field>
          <TranslationOutputTabs speech={selected.mode.speechEnabled !== false} captions={selected.mode.captionsEnabled !== false}
            disabled={face ? conversation.running || conversation.pending : pending || occupied || !available}
            onChange={selected.setOutput} />
          {selected.processingFields}
        </FieldGroup>
      </CardContent>
    </Card>
    <Card data-slot="meeting-settings" className="nola-section-card nola-settings-card">
      <CardContent className="nola-settings-content">
        <FieldGroup className="nola-settings-fields">
          <h4 className="nola-settings-heading">{t('session.audioCaptionGroup')}</h4>
          {selected.audioFields}
        </FieldGroup>
      </CardContent>
    </Card>
    {selected.mode.captionsEnabled !== false && <>
      {!face && <ObsCaptions meeting meetingHasTranslations={online.running || online.hasDirections} />}
      <ShareCaptions key={face ? 'face' : 'meeting'} meeting={!face} face={face}
        targets={face ? [selected.mode.localLanguage, selected.mode.remoteLanguage] : meetingTargets} />
    </>}
  </section>
}
