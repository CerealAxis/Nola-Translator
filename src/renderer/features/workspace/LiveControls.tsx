import { useEffect, useRef, useState } from 'react'
import { Captions, Columns2, Mic, Pause, Volume2 } from 'lucide-react'
import type { CaptionSegment } from '@/bridge'
import { CaptionStage } from '@/components/caption'
import { useLiveSpeakers } from '@/components/caption/useLiveSpeakers'
import { LiveLineBreaks } from '@/components/caption/CaptionLine'
import { canSpeak } from '@/components/tts/use-voice-compatibility'
import { LanguageSelect } from '@/components/primitives/LanguageDirectionSelect'
import { notifyError, notifyWarning } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useI18n } from '@/i18n'
import { liveText } from '@/i18n/live-translation'
import { pathOf, useRoute } from '@/routes'
import { getBridge, sessionStore, type SessionState } from '@/store'
import { languageName } from '../../../shared/languages'
import { useDisplayLanguage } from './display-language'

export function useInputStatus(session: SessionState) {
  const { language, t } = useI18n()
  const { navigate } = useRoute()
  const from = useRef(Date.now())
  const alerted = useRef<string | null>(null)
  const enabled = session.status === 'running' && !session.pausePending && !session.speechMuted
    && !session.waitingSpeechCount && (!session.playbackPhase || session.playbackPhase === 'idle')
  useEffect(() => {
    from.current = Date.now()
  }, [session.sessionId, enabled])
  useEffect(() => { alerted.current = null }, [session.sessionId])
  const cutoff = Date.now() - 5000
  const problem = !enabled || from.current > cutoff ? undefined
    : (session.inputAt ?? 0) < cutoff ? 'missing' : (session.soundAt ?? 0) < cutoff ? 'silent'
      : (session.captionAt ?? 0) < cutoff ? 'waiting' : undefined
  useEffect(() => {
    if (!problem || alerted.current === problem) return
    alerted.current = problem
    notifyWarning(liveText(language, problem), {
      action: { label: t('nav.settings'), onPress: () => navigate(pathOf('overlay')) },
    })
  }, [language, navigate, problem, t])
  if (session.status !== 'running') return
  if (problem) return liveText(language, problem)
  if ((session.soundAt ?? 0) > Date.now() - 1000) return liveText(language, 'sound')
}

export function PlaybackTools({ session }: { session: SessionState }) {
  const { language, t } = useI18n()
  const [pending, setPending] = useState(false)
  const [rate, setRate] = useState(1)
  const config = session.liveConfig
  const id = session.sessionId
  if (!id || !config || config.outputMode !== 'speech' || session.speechMuted) return null
  const disabled = session.status !== 'running' || session.pausePending || pending
  const backlog = session.backlogMs ?? 0
  const controls = !config.s2sModel && typeof HTMLMediaElement !== 'undefined' && 'preservesPitch' in HTMLMediaElement.prototype
  const change = async (code?: string) => {
    const engine = getBridge()?.engine
    if (!engine?.controlSpeech || disabled) return
    setPending(true)
    try {
      if (code && config.speechModelId && config.speechVoiceRef) {
        const model = config.speechModelId
        const binding = model.includes(':') ? model : 'resource:' + model
        if (!await canSpeak(language, binding, code, config.speechVoiceRef)) return
      }
      await engine.controlSpeech(id, code ? 'language' : 'live', code)
      if (code && sessionStore.getState().sessionId === id) {
        sessionStore.setState({ liveConfig: { ...config, speechTargetLanguage: code } })
      }
    } catch (cause) { notifyError(t('session.playbackActionFailed'), { cause }) }
    finally { setPending(false) }
  }
  return <>
    {backlog > 2000 && <Button variant="secondary" disabled={disabled} onClick={() => void change()}>
      {liveText(language, 'catchUp')}
    </Button>}
    {(controls || config.targetLanguages.length > 1) && <Popover>
      <PopoverTrigger render={<Button variant="secondary" disabled={disabled} tooltip={liveText(language, 'speak')} aria-label={liveText(language, 'speak')} />}>
        <Volume2 aria-hidden="true" />{rate !== 1 && rate + '×'}
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-max gap-(--field-gap)">
        {config.targetLanguages.length > 1 && <>
          <span className="type-muted">{liveText(language, 'speak')}</span>
          <LanguageSelect value={config.speechTargetLanguage ?? config.targetLanguages[0]}
            codes={config.targetLanguages} label={liveText(language, 'speak')} disabled={disabled}
            onChange={code => { if (code !== config.speechTargetLanguage) void change(code) }} />
        </>}
        {controls && <>
          <span className="type-muted">{liveText(language, 'rate')}</span>
          <div className="flex gap-(--label-gap)">
            {[.75, 1, 1.25, 1.5].map(value => <Button key={value} variant={rate === value ? 'default' : 'secondary'}
              size="sm" disabled={disabled} aria-pressed={rate === value} onClick={() => {
                getBridge()?.engine.setSpeechRate?.(value)
                setRate(value)
              }}>{value}×</Button>)}
          </div>
        </>}
      </PopoverContent>
    </Popover>}
  </>
}

export function CaptionStatus({ status }: { status: SessionState['status'] }) {
  const { t } = useI18n()
  if (status === 'starting') return <ContentProgress label={t('gateway.starting')} />
  if (status === 'stopping') return <ContentProgress label={t('workspace.stopping')} />
  if (status === 'paused') return <EmptyState icon={Pause} label={t('workspace.paused')} />
  if (status === 'running') return <EmptyState icon={Mic} label={t('meeting.waitingSpeech')} />
  return <EmptyState icon={Captions} label={t('workspace.nothingYet')} />
}

export function LiveTranscript({ session, subtitle, sourceOnly }: {
  session: SessionState
  subtitle: { segments: CaptionSegment[]; interim: CaptionSegment | null }
  sourceOnly: boolean
}) {
  const { language, t } = useI18n()
  const { segments, interim, speakers, onAssign } = useLiveSpeakers(session.sessionId, session.meetingId, subtitle.segments, subtitle.interim)
  const targets = session.liveConfig?.targetLanguages ?? []
  const [selected, select] = useDisplayLanguage(session.sessionId)
  const [other, setOther] = useState('')
  const primary = selected && targets.includes(selected) ? selected : targets[0]
  const multiple = targets.length > 1
  useEffect(() => {
    if (multiple && selected !== primary) select(primary)
  }, [multiple, selected, primary])
  const columns = multiple && other && other !== primary ? [primary, other] : [primary]
  return <LiveLineBreaks.Provider value={subtitle.interim?.sourceStableEnd ?? 0}>
    {multiple && <div className="flex flex-wrap items-center gap-(--label-gap) border-b p-(--label-gap)">
      {targets.map(code => <Button key={code} variant={code === primary ? 'secondary' : 'bare'} size="sm"
        aria-pressed={code === primary} onClick={() => {
          if (other === code) setOther(primary)
          select(code)
        }}>{languageName(code, language)}</Button>)}
      <Button variant="bare" size="sm" aria-pressed={!!other} className="ml-auto"
        onClick={() => setOther(other ? '' : targets.find(code => code !== primary) ?? '')}>
        <Columns2 aria-hidden="true" />{liveText(language, other ? 'one' : 'pair')}
      </Button>
      {!!other && <LanguageSelect label={t('session.targetLanguage')} codes={targets.filter(code => code !== primary)}
        value={other} onChange={setOther} />}
    </div>}
    <div className="flex min-h-0 flex-1 divide-x">
      {columns.map((code, index) => {
        const project = (row: CaptionSegment) => multiple
          ? { ...row, translations: row.translations.filter(target => target.targetLanguage === code) } : row
        return <section key={code ?? index} className="flex min-w-0 flex-1 flex-col">
          {columns.length > 1 && <span className="type-muted text-center">{languageName(code, language)}</span>}
          <CaptionStage recordId={session.meetingId ?? undefined} targetLanguage={code}
            speakers={speakers} onAssign={onAssign}
            segments={multiple ? segments.map(project) : segments}
            interim={interim && project(interim)} sourceOnly={sourceOnly}
            activeSegmentId={session.status === 'running' ? session.playingSegment : undefined}
            paused={session.status === 'paused'} showSpeaker
            emptyState={<CaptionStatus status={session.status} />} />
        </section>
      })}
    </div>
  </LiveLineBreaks.Provider>
}
