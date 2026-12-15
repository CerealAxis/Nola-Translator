import { useState, type ReactNode } from 'react'
import { Check, Circle, CircleAlert, LoaderCircle } from 'lucide-react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { Card, CardContent } from '@/components/ui/card'
import { Field } from '@/components/ui/field'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectFieldLabel, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useI18n } from '@/i18n'
import { usePrefersReducedMotion } from '@/theme/motion-preferences'
import { languageName } from '../../../shared/languages'
import { MODEL_SLOTS, type ModelSlot } from './onboarding.store'
import type { SetupInstallPlan, SetupProgress } from './setup-install'
import { MODEL_OPTIONS, SETUP_TASKS, type SetupConfiguration, type SetupPlan } from './setup-plan'

const NO_MODEL = 'none'

interface EnvironmentSetupProps {
  plan: SetupPlan
  configuration: SetupConfiguration
  onModelsChange: (slot: ModelSlot, selection: string[]) => void
}

export function EnvironmentSetup({ plan, configuration, onModelsChange }: EnvironmentSetupProps) {
  const { language, t } = useI18n()
  const [showAll, setShowAll] = useState(false)
  const none = t('onboarding.noModel')
  const list = new Intl.ListFormat(language)
  const number = new Intl.NumberFormat(language)
  const languageNames = (codes: string[]) => list.format(codes.map(code => languageName(code, language)))

  return <Card size="sm" role="group" aria-labelledby="nola-onboarding-recommendation">
      <CardContent className="nola-onboarding__stack">
        <div className="nola-onboarding__model-grid">
          {MODEL_SLOTS.filter(slot => slot !== 's2s' && (showAll || slot !== 'textDetection' && (
            plan.models[slot].length || configuration.models[slot].length
            || plan.unavailableSlots.includes(slot) || slot === 'asr' && plan.unsupportedAsr.length
            || slot === 'ocr' && plan.unsupportedOcr.length
          ))).map(slot => {
            const items = MODEL_OPTIONS[slot]
            const selected = configuration.models[slot]
            const selectionLabel = selected.length > 1
              ? t('onboarding.selectedModels', { count: number.format(selected.length) })
              : items[selected[0]] ?? none
            return <Field key={slot}>
              <Select multiple value={selected} onValueChange={value => onModelsChange(slot, value.includes(NO_MODEL) ? [] : value)}>
                <SelectFieldLabel>{t(`onboarding.modelSlot.${slot}`)}</SelectFieldLabel>
                <SelectTrigger title={selectionLabel}>
                  <SelectValue>{selectionLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={NO_MODEL}>{none}</SelectItem>
                    {Object.entries(items).filter(([id]) => plan.availableModels.has(id))
                      .map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          })}
        </div>
        {!!plan.unsupportedAsr.length && <p className="type-muted text-muted-foreground">
          {t('onboarding.asrCoverage', { languages: languageNames(plan.unsupportedAsr) })}
        </p>}
        {!!plan.unsupportedOcr.length && <p className="type-muted text-muted-foreground">
          {t('onboarding.ocrCoverage', { languages: languageNames(plan.unsupportedOcr) })}
        </p>}
        {plan.unavailableSlots.some(slot => !configuration.models[slot].length) && <p className="type-muted text-muted-foreground">
          {t('onboarding.setupUnavailable', { models: list.format(plan.unavailableSlots.filter(slot => !configuration.models[slot].length)
            .map(slot => t(`onboarding.modelSlot.${slot}`))) })}
        </p>}
        <Button type="button" variant="link" className="self-start" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
          {t(showAll ? 'onboarding.hideModelOptions' : 'onboarding.moreModelOptions')}
        </Button>
      </CardContent>
  </Card>
}

export function EnvironmentInstallList({ plan, driver }: { plan: SetupInstallPlan; driver?: ReactNode }) {
  const { language, t } = useI18n()
  const size = new Intl.NumberFormat(language, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 })
  const groups = [
    { key: 'setupModelFiles' as const, items: plan.models.filter(item => !item.id.startsWith('python-')) },
    { key: 'setupOnline' as const, items: plan.online },
  ].filter(group => group.items.length)
  if (!groups.length && !driver) return null

  return <section className="nola-onboarding__summary" aria-label={t('onboarding.installList')}>
    {groups.map(group => <div key={group.key}>
      <h2 className="type-small">{t(`onboarding.${group.key}`)}</h2>
      <ul className="nola-onboarding__install-items type-body text-muted-foreground">
        {group.items.map(item => <li key={item.id}>{item.name}{item.bytes ? ` · ${size.format(item.bytes / 1e6)}` : ''}</li>)}
      </ul>
    </div>)}
    {driver && <div>
      <h2 className="type-small">{t('onboarding.setupDrivers')}</h2>
      {driver}
    </div>}
  </section>
}

function RecommendationPanel({ children }: { children: ReactNode }) {
  const present = useIsPresent()
  const reducedMotion = usePrefersReducedMotion()
  return <motion.div className="nola-onboarding__recommendation" inert={!present}
    initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
    transition={{
      height: { duration: reducedMotion ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] },
      opacity: { duration: reducedMotion ? 0 : 0.17, ease: [0.16, 1, 0.3, 1] },
    }}>
    <div className="nola-onboarding__recommendation-body nola-onboarding__stack">{children}</div>
  </motion.div>
}

export function EnvironmentProgress({ done, recommendationReady, recommendation, onRecommendationClosed, failed, progress }: {
  done: number
  recommendationReady: boolean
  recommendation?: ReactNode
  onRecommendationClosed: () => void
  failed: boolean
  progress?: SetupProgress
}) {
  const { language, t } = useI18n()
  const reducedMotion = usePrefersReducedMotion()
  const percent = progress?.fraction === undefined ? '' : new Intl.NumberFormat(language, { style: 'percent' }).format(progress.fraction)
  return <section className="nola-onboarding__stack" aria-label={t('onboarding.setupProgress')}>
    <div className="nola-onboarding__progress-caption">
      <span>{t('onboarding.setupProgress')}</span>
      <span>{done} / {SETUP_TASKS.length}</span>
    </div>
    <progress className="nola-onboarding__progress" value={done} max={SETUP_TASKS.length} aria-label={t('onboarding.setupProgress')} />
    <p role="status" className="sr-only">
      {done === SETUP_TASKS.length ? t('onboarding.setupFinished') : t(failed ? 'onboarding.setupFailed'
        : recommendationReady ? 'onboarding.confirmPlan' : `onboarding.task.${SETUP_TASKS[done]}`)}
    </p>
    <ol className="nola-onboarding__tasks">
      {SETUP_TASKS.map((task, index) => {
        const running = index === done && !recommendationReady && !failed
        const Icon = index < done ? Check : running ? LoaderCircle : index === done && failed ? CircleAlert : Circle
        return <li key={task} aria-current={index === done ? 'step' : undefined} data-done={index < done || undefined}>
          <div className="nola-onboarding__task-row" id={index === 1 ? 'nola-onboarding-recommendation' : undefined}>
            <Icon className={running && !reducedMotion ? 'nola-spinner' : undefined} aria-hidden="true" />
            {t(`onboarding.task.${task}`)}
          </div>
          {index === done && progress && <p className="type-muted text-muted-foreground pl-6">
            {progress.name}{percent ? ` · ${percent}` : ''}
          </p>}
          {index === 1 && <AnimatePresence onExitComplete={onRecommendationClosed}>
            {recommendation && <RecommendationPanel key="recommendation">{recommendation}</RecommendationPanel>}
          </AnimatePresence>}
        </li>
      })}
    </ol>
  </section>
}
