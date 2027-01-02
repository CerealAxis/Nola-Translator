import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { describeError, dismissNotice, notifyError, notifyWarning } from '@/components/primitives/notify'
import { BookOpen } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { FieldLabel } from '@/components/ui/field'
import { Button } from '@/components/ui/button'
import { FeatureTour } from './FeatureTour'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Skeleton } from '@/components/ui/skeleton'
import { useI18n } from '@/i18n'
import { pathOf, useRoute } from '@/routes'
import { transitionPage } from '@/route-motion'
import { actions, getBridge, stores, updateSettings, useStore } from '@/store'
import { DEFAULT_COMPUTE_SETTINGS } from '../../../shared/compute'
import { buildConfiguredCloudModels } from '../../../shared/model-availability'
import { EnvironmentSetup, EnvironmentProgress } from './EnvironmentSetup'
import { OnboardingLayout, stepLabels, STEPS } from './OnboardingLayout'
import { FeatureSelection, LanguageSelection, ModeSelection } from './OnboardingSelections'
import { WelcomePage } from './WelcomePage'
import { featureNeeds, MODES, ONBOARDING_FEATURES, SKIP_ONBOARDING_DOWNLOADS_KEY, type ModelSelections, type OnboardingPreferences, type OnboardingStep, type SetupMode, type Tier } from './onboarding.store'
import { applySetupModels, downloadBytes, estimateSetup, GAME_COMPONENT, installSetup, scanSetup, simulateSetup, type SetupEstimate, type SetupInventory, type SetupProgress } from './setup-install'
import { isOnline, localPlanDifferences, recommendSetup, resolveSetupConfiguration, setupProvider, validSetupEndpoint, type ServiceDrafts, type SetupConfiguration, type SetupPlan } from './setup-plan'
import './onboarding.css'

function toggle<T>(items: T[], item: T): T[] {
  return items.includes(item) ? items.filter(value => value !== item) : [...items, item]
}

export default function OnboardingPage() {
  const { language, t } = useI18n()
  const gameComponentName = t('onboarding.gameComponent')
  const { navigate } = useRoute()
  const settings = useStore(stores.settings, state => state.settings)
  const credentials = useStore(stores.models, state => state.credentials)
  const [skipDownloads] = useState(() => import.meta.env.DEV && sessionStorage.getItem(SKIP_ONBOARDING_DOWNLOADS_KEY) === 'true')
  const [step, setStep] = useState<OnboardingStep>('welcome')
  const [tour, setTour] = useState(false)
  const [preferences, setPreferences] = useState<OnboardingPreferences>({ selectedFeatures: [...ONBOARDING_FEATURES], selectedLanguages: [], targetLanguages: [] })
  const [manualTargets, setManualTargets] = useState(false)
  const [chosenMode, setMode] = useState<SetupMode>()
  const [tier, setTier] = useState<Tier>()
  const [selections, setSelections] = useState<ModelSelections>({})
  const [inventory, setInventory] = useState<SetupInventory>()
  const [scanAttempt, setScanAttempt] = useState(0)
  const [scanFailure, setScanFailure] = useState<{ cause?: unknown }>()
  const scanFailed = !!scanFailure
  const [drafts, setDrafts] = useState<ServiceDrafts>({})
  const [confirmed, setConfirmed] = useState<{ estimate: SetupEstimate; configuration: SetupConfiguration }>()
  const [progress, setProgress] = useState<Record<string, SetupProgress>>({})
  const active = Object.values(progress).filter(item => item.state === 'running')
  const canPause = active.length > 0 && active.every(item => item.canPause)
  const [phase, setPhase] = useState<'review' | 'running' | 'paused' | 'failed' | 'done'>('review')
  const operation = useRef<AbortController | null>(null)
  const finishing = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const { selectedFeatures, selectedLanguages } = preferences
  const needs = featureNeeds(preferences)
  const steps = needs.asr || needs.mt ? STEPS : STEPS.filter(item => item !== 'languages')
  const uiTarget = language === 'zh-CN' ? 'zh' : language === 'zh-TW' || language === 'zh-HK' ? 'zh-Hant' : language
  const targetLanguages = manualTargets ? preferences.targetLanguages : [uiTarget]
  const sameLanguage = needs.mt && selectedLanguages.length === 1 && targetLanguages.length === 1 && selectedLanguages[0] === targetLanguages[0]
  const languageNotice = useRef<string | undefined>(undefined)

  useEffect(() => () => {
    operation.current?.abort()
    operation.current = null
  }, [])

  useEffect(() => {
    if (!skipDownloads && settings && settings.onboardingStatus === undefined) {
      void updateSettings({ onboardingStatus: 'pending' }).catch(() => undefined)
    }
  }, [settings?.onboardingStatus, !!settings, skipDownloads])

  useEffect(() => {
    if (step !== 'languages' || !sameLanguage) return
    return () => {
      if (languageNotice.current) dismissNotice(languageNotice.current)
      languageNotice.current = undefined
    }
  }, [step, sameLanguage])

  useEffect(() => {
    const bridge = getBridge()
    let active = true
    if (!bridge) { setScanFailure({}); return }
    void scanSetup(bridge).then(result => {
      if (active) setInventory(result)
    }, cause => { if (active) setScanFailure({ cause }) })
    return () => { active = false }
  }, [scanAttempt])

  useEffect(() => {
    if (step === 'mode' && scanFailure) notifyError(t('onboarding.setupFailed'), { cause: scanFailure.cause })
  }, [step, scanFailure, t])

  useLayoutEffect(() => {
    const title = heading.current
    const stage = title?.closest<HTMLElement>('.nola-onboarding__stage')
    if (stage) stage.scrollTop = 0
    title?.focus({ preventScroll: true })
  }, [step, confirmed, tour])

  const plans = useMemo(() => {
    if (!inventory || (step !== 'mode' && step !== 'environment')) return
    const services = settings ? Object.values(buildConfiguredCloudModels(settings, credentials)).flat() : []
    const device = { compute: settings?.compute ?? DEFAULT_COMPUTE_SETTINGS, snapshot: inventory.computeSnapshot,
      runtimes: inventory.runtimeSnapshot, choices: inventory.choices }
    const inputs = manualTargets ? preferences : { ...preferences, targetLanguages: [uiTarget] }
    const recommend = (mode: SetupMode, size: Tier | 'balanced') =>
      recommendSetup(inputs, inventory.mainlandChina, inventory.resources, device, mode, size, services)
    const localPlan = (tier: Tier, plan: SetupPlan) => {
      const install = estimateSetup(inventory, plan, inputs.selectedFeatures, gameComponentName)
      return { tier, plan, bytes: downloadBytes(install),
        viable: !plan.unavailableSlots.length && !plan.unsupportedOcr.length && !install.unavailable.length }
    }
    const lite = localPlan('lite', recommend('local', 'lite'))
    let full = localPlan('full', recommend('local', 'full'))
    if (!full.viable) {
      const fallback = localPlan('full', recommend('local', 'balanced'))
      if (fallback.viable) full = fallback
    }
    if (!full.viable && lite.viable) full = { ...lite, tier: 'full' }
    const differences = lite.viable && full.viable ? localPlanDifferences(lite.plan, full.plan) : []
    lite.viable = differences.length > 0
    const tiers = [lite, full]
    const preferred = lite.viable ? lite : full
    const local = tiers.find(item => item.tier === tier && item.viable) ?? preferred
    const hybrid = recommend('hybrid', 'balanced')
    return { tiers, differences, preferred: preferred.tier, local: local.plan, selectedTier: local.tier, hybrid }
  }, [inventory, step, settings, credentials, preferences, manualTargets, uiTarget, tier, gameComponentName])

  function reason(plan: SetupPlan, mode: SetupMode) {
    const missing = [...plan.unavailableSlots]
    if (plan.unsupportedOcr.length && !missing.includes('ocr')) missing.push('ocr')
    if (missing.length) return t('onboarding.setupUnavailable', {
      models: new Intl.ListFormat(language).format(missing.map(slot => t(`onboarding.modelSlot.${slot}`))),
    })
    if (mode === 'local' && !plans?.tiers.some(item => item.viable)) return t('onboarding.unsupportedOption')
    if (mode === 'hybrid') {
      const hasOnlineChoice = Object.entries(plan.defaults).some(([slot, id]) =>
        id && Object.keys(plan.options[slot as keyof SetupPlan['options']]).some(isOnline))
      if (!hasOnlineChoice) return t('onboarding.noCombination')
    }
  }
  const reasons: Partial<Record<SetupMode, string>> = {}
  if (plans) for (const mode of MODES) {
    const message = reason(plans[mode], mode)
    if (message) reasons[mode] = message
  }
  const recommended = plans && (!reasons.local ? 'local' : !reasons.hybrid ? 'hybrid' : undefined)
  const mode = chosenMode && !reasons[chosenMode] ? chosenMode : recommended
  const plan = plans && mode && plans[mode]
  const configuration = plan && resolveSetupConfiguration(plan, selections)
  const estimate = inventory && configuration && estimateSetup(inventory, configuration, selectedFeatures, gameComponentName)

  function changePreferences(patch: Partial<OnboardingPreferences>) {
    setPreferences(current => ({ ...current, ...patch }))
    setSelections({})
    setTier(undefined)
  }

  function changePage(next: OnboardingStep, backward: boolean) {
    if (operation.current) return
    transitionPage(settings?.appearance.pageTransition ?? 'fade', backward, () => {
      flushSync(() => {
        setConfirmed(undefined)
        if (confirmed) setScanAttempt(attempt => attempt + 1)
        setProgress({})
        setPhase('review')
        setStep(next)
      })
    })
  }

  function move(next: OnboardingStep) {
    changePage(next, STEPS.indexOf(next) < STEPS.indexOf(step))
  }

  async function finish() {
    if (operation.current || finishing.current) return
    finishing.current = true
    try {
      if (!skipDownloads && phase !== 'done' && settings?.onboardingStatus !== 'completed') {
        await updateSettings({ onboardingStatus: 'dismissed' })
      }
      navigate(pathOf('home'))
    } catch (cause) {
      finishing.current = false
      notifyError(t('notice.save'), { cause })
    }
  }

  async function startSetup() {
    if (operation.current || finishing.current || !estimate || !inventory || !configuration) return
    const bridge = getBridge()
    if (!bridge || estimate.unavailable.length) {
      notifyError(t(bridge ? 'notice.model' : 'notice.load'), { description: estimate.unavailable.join(', ') })
      return
    }
    for (const { id } of skipDownloads ? [] : estimate.online) {
      const preset = setupProvider(id)
      if (!preset) continue
      const draft = drafts[id]
      const field = !draft?.key?.trim() ? id : preset.service === 'aliyun' && !draft.workspace?.trim() ? 'aliyun-workspace'
        : !(draft.model ?? preset.model).trim() ? id + '-model'
          : draft.endpoint !== undefined && !validSetupEndpoint(draft.endpoint) ? id + '-endpoint' : undefined
      if (field) {
        document.getElementById(field)?.focus()
        notifyWarning(field === id ? t('modelCloudPreview.keyRequired') : field === 'aliyun-workspace'
          ? t('modelCloudPreview.workspaceRequired') : field.endsWith('-endpoint')
            ? t('modelCloudPreview.invalidAddress') : t('onboarding.modelIdRequired'))
        return
      }
    }
    const controller = new AbortController()
    const { signal } = controller
    operation.current = controller
    const install = confirmed ?? { estimate, configuration }
    let saving = false
    const report = (progress: SetupProgress) => setProgress(current => ({ ...current, [progress.id]: progress }))
    try {
      transitionPage(settings?.appearance.pageTransition ?? 'fade', false, () => {
        flushSync(() => {
          setConfirmed(install)
          setPhase('running')
          if (!skipDownloads) setProgress(current => Object.fromEntries(
            Object.entries(current).filter(([, item]) => item.state === 'done'),
          ))
        })
      })
      if (skipDownloads) {
        await simulateSetup(install.estimate, report, signal, progress)
        signal.throwIfAborted()
        setDrafts({})
        setPhase('done')
        return
      }
      const failures = await installSetup(bridge, install.estimate, report, signal)
      signal.throwIfAborted()
      if (failures.size) {
        setPhase('failed')
        const cause = failures.values().next().value
        if (failures.size === 1 && failures.has(GAME_COMPONENT)) {
          const invalid = describeError(cause)?.includes('gameComponentInvalid')
          notifyError(t(invalid ? 'notice.gameComponentInvalid' : 'notice.gameComponentDownloadFailed'), { cause })
        } else {
          const names = [...install.estimate.runtimes, ...install.estimate.models]
            .filter(item => failures.has(item.id)).map(item => item.name)
          notifyError(t('notice.install'), { cause, description: names.join(', ') })
        }
        return
      }
      saving = true
      report({ id: 'configure', state: 'running' })
      await applySetupModels(bridge, install.configuration, preferences, drafts, signal)
      signal.throwIfAborted()
      report({ id: 'configure', state: 'done' })
      setDrafts({})
      setPhase('done')
      void actions.models.loadModels().catch(() => undefined)
      void actions.settings.loadRuntimeComponents().catch(() => undefined)
      void actions.settings.refreshComputeDevices().catch(() => undefined)
    } catch (cause) {
      if (operation.current !== controller) return
      setPhase(signal.aborted ? 'paused' : 'failed')
      if (!signal.aborted) {
        if (saving) report({ id: 'configure', state: 'failed' })
        notifyError(t(saving ? 'notice.save' : 'notice.install'), { cause })
      }
    } finally {
      if (operation.current === controller) operation.current = null
    }
  }

  function advance() {
    if (step === 'languages' && sameLanguage) {
      if (languageNotice.current) dismissNotice(languageNotice.current)
      languageNotice.current = notifyWarning(t('screen.errors.sameLanguage'))
      return
    }
    if (step === 'environment') {
      if (phase === 'done') return setTour(true)
      if (phase === 'running') {
        if (canPause) operation.current?.abort()
        return
      }
      void startSetup()
      return
    }
    if (step === 'mode' && scanFailed) {
      setScanFailure(undefined)
      setScanAttempt(attempt => attempt + 1)
      return
    }
    if (step === 'mode' && plans && !mode) {
      move(steps.includes('languages') ? 'languages' : 'features')
      return
    }
    move(steps[steps.indexOf(step) + 1])
  }

  if (tour) return <TooltipProvider delay={350}>
    <FeatureTour selected={selectedFeatures} target={targetLanguages[0] ?? uiTarget}
      settings={settings?.voiceAssistant} back={() => setTour(false)}
      finish={step === 'features' ? () => setTour(false) : finish} preview={step === 'features'} />
  </TooltipProvider>

  const title = step === 'features' ? 'featuresTitle' : step === 'languages' ? 'languagesTitle'
    : step === 'mode' ? 'modeTitle' : phase === 'done' ? 'setupFinished' : phase === 'paused' ? 'pausedSetup' : phase === 'failed' ? 'setupFailed' : confirmed ? 'preparing'
      : mode === 'local' ? 'localTitle' : 'hybridTitle'
  const intro = step === 'languages' ? needs.mt ? 'languagesIntro' : 'dictationLanguages'
    : step === 'mode' ? 'modeIntro' : undefined
  const next = step === 'welcome' ? undefined : step === 'mode' && scanFailed || phase === 'failed' ? 'retry'
    : step === 'mode' && plans && !mode ? steps.includes('languages') ? 'changeLanguages' : 'featuresStep'
    : step !== 'environment' ? 'next' : phase === 'done' ? 'tourTitle'
      : phase === 'running' ? 'pauseSetup' : phase === 'paused' ? 'resumeSetup'
        : estimate && !estimate.runtimes.length && !estimate.models.length ? 'saveSetup' : 'confirmPlan'
  const disabled = step === 'features' ? !selectedFeatures.length : step === 'languages' ? !selectedLanguages.length || needs.mt && !targetLanguages.length
    : step === 'mode' && !plans && !scanFailed || phase === 'running' && !canPause

  return <TooltipProvider delay={350}>
    <OnboardingLayout step={step} index={steps.indexOf(step)} titles={steps.map(item => t(`onboarding.${stepLabels[item]}`))}
      secondary={step === 'features' ? <Button variant="bare" disabled={!selectedFeatures.length} onClick={() => setTour(true)}>
        <BookOpen data-icon="inline-start" />{t('onboarding.tourTitle')}
      </Button> : step === 'environment' && phase === 'done' && <Button variant="bare" onClick={finish}>{t('onboarding.startUsing')}</Button>}
      next={next && t(`onboarding.${next}`)} disabled={disabled}
      advance={advance} running={phase === 'running'} onBack={confirmed ? () => changePage(step, true) : undefined}
      move={index => move(steps[index])} exit={finish}>
      {step === 'welcome' ? <WelcomePage onContinue={() => move('features')} /> : <>
        <div className="nola-onboarding__heading">
          <h1 id="nola-onboarding-heading" className="type-h3" ref={heading} tabIndex={-1}>{t(`onboarding.${title}`)}</h1>
          {step === 'features' && <Button variant="bare" size="sm" onClick={() =>
            changePreferences({ selectedFeatures: selectedFeatures.length ? [] : [...ONBOARDING_FEATURES] })}>
            {t(selectedFeatures.length ? 'records.clearSelection' : 'wordRules.selectAll')}
          </Button>}
          {intro && <p className="type-muted">{t(`onboarding.${intro}`)}</p>}
        </div>
        {step === 'features' && <FeatureSelection selected={selectedFeatures}
          toggle={value => changePreferences({ selectedFeatures: toggle(selectedFeatures, value) })} />}
        {step === 'languages' && <>
          <LanguageSelection selected={selectedLanguages} toggle={code => changePreferences({ selectedLanguages: toggle(selectedLanguages, code) })} />
          {(needs.optionalTranslation || needs.optionalLlm || needs.optionalDubbing) &&
            <div className="flex flex-wrap gap-4">
              {needs.optionalTranslation && <FieldLabel>
                <Checkbox checked={!!preferences.transcribeOnly}
                  onCheckedChange={transcribeOnly => changePreferences({ transcribeOnly })} />
                {t('onboarding.transcribeOnly')}
              </FieldLabel>}
              {needs.optionalLlm && <FieldLabel>
                <Checkbox checked={!!preferences.prepareLlm}
                  onCheckedChange={prepareLlm => changePreferences({ prepareLlm })} />
                {t('onboarding.prepareLlm')}
              </FieldLabel>}
              {needs.optionalDubbing && <FieldLabel>
                <Checkbox checked={preferences.dubVideo !== false}
                  onCheckedChange={dubVideo => changePreferences({ dubVideo })} />
                {t('onboarding.prepareDubbing')}
              </FieldLabel>}
            </div>}
          {needs.mt && <LanguageSelection target selected={targetLanguages} toggle={code => {
            setManualTargets(true)
            changePreferences({ targetLanguages: toggle(targetLanguages, code) })
          }} />}
        </>}
        {step === 'mode' && (plans ? <ModeSelection mode={mode} recommended={recommended} reasons={reasons} select={value => {
          if (mode !== value) setSelections({})
          setMode(value)
        }} /> : !scanFailed && <div className="grid justify-items-center gap-3" role="status">
          <Skeleton className="h-2 w-48" />{t('onboarding.task.detectDevice')}
        </div>)}
        {confirmed && <EnvironmentProgress estimate={confirmed.estimate} progress={progress} phase={phase} />}
        {step === 'environment' && !confirmed && plans && mode && plan && configuration && estimate && inventory &&
          <EnvironmentSetup mode={mode} plan={plan} configuration={configuration} resources={inventory.resources}
            estimate={estimate} tier={plans.selectedTier} tiers={plans.tiers} preferred={plans.preferred}
            differences={plans.differences} selectTier={setTier}
            drafts={drafts} changeDraft={(id, patch) => setDrafts(current => ({ ...current, [id]: { ...current[id], ...patch } }))}
            change={(slot, value) => setSelections(current => ({ ...current, [slot]: value }))} />}
      </>}
    </OnboardingLayout>
  </TooltipProvider>
}
