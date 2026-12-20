import { useEffect, useState } from 'react'
import { useI18n } from '@/i18n'
import { usePrefersReducedMotion } from '@/theme/motion-preferences'
import type { OnboardingFeature } from './onboarding.store'
import { TourSteps } from './TourSteps'
import {
  ComicPreview, DocumentPreview, GamePreview, MeetingPreview, OfflineGamePreview, RealtimePreview,
  RecordingPreview, ScreenPreview, VideoPreview, WorkbenchPreview, type TourPhase,
} from './TourPreviews'

type Scene = Exclude<OnboardingFeature, 'voice-input' | 'voice-assistant'>
const previews = {
  assistant: WorkbenchPreview,
  'realtime-video': RealtimePreview,
  bidirectional: MeetingPreview,
  screen: ScreenPreview,
  video: VideoPreview,
  recording: RecordingPreview,
  document: DocumentPreview,
  manga: ComicPreview,
  game: GamePreview,
  'game-offline': OfflineGamePreview,
} satisfies Record<Scene, React.ComponentType<{ phase: TourPhase; elapsed: number }>>

const steps = ['start', 'action', 'result'] as const
const durations = [1900, 2600, 4800]
const lessonDurations: Partial<Record<Scene, readonly [number, number, number]>> = {
  assistant: [2400, 4800, 7900],
  'realtime-video': [3600, 3800, 5300],
  bidirectional: [2200, 3400, 6900],
  video: [1800, 3700, 6900],
  recording: [2300, 3400, 18200],
  'game-offline': [2700, 4000, 5000],
}
const next: readonly TourPhase[] = [1, 2, 0]

export function TourScene({ feature }: { feature: Scene }) {
  const { t } = useI18n()
  const reduced = usePrefersReducedMotion()
  const [play, setPlay] = useState<{ phase: TourPhase; manual: boolean }>({ phase: 0, manual: false })
  const [frame, setFrame] = useState({ play, elapsed: 0 })
  const duration = (lessonDurations[feature] ?? durations)[play.phase]
  useEffect(() => {
    if (reduced) return
    let timer: number | undefined
    let elapsed = 0
    function schedule() {
      window.clearTimeout(timer)
      if (document.hidden) return
      const start = performance.now() - elapsed
      function tick() {
        elapsed = Math.min(duration, performance.now() - start)
        setFrame({ play, elapsed })
        if (elapsed < duration) timer = window.setTimeout(tick, Math.min(90, duration - elapsed))
        else if (!play.manual || feature === 'video' && play.phase !== 2) {
          setPlay({ phase: next[play.phase], manual: play.manual })
        }
      }
      tick()
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [play, duration, feature, reduced])
  const active = reduced && !play.manual ? 2 : play.phase
  const elapsed = reduced ? Infinity : frame.play === play ? frame.elapsed : 0
  const Preview = previews[feature]
  return <section className="assistant-demo nola-tour__scene" aria-label={t('onboarding.example')}>
    <div className="nola-tour__preview" inert>
      <Preview phase={active} elapsed={elapsed} />
    </div>
    <TourSteps labels={steps.map(step => t(`onboarding.tour.${feature}.${step}`))} active={active}
      onSelect={index => setPlay({ phase: index as TourPhase, manual: true })} />
  </section>
}
