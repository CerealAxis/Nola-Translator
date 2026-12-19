import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { CaptionStatus } from '../workspace/LiveControls'
import { useEffect, useRef, useState } from 'react'
import { Mic } from 'lucide-react'
import { useI18n } from '@/i18n'
import { MEETING_READER_PATH, pathOf, useRoute } from '@/routes'
import { actions, getBridge, stores, useStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { WorkspaceToolbar } from '../workspace/WorkspaceToolbar'
import type { ShareAction } from '../../../shared/caption-sharing'
import { SessionBar } from '../workspace/SessionBar'
import { languageName } from '../../../shared/languages'
import { Field, FieldLabel } from '@/components/ui/field'
import { SliderControl, SliderIndicator, SliderRoot, SliderThumb, SliderTrack } from '@/components/ui/slider'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { TtsVoiceSelector } from '@/components/tts/TtsVoiceSelector'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { notifyError } from '@/components/primitives/notify'
import { SettingSelect } from '../settings/SettingsPage'
import { ModelAvailabilityLabel } from '../workspace/ModelAvailabilityLabel'
import { useWordRules } from '../settings/word-rules/useWordRules'
import { useActiveRules } from '../settings/text-processing/text-processing-preview'
import { maskSubtitle, sceneWordRules } from '../../../shared/word-rules'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useModelOptions } from '@/model-options'
import { canSpeak } from '@/components/tts/use-voice-compatibility'
import { followGatewayBinding } from '../../../shared/model-policy'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import type { MeetingModeSettings } from '../../../shared/meeting-mode'
import type { RecordInput } from '../../../shared/meeting-record'
import { pcmWavData } from '../workbench/audio-attachment'
import { useMeetingCopy } from './meeting-copy'
import { liveText } from '@/i18n/live-translation'
import { ChoiceLabel as MeetingLabel } from '@/components/primitives/ChoiceField'

type Side = 'uplink' | 'downlink'
type Turn = { side: Side; released: boolean; recorder?: MediaRecorder; start: number; id: string; controller: AbortController }
type Cue = RecordInput['cues'][number]

async function saveConversation(input: RecordInput) {
  const meetings = getBridge()?.meetings
  if (!meetings?.saveConversation) throw new Error('MEETING_NOT_AVAILABLE')
  await meetings.saveConversation(input)
  void actions.meetings.loadMeetings().catch(cause => console.error('meeting list refresh failed', cause))
}

export function useFaceConversation(initial: MeetingModeSettings, enabled: boolean) {
  const { t, language } = useI18n()
  const { reader, navigate } = useRoute()
  const copy = useMeetingCopy()
  const [mode, setMode] = useState(initial)
  const [running, setRunning] = useState(false)
  const [levels, setLevels] = useState({ uplink: 100, downlink: 100 })
  const [save, setSave] = useState(false)
  const [paused, setPaused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [tap, setTap] = useState(false)
  const [mic, setMic] = useState('default')
  const [out, setOut] = useState('default')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [active, setActive] = useState<Side>()
  const [busy, setBusy] = useState(false)
  const { document: words } = useWordRules()
  const rules = useActiveRules('meeting')
  const [rows, setRows] = useState<Cue[]>([])
  const turn = useRef<Turn | null>(null)
  const player = useRef<HTMLAudioElement | null>(null)
  const speakingSide = useRef<Side | undefined>(undefined)
  const volume = useRef(levels)
  const output = useRef(out)
  const started = useRef(0)
  const shareId = useRef('')
  const share = (action: ShareAction) => {
    void getBridge()?.app.shareCaptions?.(action).catch(cause => notifyError(t('suite.actionFailed'), { cause }))
  }
  useEffect(() => {
    if (!running) return
    const session = shareId.current = crypto.randomUUID()
    share({ action: 'faceBegin', session, languages: [mode.localLanguage, mode.remoteLanguage] })
    return () => share({ action: 'faceEnd', session })
  }, [running, mode.localLanguage, mode.remoteLanguage])
  useEffect(() => {
    if (running) share({ action: 'facePause', session: shareId.current, paused })
  }, [running, paused])
  const transcript = useRef<RecordInput | null>(null)
  useEffect(() => {
    volume.current = levels
    if (player.current && speakingSide.current) player.current.volume = levels[speakingSide.current] / 100
  }, [levels])
  useEffect(() => {
    output.current = out
    const speech = player.current
    if (speech && !speech.ended) void speech.setSinkId(out === 'default' ? '' : out)
      .catch(cause => notifyError(t('meeting.pipelineFailed'), { cause }))
  }, [out])
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const asr = followGatewayBinding(settings, 'asr')
  const mt = followGatewayBinding(settings, 'mt')
  const tts = followGatewayBinding(settings, 'tts')
  const voiceFor = (side: Side) => {
    const voice = mode[side === 'uplink' ? 'uplinkVoiceRef' : 'downlinkVoiceRef'] ?? mode.voiceRef
    return !voice || voice.kind === 'preset' && voice.modelBinding !== tts ? { kind: 'engine-default' as const } : voice
  }
  const models = useModelOptions(asr, mt, mode.localLanguage, mode.remoteLanguage)
  const speech = mode.speechEnabled !== false
  const codes = models.translationTargetLanguages.filter(code => code !== 'none' && code !== 'auto'
    && (models.recognitionSourceLanguages.includes(code) || models.recognitionSourceLanguages.includes('auto')))
  const compatible = (a: string, b: string) => a !== b && codes.includes(a) && codes.includes(b)
    && models.supportsTranslation(a, b) && models.supportsTranslation(b, a)
  const inputOptions = (kind: MediaDeviceKind) => [{ value: 'default', label: copy('default') as string },
    ...devices.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default').map((d, i) => ({
      value: d.deviceId, label: d.label || (kind === 'audioinput' ? copy('mic') : copy('out')) + ' ' + (i + 1),
    }))]
  function release(side?: Side) {
    const current = turn.current
    if (!current || current.released || side && current.side !== side) return
    current.released = true
    if (current.recorder?.state === 'recording') current.recorder.stop()
  }
  function interrupt() {
    const current = turn.current
    if (current) {
      current.controller.abort()
      void getBridge()?.app.cancelLanguageModel?.(current.id)
      release()
      current.recorder?.stream.getTracks().forEach(track => track.stop())
      turn.current = null
    }
    player.current?.pause()
    player.current = null
  }
  useEffect(() => {
    if (!reader) release()
  }, [reader])
  useEffect(() => () => {
    interrupt()
    const input = transcript.current
    transcript.current = null
    if (input?.cues.length) void saveConversation(input).catch(cause => notifyError(copy('reviewError'), { cause }))
  }, [])
  useEffect(() => {
    if (!enabled) return
    const refresh = () => void navigator.mediaDevices?.enumerateDevices().then(setDevices)
      .catch(cause => notifyError(t('meeting.audioInputUnavailable'), { cause }))
    const blur = () => release()
    refresh()
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    window.addEventListener('blur', blur)
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', refresh)
      window.removeEventListener('blur', blur)
    }
  }, [enabled, t])

  async function speak(side: Side) {
    if (turn.current || saving || paused || !running) return
    if (!compatible(mode.localLanguage, mode.remoteLanguage)) return notifyError(t('meeting.languageUnsupported'))
    player.current?.pause()
    player.current = null
    const current: Turn = { side, released: false, start: performance.now(), id: crypto.randomUUID(), controller: new AbortController() }
    turn.current = current
    const { signal } = current.controller
    setActive(side)
    const source = side === 'uplink' ? mode.localLanguage : mode.remoteLanguage
    const target = side === 'uplink' ? mode.remoteLanguage : mode.localLanguage
    const api = getBridge()?.app
    let stream: MediaStream | undefined
    try {
      if (!api?.directModel) throw new Error('MODEL_UNAVAILABLE')
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(mic !== 'default' && { deviceId: { exact: mic } }), echoCancellation: true } })
      void navigator.mediaDevices.enumerateDevices().then(setDevices).catch(() => undefined)
      if (current.released || signal.aborted) return
      current.start = performance.now()
      const recorder = current.recorder = new MediaRecorder(stream)
      const parts: Blob[] = []
      const stopped = new Promise<void>((resolve, reject) => {
        recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data) }
        recorder.onstop = () => resolve()
        recorder.onerror = reject
      })
      recorder.start()
      await stopped
      const end = performance.now()
      stream.getTracks().forEach(track => track.stop())
      signal.throwIfAborted()
      setBusy(true)
      const audio = await pcmWavData(new Blob(parts, { type: recorder.mimeType }), signal)
      const recognized = await api.directModel({ id: current.id, kind: 'asr', scenario: 'meeting', model: asr, source, target, audio })
      signal.throwIfAborted()
      if (!recognized.text.trim()) return notifyError(t('workbench.noSpeechDetected'))
      const translated = await api.directModel({ id: current.id, kind: 'mt', scenario: 'meeting', model: mt, source, target, text: recognized.text })
      signal.throwIfAborted()
      if (!translated.text.trim()) return notifyError(t('workbench.emptyResult'))
      const cue: Cue = { source: recognized.text, target: translated.text, direction: side, sourceLanguage: source, targetLanguage: target,
        start: (current.start - started.current) / 1000, end: (end - started.current) / 1000 }
      if (save) {
        transcript.current ??= { title: copy('face'), sourceLanguage: mode.localLanguage, targetLanguage: mode.remoteLanguage, cues: [] }
        transcript.current.cues.push(cue)
      }
      const selected = sceneWordRules(words, rules)
      const caption = { ...cue, source: maskSubtitle(selected, cue.source, source, 'meeting'),
        target: maskSubtitle(selected, cue.target, target, 'meeting') }
      setRows(previous => [...previous, caption])
      share({ action: 'faceCaption', session: shareId.current, id: current.id,
        started: performance.timeOrigin + current.start, source: caption.source, sourceLanguage: source,
        language: target, text: caption.target })
      if (!speech) return
      const result = await api.directModel({ id: current.id, kind: 'tts', scenario: 'meeting', model: tts, source, target,
        text: translated.text, voiceRef: voiceFor(side) })
      signal.throwIfAborted()
      if (!result.audio) return notifyError(t('workbench.noAudioResult'))
      const audioPlayer = player.current = new Audio(result.audio)
      speakingSide.current = side
      audioPlayer.volume = volume.current[side] / 100
      if (output.current !== 'default') await audioPlayer.setSinkId(output.current)
      signal.throwIfAborted()
      await audioPlayer.play()
    } catch (cause) {
      if (!signal.aborted) notifyError(t('meeting.pipelineFailed'), { cause })
    } finally {
      stream?.getTracks().forEach(track => track.stop())
      if (turn.current === current) {
        turn.current = null
        setActive(undefined)
        setBusy(false)
      }
    }
  }

  async function toggle(): Promise<boolean> {
    if (!running) {
      if (!asr || !mt || speech && !tts || !compatible(mode.localLanguage, mode.remoteLanguage)) {
        notifyError(t(!asr || !mt || speech && !tts ? 'meeting.modelConfiguration' : 'meeting.languageUnsupported'))
        return false
      }
      if (speech && (!await canSpeak(language, tts, mode.remoteLanguage, voiceFor('uplink'))
        || !await canSpeak(language, tts, mode.localLanguage, voiceFor('downlink')))) return false
      started.current = performance.now()
      setRows([])
      setPaused(false)
      setRunning(true)
      return true
    }
    interrupt()
    setActive(undefined)
    setBusy(false)
    const input = transcript.current
    transcript.current = null
    if (input?.cues.length) {
      setSaving(true)
      try {
        await saveConversation(input)
      } catch (cause) {
        transcript.current = input
        notifyError(copy('reviewError'), { cause })
        return false
      } finally { setSaving(false) }
    }
    setRunning(false)
    setRows([])
    if (window.location.hash === MEETING_READER_PATH) navigate(pathOf('meeting'))
    return false
  }
  const sides = ['uplink', 'downlink'] as const
  const processingFields = <>
    <Field className="nola-settings-field nola-language-pair-field">
      <ModelAvailabilityLabel label={t('shellUi.languageDirection')} hint={t('meeting.languageDirectionHint')} />
      <LanguageDirectionSelect source={mode.localLanguage} target={mode.remoteLanguage}
        disabled={running} sourceCodes={codes} targetCodes={codes.filter(code => compatible(mode.localLanguage, code))}
        unavailable={!asr || !mt || models.languageUnavailable === 'models' ? 'models'
          : !compatible(mode.localLanguage, mode.remoteLanguage) ? 'pair' : undefined}
        requiredModels={models.requiredModels}
        sourceLabel={t('meeting.localLanguage')} targetLabel={t('meeting.remoteLanguage')}
        onSourceChange={localLanguage => setMode({ ...mode, localLanguage })}
        onTargetChange={remoteLanguage => setMode({ ...mode, remoteLanguage })}
        onSwap={compatible(mode.remoteLanguage, mode.localLanguage)
          ? () => setMode({ ...mode, localLanguage: mode.remoteLanguage, remoteLanguage: mode.localLanguage }) : undefined} />
    </Field>
    <Field className="nola-settings-field"><FieldLabel htmlFor="face-gesture">{copy('talkMode')}</FieldLabel>
      <SettingSelect id="face-gesture" ariaLabel={copy('talkMode')} value={tap ? 'tap' : 'hold'}
        options={[{ value: 'hold', label: copy('hold') }, { value: 'tap', label: copy('tap') }]}
        onChange={value => setTap(value === 'tap')} />
    </Field>
    <TextProcessingSceneField scene="meeting" asrModel={asr} model={mt} />
  </>
  const audioFields = <>
    <Field className="nola-settings-field"><MeetingLabel id="face-mic" label={copy('mic')} hint={liveText(language, 'micHint')} />
      <SettingSelect id="face-mic" ariaLabel={copy('mic')} options={inputOptions('audioinput')} value={mic} onChange={setMic} /></Field>
    <Field className="nola-settings-field">
      <MeetingLabel id="face-speech" label={t('session.speakTranslation')} hint={liveText(language, 'speakHint')} />
      <Switch id="face-speech" checked={speech} disabled={running} onCheckedChange={speechEnabled => setMode({ ...mode, speechEnabled })}><SwitchThumb /></Switch>
    </Field>
    {speech && <>
    <Field className="nola-settings-field"><MeetingLabel id="face-out" label={copy('out')} hint={liveText(language, 'outputHint')} />
      <SettingSelect id="face-out" ariaLabel={copy('out')} options={inputOptions('audiooutput')} value={out} onChange={setOut} /></Field>
    {sides.map(side => {
      const key = side === 'uplink' ? 'uplinkVoiceRef' : 'downlinkVoiceRef'
      const label = t(side === 'uplink' ? 'meeting.uplinkVoice' : 'meeting.downlinkVoice')
      return <Field key={side} className="nola-settings-field">
        <MeetingLabel id={key} label={label} hint={liveText(language, 'voiceHint')} />
        <TtsVoiceSelector id={key} label={label} modelBinding={tts} value={voiceFor(side)}
          targetLanguage={side === 'uplink' ? mode.remoteLanguage : mode.localLanguage}
          onChange={voice => setMode({ ...mode, [key]: voice })} />
      </Field>
    })}
    {sides.map(side => {
      const label = copy(side === 'uplink' ? 'sendVolume' : 'receiveVolume')
      return <Field key={side + '-volume'} className="nola-settings-field">
        <FieldLabel htmlFor={side + '-volume'}>{label}</FieldLabel>
        <div className="flex items-center gap-[var(--space-2)]">
          <SliderRoot className="flex-1" min={0} max={100} step={1} value={levels[side]}
            onValueChange={value => setLevels(current => ({ ...current, [side]: value }))}>
            <SliderControl><SliderTrack><SliderIndicator /><SliderThumb id={side + '-volume'} aria-label={label} /></SliderTrack></SliderControl>
          </SliderRoot>
          <output className="type-muted tabular-nums" htmlFor={side + '-volume'}>{levels[side]}%</output>
        </div>
      </Field>
    })}
    </>}
    <Field className="nola-settings-field"><MeetingLabel id="face-save" label={copy('save')} hint={copy('saveHint')} />
      <Switch id="face-save" checked={save} onCheckedChange={setSave}><SwitchThumb /></Switch>
    </Field>
  </>
  function panel(side: Side) {
    const pressed = active === side
    const label = copy(side === 'uplink' ? 'mine' : 'other')
    const code = side === 'uplink' ? mode.localLanguage : mode.remoteLanguage
    return <section aria-label={label} className="flex min-w-0 flex-1 flex-col gap-(--panel-gap) p-(--panel-padding)">
      <header className="flex flex-wrap items-baseline gap-(--label-gap)">
        <h4 className="type-h4">{label}</h4>
        <span className="type-muted">{languageName(code, language)}</span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
        {!rows.length && (saving || busy ? <ContentProgress label={saving ? t('workspace.stopping') : copy('busy')} />
          : active ? <EmptyState icon={Mic} label={copy('listen')} />
          : <CaptionStatus status={paused ? 'paused' : 'running'} />)}
        <div role="log" aria-label={label} className="flex flex-col gap-(--panel-gap)">
          {rows.map((row, index) => <p key={index} dir="auto"
            className={row.direction === side ? 'type-body wrap-anywhere' : 'type-h4 wrap-anywhere'}>
            {row.direction === side ? row.source : row.target}
          </p>)}
        </div>
      </div>
      <Button type="button" aria-pressed={pressed} disabled={paused || saving || busy || !!active && !pressed}
        className="touch-none self-center select-none" onPointerDown={event => {
          if (tap || event.button !== 0 || !event.isPrimary) return
          event.currentTarget.setPointerCapture(event.pointerId)
          void speak(side)
        }}
        onPointerUp={() => { if (!tap) release(side) }} onPointerCancel={() => release(side)}
        onLostPointerCapture={() => { if (!tap) release(side) }}
        onKeyDown={event => {
          if (tap || !['Enter', ' '].includes(event.key)) return
          event.preventDefault()
          if (!event.repeat) void speak(side)
        }}
        onKeyUp={event => {
          if (!tap && ['Enter', ' '].includes(event.key)) { event.preventDefault(); release(side) }
        }}
        onBlur={() => { if (!tap) release(side) }}
        onClick={() => { if (tap) pressed ? release(side) : void speak(side) }}>
        <Mic data-icon="inline-start" />{copy(pressed ? busy ? 'busy' : tap ? 'finish' : 'listen' : tap ? 'tap' : 'hold')}
      </Button>
    </section>
  }
  const stage = running && <section className="nola-workspace" aria-label={copy('face')}>
    <div className="flex min-h-0 flex-1">
      {panel('uplink')}
      <Separator orientation="vertical" />
      {panel('downlink')}
    </div>
    <SessionBar tools={<WorkspaceToolbar settingsPath={pathOf('meeting')} />} status={saving ? 'stopping' : paused ? 'paused' : 'running'}
      onPause={() => { interrupt(); setActive(undefined); setBusy(false); setPaused(true) }}
      onResume={() => setPaused(false)} onStop={() => void toggle()} />
  </section>
  return { running, toggle, mode, pending: saving, processingFields, audioFields, stage }
}
