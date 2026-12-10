import type { FormEventHandler, ReactNode } from 'react'
import { ArrowLeft, ArrowRight, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import nolaLogoUrl from '../../../../assets/brand/nola-logo.svg'
import packageInfo from '../../../../package.json'
import { OnboardingBackdrop } from './OnboardingBackdrop'

const steps = ['featuresStep', 'languagesStep', 'environmentStep'] as const

interface OnboardingLayoutProps {
  children: ReactNode
  stepIndex: number
  submitLabel?: string
  submitDisabled?: boolean
  onSubmit: FormEventHandler<HTMLFormElement>
  onSkip?: () => void
  onBack?: () => void
  onExit: () => void
}

export function OnboardingLayout({ children, stepIndex, submitLabel, submitDisabled, onSubmit, onSkip, onBack, onExit }: OnboardingLayoutProps) {
  const { t } = useI18n()
  return <main className="nola-onboarding__layout" aria-labelledby="nola-onboarding-heading">
    <form className="nola-onboarding__flow" onSubmit={onSubmit}>
      <header className="nola-onboarding__nav nola-drag">
        {onBack && <Button type="button" variant="bare" className="nola-onboarding__back nola-no-drag" onClick={onBack}>
          <ArrowLeft data-icon="inline-start" />{t('onboarding.back')}
        </Button>}
        <ol className="nola-onboarding__steps" aria-label={t('onboarding.progress')}>
          {steps.map((step, index) => <li key={step} aria-current={stepIndex === index ? 'step' : undefined}
            data-reached={index <= stepIndex || undefined}>
            <span className="sr-only">{t(`onboarding.${step}`)}</span>
          </li>)}
        </ol>
        <Button type="button" variant="bare" size="icon" className="nola-onboarding__exit nola-no-drag"
          aria-label={t('onboarding.exit')} tooltip={t('onboarding.exit')} onClick={onExit}>
          <X aria-hidden="true" />
        </Button>
      </header>
      <div className="nola-onboarding__stage">
        <div className="nola-onboarding__scroll nola-scrollbar">
          <div className="nola-onboarding__content">{children}</div>
        </div>
        {(onSkip || submitLabel) && <footer className="nola-onboarding__footer">
          {onSkip && <Button type="button" variant="secondary" onClick={onSkip}>{t('onboarding.skip')}</Button>}
          {submitLabel && <Button type="submit" disabled={submitDisabled}>
            {submitLabel}<ArrowRight data-icon="inline-end" />
          </Button>}
        </footer>}
      </div>
    </form>
    <div className="nola-onboarding__visual">
      <OnboardingBackdrop />
      <div className="nola-onboarding__brand">
        <img src={nolaLogoUrl} alt="" />
        <p className="type-h1">{packageInfo.productName}</p>
        <p className="type-h4">{t('onboarding.brandTagline')}</p>
      </div>
    </div>
  </main>
}
