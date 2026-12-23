import { Check, CircleCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Progress, ProgressLabel } from '@/components/ui/progress'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useI18n } from '@/i18n'
import { formatBytes } from '../models/ModelCard'
import type { ModelSlot, SetupMode, Tier } from './onboarding.store'
import { ServiceForm, type ServiceProps } from './ServiceForm'
import { downloadBytes, GAME_COMPONENT, type SetupEstimate, type SetupProgress } from './setup-install'
import { localModelTitle, type SetupPlan } from './setup-plan'

interface SetupProps extends ServiceProps {
  mode: SetupMode
  tier: Tier
  preferred: Tier
  tiers: { tier: Tier; viable: boolean; bytes: number; plan: SetupPlan }[]
  differences: ModelSlot[]
  selectTier: (tier: Tier) => void
  estimate: SetupEstimate
}

function LocalPlans({ tiers, tier, preferred, differences, selectTier }: SetupProps) {
  const { t } = useI18n()
  return <ToggleGroup className="nola-setup__tiers" value={[tier]} aria-labelledby="nola-onboarding-heading"
    onValueChange={values => { if (values[0]) selectTier(values[0]) }}>
    {tiers.map(item => <ToggleGroupItem key={item.tier} value={item.tier} disabled={!item.viable}>
      <span className="nola-choice__top">
        <span className="type-body font-semibold">{t(`onboarding.${item.tier}Title`)}</span>
        {!item.viable
          ? <Badge variant="secondary">{t('onboarding.unsupportedOption')}</Badge>
          : preferred === item.tier && <Badge variant="secondary">{t('onboarding.recommended')}</Badge>}
        {item.viable && <span className="ml-auto type-muted font-mono text-muted-foreground">
          {item.bytes ? formatBytes(item.bytes) : t('gateway.ready')}
        </span>}
      </span>
      <span className="type-muted text-muted-foreground">
        {item.tier === 'lite' ? t('onboarding.liteSummary')
          : t(differences.length ? 'onboarding.fullSummary' : 'onboarding.singlePlanSummary')}
      </span>
      {differences.length > 0 && <span className="nola-choice__note grid gap-2 type-muted">
        {differences.map(slot => {
          const id = item.plan.defaults[slot]
          return <span key={slot} className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-muted-foreground">{t(`onboarding.modelSlot.${slot}`)}</span>
            <span>{id ? localModelTitle(item.plan.options[slot][id]) : t('onboarding.noModel')}</span>
          </span>
        })}
      </span>}
    </ToggleGroupItem>)}
  </ToggleGroup>
}

export function EnvironmentSetup(props: SetupProps) {
  const { t } = useI18n()
  const { mode, estimate } = props
  const downloads = [...estimate.runtimes, ...estimate.models]
  const localCable = downloads.find(item => item.id === 'cable' && item.bytes === 0)
  const total = downloadBytes(estimate)
  return <div className="nola-setup" data-services={mode !== 'local' || undefined}>
    {mode === 'local' ? <LocalPlans {...props} /> : <ServiceForm {...props} />}
    {!!(downloads.length || estimate.ready.length) && <section className="nola-setup__resources">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="type-body font-semibold">{t('onboarding.setupModelFiles')}</h2>
        {total > 0 && <span className="type-muted tabular-nums text-muted-foreground">
          {t('onboarding.installList')} {formatBytes(total)}
        </span>}
        {!downloads.length &&
          <span className="type-muted text-muted-foreground">{t('gateway.ready')}</span>}
      </div>
      <ul className="nola-setup__list type-muted">
        {downloads.map(item => <li key={item.id}>
          <span>{item === localCable ? t('onboarding.configureVirtualMicrophone') : item.name}</span>
          {item !== localCable && <span className="font-mono text-muted-foreground">
            {item.bytes !== undefined ? formatBytes(item.bytes) : t('onboarding.waitingItem')}
          </span>}
        </li>)}
        {estimate.ready.map(item => <li key={item.id}>
          <span>{item.name}</span><Check className="size-4 text-success" aria-label={t('onboarding.completeItem')} />
        </li>)}
      </ul>
    </section>}
  </div>
}

export function EnvironmentProgress({ estimate, phase, progress }: {
  estimate: SetupEstimate
  phase: 'review' | 'running' | 'paused' | 'failed' | 'done'
  progress?: SetupProgress
}) {
  const { t } = useI18n()
  const downloads = [...estimate.runtimes, ...estimate.models]
  const localCable = downloads.find(item => item.id === 'cable' && item.bytes === 0)
  const tasks = [...downloads, { id: 'configure', name: t('onboarding.checkSetup') }]
  const items = [...estimate.ready, ...tasks]
  const index = tasks.findIndex(item => item.id === progress?.id)
  const current = phase === 'done' ? items.length : estimate.ready.length + Math.max(index, 0)
  const fraction = progress?.fraction ?? 0
  const total = downloadBytes(estimate)
  const bytes = downloads.reduce((sum, item, index) => {
    const position = estimate.ready.length + index
    return sum + (item.bytes ?? 0) * (position < current ? 1 : position === current ? fraction : 0)
  }, 0)
  return <section className="nola-setup__progress">
    {phase === 'done' ? <CircleCheck className="mx-auto size-12 text-primary" aria-hidden="true" /> : <Progress value={100 * (total ? bytes / total : (Math.max(0, index) + fraction) / tasks.length)} aria-label={t('onboarding.setupProgress')}>
      <ProgressLabel className="w-full text-center tabular-nums">
        {total ? `${formatBytes(bytes)} / ${formatBytes(total)}` : `${Math.round(100 * (Math.max(0, index) + fraction) / tasks.length)}%`}
      </ProgressLabel>
    </Progress>}
    <ul className="nola-setup__list type-body">
      {items.map(({ id, name }, index) => {
        const active = index === current
        const done = index < current
        const percent = done ? 100 : active ? Math.round(fraction * 100) : 0
        const downloading = active && phase === 'running' && id === GAME_COMPONENT && progress?.fraction === undefined
        return <li key={id} aria-current={active ? 'step' : undefined} data-complete={done}>
          <Progress value={downloading ? null : percent} className="w-full gap-2">
            <ProgressLabel className="flex w-full items-center justify-between gap-2 type-muted">
              <span>{id === localCable?.id ? t('onboarding.configureVirtualMicrophone') : name}</span>
              <span className="tabular-nums">{done ? t('onboarding.completeItem')
                : !active ? t('onboarding.waitingItem') : phase === 'paused' ? t('onboarding.pausedSetup')
                  : phase === 'failed' ? t('gateway.failed') : downloading ? t('status.downloading') : `${percent}%`}</span>
            </ProgressLabel>
          </Progress>
        </li>
      })}
    </ul>
  </section>
}
