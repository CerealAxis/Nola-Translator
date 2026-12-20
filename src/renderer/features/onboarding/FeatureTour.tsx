import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ContentProgress } from '@/components/ui/empty'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useI18n } from '@/i18n'
import { DEFAULT_ASSISTANT, type AssistantSettings } from '../../../shared/voice-assistant'
import { assistantLabels } from '../voice-assistant/SettingsCopy'
import { SettingsDemo } from '../voice-assistant/SettingsDemo'
import { OnboardingLayout } from './OnboardingLayout'
import { TourSteps } from './TourSteps'
import { features, featureHint } from './OnboardingSelections'
import { ONBOARDING_FEATURES, type OnboardingFeature } from './onboarding.store'
import '../voice-assistant/surface.css'
import '../voice-assistant/settings.css'

interface TourProps {
  selected: OnboardingFeature[]
  settings?: AssistantSettings
  target: string
  preview: boolean
  back: () => void
  finish: () => void
}

const inputDemos = ['input', 'polish', 'orb'] as const
const assistantDemos = ['translate', 'edit', 'ask'] as const
const TourScene = lazy(() => import('./TourScene').then(module => ({ default: module.TourScene })))

export function FeatureTour({ selected, settings = DEFAULT_ASSISTANT, target, preview, back, finish }: TourProps) {
  const { language, t } = useI18n()
  const labels = assistantLabels(language)
  const lessons = ONBOARDING_FEATURES.filter(id => selected.includes(id))
  const [index, select] = useState(0)
  const [trigger, setTrigger] = useState<'toggle' | 'hold'>()
  const [example, setExample] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const feature = lessons[index]
  const titles = lessons.map(id => t(id === 'realtime-video' ? 'onboarding.liveCaptions' : features[id].title))
  const last = index === lessons.length - 1
  const demos = feature === 'voice-input' ? inputDemos : assistantDemos
  const section = demos[example]
  const action = section === 'polish' || section === 'orb' ? 'input' : section
  const binding = settings.bindings[action]
  const mode = trigger ?? binding.mode
  const cycleVoice = useCallback(() => {
    setExample(current => (current + 1) % demos.length)
    setTrigger(mode === 'toggle' ? 'hold' : 'toggle')
  }, [demos.length, mode])
  const change = (next: number) => {
    setTrigger(undefined)
    setExample(0)
    select(next)
  }
  useLayoutEffect(() => {
    heading.current?.closest('.nola-onboarding__stage')?.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [index])

  return (
    <OnboardingLayout step="tour" index={index} titles={titles}
      next={t(!last ? 'onboarding.next' : preview ? 'onboarding.tourReturn' : 'onboarding.startUsing')}
      advance={() => last ? finish() : change(index + 1)}
      onBack={() => index ? change(index - 1) : back()} move={change} exit={finish}
      secondary={!last && <Button variant="bare" onClick={finish}>
        {t(preview ? 'onboarding.tourReturn' : 'onboarding.startUsing')}
      </Button>}
    >
      <div className="nola-onboarding__heading">
        <span className="type-muted text-muted-foreground tabular-nums">
          {t('onboarding.tourTitle')} · {index + 1} / {lessons.length}
        </span>
        <h1 className="type-h3" id="nola-onboarding-heading" ref={heading} tabIndex={-1}>{titles[index]}</h1>
        <p className="type-body text-muted-foreground">{t(featureHint(feature))}</p>
      </div>
      <Card className="nola-tour assistant-preview" key={feature}>
        <CardContent className="nola-tour__content">
          {feature === 'voice-input' || feature === 'voice-assistant' ? <SettingsDemo
            section={section} action={action} binding={{ ...binding, mode }} settings={settings} target={target} onCycle={cycleVoice}
            renderLayout={(stage, steps, active) => <>
              <div className="nola-tour__preview nola-tour__voice">
                <div className="nola-tour__voice-body">
                  <ToggleGroup className="nola-tour__voice-tabs" value={[section]} aria-label={titles[index]} onValueChange={values => {
                    const choice = demos.findIndex(id => id === values[0])
                    if (choice >= 0) {
                      setTrigger(undefined)
                      setExample(choice)
                    }
                  }}>
                    {demos.map(id => <ToggleGroupItem key={id} value={id}>{labels[id]}</ToggleGroupItem>)}
                  </ToggleGroup>
                  <div className="nola-tour__voice-stage" data-tour-enter key={`${section}-${mode}`}>{stage}</div>
                  {section !== 'orb' && <ToggleGroup className="nola-tour__voice-mode" aria-label={labels.trigger} value={[mode]}
                    onValueChange={values => {
                      if (values[0] === 'toggle' || values[0] === 'hold') setTrigger(values[0])
                    }}>
                    <ToggleGroupItem value="toggle">{labels.toggle}</ToggleGroupItem>
                    <ToggleGroupItem value="hold">{labels.hold}</ToggleGroupItem>
                  </ToggleGroup>}
                </div>
              </div>
              <TourSteps labels={steps} active={active} />
            </>} /> : <Suspense fallback={<div className="nola-tour__preview"><ContentProgress label={t('common.loading')} /></div>}>
            <TourScene feature={feature} />
          </Suspense>}
        </CardContent>
      </Card>
    </OnboardingLayout>
  )
}
