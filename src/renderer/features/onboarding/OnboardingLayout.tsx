import type { ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Globe2, Pause, X } from 'lucide-react'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useI18n, type UiLanguagePreference } from '@/i18n'
import { usePrefersReducedMotion } from '@/theme/motion-preferences'
import type { OnboardingStep } from './onboarding.store'

export const STEPS: readonly OnboardingStep[] = ['welcome', 'features', 'languages', 'mode', 'environment']
export const stepLabels = {
  welcome: 'welcomeTitle', features: 'featuresStep', languages: 'languagesStep',
  mode: 'modeTitle', environment: 'environmentStep',
} as const

function InterfaceLanguage() {
  const { t, uiLanguage, setLanguage } = useI18n()
  const languages = {
    auto: t('language.auto'), 'zh-CN': t('language.zhCN'), 'zh-TW': t('language.zhTW'),
    'zh-HK': t('language.zhHK'), ko: t('language.ko'), ja: t('language.ja'), en: t('language.en'),
  }
  return <Select value={uiLanguage} onValueChange={value => {
    if (value) void setLanguage(value as UiLanguagePreference).catch(cause => notifyError(t('errors.languageChangeFailed'), { cause }))
  }}>
    <SelectTrigger aria-label={t('settings.uiLanguage')}><Globe2 aria-hidden="true" className="size-4" /><SelectValue>{languages[uiLanguage]}</SelectValue></SelectTrigger>
    <SelectContent><SelectGroup>
      {Object.entries(languages).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
    </SelectGroup></SelectContent>
  </Select>
}

interface LayoutProps {
  children: ReactNode
  index: number
  titles: string[]
  secondary?: ReactNode
  step: OnboardingStep | 'tour'
  next?: string
  disabled?: boolean
  running?: boolean
  onBack?: () => void
  advance: () => void
  move: (index: number) => void
  exit: () => void
}

export function OnboardingLayout({
  children, index, titles, secondary, step, next, disabled, running, onBack, advance, move, exit,
}: LayoutProps) {
  const { t } = useI18n()
  const reducedMotion = usePrefersReducedMotion()
  return <main className="nola-onboarding" data-reduced={reducedMotion || undefined} data-page={step} aria-labelledby="nola-onboarding-heading">
    <header className="nola-onboarding__nav nola-drag">
      <div className="nola-no-drag flex items-center gap-2">
        {step === 'welcome' && <InterfaceLanguage />}
        <Button variant="bare" disabled={running} size="icon" aria-label={t('onboarding.exit')} tooltip={t('onboarding.exit')} onClick={exit}>
          <X aria-hidden="true" />
        </Button>
      </div>
    </header>
    <div className="nola-onboarding__frame">
      <div className="nola-onboarding__stage nola-scrollbar" key={step}>
        <div className="nola-onboarding__content" data-step={step}>{children}</div>
      </div>
      {step !== 'welcome' && <footer className="nola-onboarding__footer">
        <div className="nola-onboarding__back"><Button variant="bare" disabled={running} onClick={onBack ?? (() => move(index - 1))}>
          <ArrowLeft data-icon="inline-start" />{t('onboarding.back')}
        </Button></div>
        <ol className="nola-onboarding__steps" aria-label={t('onboarding.progress')}>
          {titles.map((title, i) => <li key={i}>
            <Button variant="bare" size="icon-sm" aria-label={title} tooltip={title} aria-current={i === index ? 'step' : undefined}
              data-reached={i <= index} disabled={running || (step !== 'tour' && i >= index)} onClick={() => move(i)} />
          </li>)}
        </ol>
        <div className="nola-onboarding__actions">
          <div className="nola-onboarding__secondary">{secondary}</div>
          {next && <Button className="nola-onboarding__next" disabled={disabled} variant={running ? 'secondary' : 'default'} onClick={advance}>
            {running && <Pause data-icon="inline-start" />}{next}{!running && <ArrowRight data-icon="inline-end" />}
          </Button>}
        </div>
      </footer>}
    </div>
  </main>
}
