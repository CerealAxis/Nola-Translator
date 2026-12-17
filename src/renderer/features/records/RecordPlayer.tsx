import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react'
import type { CaptionSegment, MeetingMeta } from '@/bridge'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { formatClock } from './recordLogic'

const speeds = [1, 1.25, 1.5, 2, 0.75]
const clock = (ms: number) => formatClock(ms).replace(/^00:/, '')

export function RecordPlayer({ src, meta, stars, onTimeChange }: {
  src: string; meta: MeetingMeta; stars: CaptionSegment[]; onTimeChange: (ms: number) => void
}) {
  const { t } = useI18n()
  const copy = useMeetingCopy()
  const audio = useRef<HTMLAudioElement>(null)
  const [duration, setDuration] = useState(meta.audioDurationMs || meta.durationMs || 0)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [levels, setLevels] = useState<number[]>([])
  const playLabel = t(playing ? 'records.playerPause' : 'records.playerPlay')
  const volumeLabel = copy(muted ? 'unmute' : 'mute')
  const progress = duration ? time / duration : 0

  useEffect(() => {
    let disposed = false
    void getBridge()?.meetings.waveform?.(meta.meetingId).then(values => {
      if (disposed || !values.length) return
      const peak = Math.max(1, ...values)
      setLevels(values.map(value => Math.sqrt(value / peak)))
    }).catch(() => { /* The seek bar also works without waveform data. */ })
    return () => { disposed = true }
  }, [meta.meetingId])

  function seek(ms: number) {
    if (audio.current && duration) audio.current.currentTime = Math.max(0, Math.min(ms, duration)) / 1000
  }
  function toggle() {
    const player = audio.current
    if (!player) return
    if (player.paused) void player.play().catch(cause => notifyError(t('records.playerError'), { cause }))
    else player.pause()
  }

  return <div className="record-player flex w-full items-center gap-1 border-t border-border px-(--panel-padding) py-3" dir="ltr">
    <audio ref={audio} src={src} preload="metadata"
      onDurationChange={({ currentTarget }) => {
        if (Number.isFinite(currentTarget.duration)) setDuration(currentTarget.duration * 1000)
      }}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onTimeUpdate={({ currentTarget }) => {
        const ms = currentTarget.currentTime * 1000
        setTime(ms)
        onTimeChange(ms)
      }} />
    <Button variant="bare" size="icon-sm" aria-label={copy('backFive')} tooltip={copy('backFive')} onClick={() => seek(time - 5000)}>
      <RotateCcw />
    </Button>
    <Button className="record-play" aria-label={playLabel} tooltip={playLabel} onClick={toggle}>
      {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
    </Button>
    <Button variant="bare" size="icon-sm" aria-label={copy('forwardFive')} tooltip={copy('forwardFive')} onClick={() => seek(time + 5000)}>
      <RotateCw />
    </Button>
    <span className="type-muted mx-2 tabular-nums">{clock(time)}</span>
    <div className="record-wave relative flex h-6 min-w-0 flex-1 items-center">
      {levels.length ? levels.map((level, index) =>
        <span key={index} className="flex-1 rounded-full" style={{
          height: Math.max(10, level * 100) + '%',
          background: index < levels.length * progress ? 'var(--primary)' : 'var(--border)',
        }} />) : <div className="bg-border h-1 w-full rounded-full">
        <div className="bg-primary h-full rounded-full" style={{ width: progress * 100 + '%' }} />
      </div>}
      {duration > 0 && stars.map(row => row.captureTimed && row.startedAtMs <= duration &&
        <span key={row.segmentId} className="absolute -bottom-1 size-1.5 -translate-x-1/2 rounded-full bg-primary"
          style={{ left: (row.startedAtMs / duration) * 100 + '%' }} />)}
      <input className="absolute inset-0 m-0 size-full cursor-pointer opacity-0" type="range" min={0}
        max={Math.round(duration)} step={100} value={Math.round(time)} disabled={!duration} aria-label={copy('seek')}
        aria-valuetext={clock(time)} onChange={event => seek(event.currentTarget.valueAsNumber)} />
    </div>
    <span className="type-muted mx-2 tabular-nums">{clock(duration)}</span>
    <Button variant="bare" size="sm" tooltip={copy('speed')} aria-label={copy('speed') + ' ' + speed + '×'}
      onClick={() => {
        const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length]
        if (audio.current) audio.current.playbackRate = next
        setSpeed(next)
      }}>{speed}×</Button>
    <Button variant="bare" size="icon-sm" aria-label={volumeLabel} tooltip={volumeLabel} onClick={() => {
      if (audio.current) audio.current.muted = !muted
      setMuted(!muted)
    }}>{muted ? <VolumeX /> : <Volume2 />}</Button>
  </div>
}
