import { Mic, Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { Separator } from '@/components/ui/separator'
import { useI18n } from '@/i18n'
import { languageName } from '../../../shared/languages'
import { CaptionStatus } from '../workspace/LiveControls'
import { useMeetingCopy } from './meeting-copy'

export type FaceConversationSide = 'uplink' | 'downlink'
type FaceLine = { direction?: FaceConversationSide; source: string; target: string }

export function FaceConversationView({ localLanguage, remoteLanguage, rows, active, listening, busy, saving, paused, tap, preview = false, speak, release }: {
  localLanguage: string
  remoteLanguage: string
  rows: readonly FaceLine[]
  active?: FaceConversationSide
  listening?: FaceConversationSide
  busy?: boolean
  saving?: boolean
  paused?: boolean
  tap?: boolean
  preview?: boolean
  speak: (side: FaceConversationSide) => void
  release: (side: FaceConversationSide) => void
}) {
  const { language, t } = useI18n()
  const copy = useMeetingCopy()

  function panel(side: FaceConversationSide) {
    const pressed = active === side
    const label = copy(side === 'uplink' ? 'mine' : 'other')
    const code = side === 'uplink' ? localLanguage : remoteLanguage
    const lines = rows.map(row => ({ own: row.direction === side, text: row.direction === side ? row.source : row.target }))
    const showPlaceholder = !rows.length || preview && !lines.some(line => line.text)
    return <section aria-label={label} data-slot="face-speaker" data-side={side}
      className="flex min-w-0 flex-1 flex-col gap-(--panel-gap) p-(--panel-padding)">
      <header className="flex flex-wrap items-baseline gap-(--label-gap)">
        <h4 className="type-h4">{label}</h4>
        <span className="type-muted">{languageName(code, language)}</span>
      </header>
      <div data-slot="face-transcript" className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
        {showPlaceholder && (saving || busy ? <ContentProgress label={saving ? t('workspace.stopping') : copy('busy')} />
          : active && (!preview || pressed) ? <EmptyState icon={Mic} label={copy('listen')} />
          : <CaptionStatus status={paused ? 'paused' : 'running'} />)}
        <div role="log" aria-label={label} className="flex flex-col gap-(--panel-gap)">
          {lines.map(({ own, text }, index) => text && <p key={index} dir="auto" data-face-line={own ? 'source' : 'target'}
            className={own ? 'type-body wrap-anywhere' : 'type-h4 wrap-anywhere'}>{text}</p>)}
        </div>
      </div>
      <div data-slot="face-control" className="relative flex justify-center">
        {listening === side && <span data-slot="face-listening" className="type-small" role="status">
          <Volume2 aria-hidden="true" size={16} />{t('meeting.scenePlaying')}
        </span>}
        <Button type="button" aria-pressed={pressed} disabled={paused || saving || busy || !!active && !pressed}
          className="touch-none select-none" onPointerDown={event => {
            if (tap || event.button !== 0 || !event.isPrimary) return
            event.currentTarget.setPointerCapture(event.pointerId)
            speak(side)
          }}
          onPointerUp={() => { if (!tap) release(side) }} onPointerCancel={() => release(side)}
          onLostPointerCapture={() => { if (!tap) release(side) }}
          onKeyDown={event => {
            if (tap || !['Enter', ' '].includes(event.key)) return
            event.preventDefault()
            if (!event.repeat) speak(side)
          }}
          onKeyUp={event => {
            if (!tap && ['Enter', ' '].includes(event.key)) { event.preventDefault(); release(side) }
          }}
          onBlur={() => { if (!tap) release(side) }}
          onClick={() => { if (tap) pressed ? release(side) : speak(side) }}>
          <Mic data-icon="inline-start" />{copy(pressed ? busy ? 'busy' : tap ? 'finish' : 'listen' : tap ? 'tap' : 'hold')}
        </Button>
      </div>
    </section>
  }

  return <div data-slot="face-conversation" className="flex min-h-0 flex-1">
    {panel('uplink')}
    <Separator orientation="vertical" />
    {panel('downlink')}
  </div>
}
