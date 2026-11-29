import { useId, useState } from 'react'
import { ArrowRight, AudioLines, BookOpen, Cpu, Gamepad2, Headphones, Network } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { pathOf, useRoute } from '@/routes'
import { stores } from '@/store'
import { useStore } from '@/store/createStore'
import { GameVisual, MangaVisual } from './visuals/GameMangaVisuals'
import { GatewayVisual, MeetingVisual } from './visuals/GatewayMeetingVisuals'
import { ProviderIconCloud } from './visuals/ProviderIconCloud'
import { QuickInterpretationVisual } from './visuals/QuickInterpretationVisual'
import { useHomeReducedMotion } from './visuals/useHomeVisualMotion'

const features = [
  { route: 'models', title: 'home.models', Icon: Cpu, Visual: ProviderIconCloud, size: 'small', target: 'home-models' },
  { route: 'model-gateway', title: 'homeRecordsUi.gatewayTitle', Icon: Network, Visual: GatewayVisual, size: 'wide' },
  { route: 'workspace', title: 'home.quickStart', Icon: AudioLines, Visual: QuickInterpretationVisual, size: 'wide', target: 'home-quick' },
  { route: 'meeting', title: 'meeting.navTitle', Icon: Headphones, Visual: MeetingVisual, size: 'small' },
  { route: 'game-translation', title: 'suite.gameTitle', Icon: Gamepad2, Visual: GameVisual, size: 'small' },
  { route: 'comic-translation', title: 'suite.comicTitle', Icon: BookOpen, Visual: MangaVisual, size: 'wide' },
] as const

// 适配 Magic UI Bento Grid（MIT，见 THIRD_PARTY_NOTICES.md）。
export function HomeFeatures() {
  const headingId = useId()
  const { t } = useI18n()
  const { navigate } = useRoute()
  const onboardingActive = useStore(stores.settings, state => state.onboardingActive)
  const reduceMotion = useHomeReducedMotion()
  const [hoveredRoute, setHoveredRoute] = useState<string>()

  return (
    <section className="nola-home-section" aria-labelledby={headingId}>
      <h2 className="nola-home-section__heading" id={headingId}>{t('homeFeatures.heading')}</h2>
      <div
        className="nola-home-bento"
        data-onboarding="home-entries"
        data-reduce-motion={reduceMotion || undefined}
      >
        {features.map(feature => {
          const { route, title, Icon, Visual, size } = feature
          const name = t(title)
          const titleId = 'home-feature-title-' + route
          const onboardingTarget = 'target' in feature ? feature.target : undefined
          const playing = !reduceMotion && hoveredRoute === route

          return (
            <article
              className={'nola-home-feature-card nola-home-feature--' + size}
              id={'home-feature-' + route}
              key={route}
              aria-labelledby={titleId}
              data-onboarding={onboardingTarget}
              data-onboarding-cta={onboardingActive && onboardingTarget === 'home-models' || undefined}
              data-playing={playing || undefined}
              onPointerEnter={event => {
                if (event.pointerType === 'mouse') setHoveredRoute(route)
              }}
              onPointerLeave={event => {
                if (event.pointerType === 'mouse') setHoveredRoute(undefined)
              }}
            >
              <div className="nola-home-bento-visual" aria-hidden="true"><Visual playing={playing} /></div>
              <div className="nola-home-bento-copy">
                <Icon className="nola-home-bento-icon" aria-hidden="true" />
                <h3 id={titleId}>{name}</h3>
                <p>{t(`homeFeatures.${route}`)}</p>
              </div>
              <div className="nola-home-bento-cta">
                <Button variant="link" size="sm" aria-describedby={titleId} onClick={() => navigate(pathOf(route))}>
                  {t('homeFeatures.action')}
                  <ArrowRight data-icon="inline-end" aria-hidden="true" />
                </Button>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
