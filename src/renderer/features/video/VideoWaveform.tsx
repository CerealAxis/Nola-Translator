import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { notifyError } from '@/components/primitives/notify'
import { videoText } from './video-text'
import type { VideoCue } from '../../../shared/video-translation'
import { timestamp } from '../../../shared/video-subtitles'

export function VideoWaveform({ levels, row, commit, seek }: {
  levels: number[]; row: VideoCue; commit: (change: Partial<VideoCue>) => void; seek: (at: number) => void
}) {
  const { language, t } = useI18n()
  const [draft, setDraft] = useState<Partial<VideoCue>>({})
  const [drag, setDrag] = useState<{ key: 'start' | 'end'; x: number }>()
  const start = Math.max(0, row.start - 3)
  const end = Math.max(start + 1, row.end + 3)
  const position = (at: number) => (at - start) / (end - start) * 100
  const window = levels.slice(Math.floor(start / .04), Math.ceil(end / .04))
  function apply(key: 'start' | 'end', value: number) {
    const time = Math.round(value * 1000) / 1000
    if (time < 0 || (key === 'start' ? time >= row.end : time <= row.start)) notifyError(t('videoTranslation.timing'))
    else { commit({ [key]: time }); seek(time) }
  }
  return <div className="video-wave" role="group" aria-label={videoText(language)('wave')}
    onPointerMove={event => {
      if (!drag) return
      const rect = event.currentTarget.getBoundingClientRect()
      const next = row[drag.key] + (event.clientX - drag.x) / rect.width * (end - start)
      setDraft({ [drag.key]: Math.max(start, Math.min(end, next)) })
    }}
    onPointerCancel={() => { setDrag(undefined); setDraft({}) }}
    onPointerUp={() => {
      if (drag && draft[drag.key] !== undefined) apply(drag.key, draft[drag.key]!)
      setDrag(undefined)
      setDraft({})
    }}>
    <svg preserveAspectRatio="none" viewBox={'0 0 ' + Math.max(1, window.length) + ' 200'} aria-hidden>
      <path stroke="currentColor" d={window.map((value, i) => 'M' + i + ' ' + (100 - value) + 'v' + (2 * value)).join('')} />
    </svg>
    {(['start', 'end'] as const).map(key => {
      const at = draft[key] ?? row[key]
      const percent = position(at)
      const label = t('videoTranslation.' + key as 'videoTranslation.start')
      return <div key={key}>
        <span className="video-wave-edge" aria-hidden style={{ left: percent + '%' }} />
        <Button variant="secondary" size="sm" aria-label={label + ' ' + timestamp(at)} tooltip={label}
          style={{ left: percent + '%', transform: 'translateX(-' + percent + '%)' }}
          onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); setDrag({ key, x: event.clientX }) }}
          onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
            event.preventDefault()
            apply(key, row[key] + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? .25 : .01))
          }}>{timestamp(at)}</Button>
      </div>
    })}
  </div>
}
