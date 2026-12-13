import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { notifyError } from '@/components/primitives/notify'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { useI18n } from '@/i18n'
import { pathOf, useRoute } from '@/routes'
import { transitionPage } from '@/route-motion'
import { actions, getBridge, settingsStore, stores, useStore } from '@/store'
import { useVirtualCableInstaller } from '@/use-virtual-cable-installer'
import { meetingCable } from '../../../shared/virtual-audio'
import { EnvironmentInstallList, EnvironmentProgress, EnvironmentSetup } from './EnvironmentSetup'
import { OnboardingLayout } from './OnboardingLayout'
import { FeatureSelection, LanguageSelection } from './OnboardingSelections'
import { WelcomePage } from './WelcomePage'
import { readOnboardingPreferences, setupPreferenceKey, writeOnboardingRecord, type ModelSlot, type OnboardingPreferences, type OnboardingRecord, type OnboardingStep } from './onboarding.store'
import { applySetupModels, createInstallPlan, installSetupModels, installSetupRuntimes, scanSetup, type SetupInstallPlan, type SetupInventory, type SetupProgress } from './setup-install'
import { recommendSetup, resolveSetupConfiguration, SETUP_TASKS, type SetupConfiguration, type SetupPlan } from './setup-plan'
import { DEFAULT_COMPUTE_SETTINGS } from '../../../shared/compute'
import { LANGUAGE_CODES } from '../../../shared/languages'
import './onboarding.css'

const STEPS: readonly OnboardingStep[] = ['welcome', 'features', 'languages', 'environment']

function toggleSelection<T>(items: T[], item: T): T[] {
  return items.includes(item) ? items.filter(value => value !== item) : [...items, item]
}

export default function OnboardingPage() {
  const { language, t } = useI18n()
  const { navigate } = useRoute()
  const [step, setStep] = useState<OnboardingStep>('welcome')
  const [preferences, setPreferences] = useState(readOnboardingPreferences)
  const [modelPreferencesFor, setModelPreferencesFor] = useState(() => setupPreferenceKey(preferences))
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [done, setDone] = useState<number | null>(null)
  const [plan, setPlan] = useState<SetupPlan>()
  const [inventory, setInventory] = useState<SetupInventory>()
  const [confirmed, setConfirmed] = useState<{ configuration: SetupConfiguration; install: SetupInstallPlan; installCable: boolean }>()
  const [installCable, setInstallCable] = useState(true)
  const { installLabel, cableName, canInstall: canInstallCable, install: installVirtualCable } = useVirtualCableInstaller()
  const needsCable = canInstallCable && preferences.selectedFeatures.includes('bidirectional')
  const devices = useStore(stores.models, state => state.devices)
  const cable = needsCable ? meetingCable(devices) : undefined
  const [progress, setProgress] = useState<SetupProgress>()
  const [failed, setFailed] = useState(false)
  const operation = useRef<AbortController | null>(null)
  const finishing = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const isFeatures = step === 'features'
  const isLanguages = step === 'languages'
  const isEnvironment = step === 'environment'
  const isDone = done === SETUP_TASKS.length
  const reviewing = done === 1 && Boolean(plan) && !confirmed
  const preferenceKey = setupPreferenceKey(preferences)
  const modelSelections = modelPreferencesFor === preferenceKey ? preferences.models : {}
  const settings = settingsStore.getState().settings
  const interfaceLanguage = language === 'zh-CN' ? 'zh' : language === 'zh-TW' || language === 'zh-HK' ? 'zh-Hant' : language
  const savedTarget = settings?.modelGateway.targetLanguage
  const targetLanguage = preferences.targetLanguage ?? (savedTarget && LANGUAGE_CODES.includes(savedTarget) ? savedTarget : interfaceLanguage)
  const configuration = plan && resolveSetupConfiguration(plan, modelSelections)
  const install = inventory && configuration && createInstallPlan(inventory, configuration, preferences.selectedFeatures)

  useEffect(() => () => operation.current?.abort(), [])

  useLayoutEffect(() => {
    const current = heading.current
    const scroller = current?.closest<HTMLElement>('.nola-onboarding__scroll')
    if (scroller) scroller.scrollTop = 0
    current?.focus({ preventScroll: true })
  }, [step])

  async function run(action: (bridge: NonNullable<ReturnType<typeof getBridge>>, signal: AbortSignal) => Promise<void>) {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setFailed(false)
    try {
      const bridge = getBridge()
      if (!bridge) throw new Error('Desktop bridge unavailable')
      await action(bridge, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) return
      setFailed(true)
      notifyError(t('onboarding.setupFailed'), { cause: error })
    } finally {
      if (operation.current === controller) operation.current = null
    }
  }

  function scan() {
    setDone(0)
    void run(async (bridge, signal) => {
      const [scanned] = await Promise.all([
        scanSetup(bridge),
        needsCable ? actions.models.probeAudioDevices().catch(() => undefined) : undefined,
      ])
      signal.throwIfAborted()
      setDone(1)
      setInventory(scanned)
      setPlan(recommendSetup(preferences, scanned.mainlandChina, scanned.resources, {
        compute: settings?.compute ?? DEFAULT_COMPUTE_SETTINGS, snapshot: scanned.computeSnapshot, runtimes: scanned.runtimeSnapshot,
      }, targetLanguage))
    })
  }

  function selectModels(slot: ModelSlot, selection: string[]) {
    setPreferences(current => ({
      ...current,
      models: { ...(setupPreferenceKey(current) === modelPreferencesFor ? current.models : {}), [slot]: selection },
    }))
    setModelPreferencesFor(preferenceKey)
  }

  function installConfirmed() {
    if (!confirmed || !inventory) return
    setProgress(undefined)
    void run(async (bridge, signal) => {
      if (done !== 3) {
        setDone(2)
        await installSetupRuntimes(bridge, confirmed.install, setProgress, signal)
      }
      signal.throwIfAborted()
      setProgress(undefined)
      setDone(3)
      await installSetupModels(bridge, confirmed.install, inventory.mainlandChina, setProgress, signal)
      signal.throwIfAborted()
      await applySetupModels(bridge, confirmed.configuration, signal)
      signal.throwIfAborted()
      if (confirmed.installCable) {
        setProgress({ name: installLabel })
        await installVirtualCable(signal)
        signal.throwIfAborted()
      }
      setProgress(undefined)
      setDone(SETUP_TASKS.length)
    })
  }

  const installWhenHidden = useEffectEvent(() => {
    if (document.hidden && !failed) installConfirmed()
  })

  useEffect(() => {
    if (!confirmed || done !== 1) return
    // Electron can suspend animation frames while the window is hidden.
    const resume = () => installWhenHidden()
    resume()
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  }, [confirmed, done])

  function moveTo(next: OnboardingStep, update?: () => void) {
    const style = settingsStore.getState().settings?.appearance.pageTransition ?? 'fade'
    transitionPage(style, STEPS.indexOf(next) < STEPS.indexOf(step), () => {
      flushSync(() => {
        update?.()
        setStep(next)
      })
    })
  }

  async function finish(status: OnboardingRecord['status'], setupMode: OnboardingPreferences['setupMode']) {
    if (finishing.current) return
    finishing.current = true
    operation.current?.abort()
    let saveFailed = false
    try {
      writeOnboardingRecord(status, { ...preferences, models: modelSelections, setupMode },
        status === 'completed' && setupMode === 'automatic' ? confirmed?.configuration : undefined)
    } catch {
      saveFailed = true
    }
    try {
      await getBridge()?.settings.update({ onboardingStatus: status })
    } catch {
      saveFailed = true
    }
    if (saveFailed) notifyError(t('onboarding.saveFailed'))
    navigate(pathOf('home'))
  }

  function advance() {
    if (finishing.current) return
    if (isFeatures && preferences.selectedFeatures.length) moveTo('languages')
    if (isLanguages && preferences.selectedLanguages.length) moveTo('environment')
    if (!isEnvironment) return
    if (failed && confirmed) installConfirmed()
    else if (failed || done === null) scan()
    else if (reviewing && configuration && install) {
      if (install.unavailable.length) {
        notifyError(t('notice.failed'), { description: [t('onboarding.setupFailed'), install.unavailable.join(', ')].join('\n') })
        return
      }
      setConfirmed({ configuration, install, installCable: needsCable && !cable && installCable })
      heading.current?.focus({ preventScroll: true })
    } else if (isDone) void finish('completed', 'automatic')
  }

  function skip() {
    if (finishing.current) return
    if (isFeatures) {
      moveTo('languages', () => setPreferences(current => ({ ...current, selectedFeatures: [] })))
    } else if (isLanguages) {
      moveTo('environment', () => setPreferences(current => ({ ...current, selectedLanguages: [] })))
    } else {
      void finish('completed', 'manual')
    }
  }

  function back() {
    if (finishing.current) return
    if (isLanguages) moveTo('features')
    if (isEnvironment) moveTo('languages', () => {
      setDone(null)
      setPlan(undefined)
      setInventory(undefined)
      setConfirmed(undefined)
      setFailed(false)
    })
  }

  const title = isFeatures ? 'featuresTitle' : isLanguages ? 'languagesTitle' : isDone ? 'setupFinished' : 'quickSetup'
  const description = isFeatures ? 'featuresIntro' : isLanguages ? 'languagesIntro' : isDone ? undefined : 'environmentIntro'
  const nextLabel = !isEnvironment ? 'next' : failed ? 'retry' : isDone ? 'startUsing' : reviewing ? 'confirmPlan' : done === null ? 'quickSetup' : undefined
  const canSubmit = isFeatures ? preferences.selectedFeatures.length > 0 : isLanguages ? preferences.selectedLanguages.length > 0
    : Boolean(nextLabel)
  const canLeaveStep = !isEnvironment || done === null || reviewing || (failed && !confirmed)

  return <div className="nola-onboarding" data-quick-setup={isEnvironment || undefined}>
    {step === 'welcome' && <div className="nola-onboarding__drag nola-drag" aria-hidden="true" />}
    <TooltipProvider delay={350}>
      {step === 'welcome' ? <WelcomePage onContinue={() => moveTo('features')} /> : (
        <OnboardingLayout stepIndex={isFeatures ? 0 : isLanguages ? 1 : 2}
          submitLabel={nextLabel && t(`onboarding.${nextLabel}`)} submitDisabled={!canSubmit}
          onSubmit={event => { event.preventDefault(); advance() }}
          onSkip={canLeaveStep ? skip : undefined}
          onBack={!isFeatures && canLeaveStep ? back : undefined}
          onExit={() => void finish('dismissed', preferences.setupMode)}>
          <div className="nola-onboarding__heading">
            <h1 id="nola-onboarding-heading" className="type-h3" ref={heading} tabIndex={-1}>{t(`onboarding.${title}`)}</h1>
            {description && <p className="type-body text-muted-foreground">{t(`onboarding.${description}`)}</p>}
          </div>
          {isFeatures && <div className="nola-onboarding__stack">
            <FeatureSelection selected={preferences.selectedFeatures}
              toggle={feature => setPreferences(current => ({ ...current, selectedFeatures: toggleSelection(current.selectedFeatures, feature) }))} />
            {window.nolaTranslator?.isWindows !== false && preferences.selectedFeatures.includes('game') && <Field className="flex-row items-center justify-between">
              <FieldLabel htmlFor="onboarding-game-hook">{t('onboarding.gameHookOnly')}</FieldLabel>
              <Switch id="onboarding-game-hook" checked={preferences.gameHookOnly ?? false}
                onCheckedChange={gameHookOnly => setPreferences(current => ({ ...current, gameHookOnly }))}><SwitchThumb /></Switch>
            </Field>}
            {preferences.selectedFeatures.includes('manga') && <Field className="flex-row items-center justify-between">
              <FieldLabel htmlFor="onboarding-comic-fonts">{t('onboarding.matchComicFonts')}</FieldLabel>
              <Switch id="onboarding-comic-fonts" checked={preferences.matchComicFonts ?? false}
                onCheckedChange={matchComicFonts => setPreferences(current => ({ ...current, matchComicFonts }))}><SwitchThumb /></Switch>
            </Field>}
          </div>}
          {isLanguages && <LanguageSelection target={targetLanguage}
            setTarget={targetLanguage => setPreferences(current => ({ ...current, targetLanguage }))} selected={preferences.selectedLanguages}
            toggle={code => setPreferences(current => ({ ...current, selectedLanguages: toggleSelection(current.selectedLanguages, code) }))}
            query={query} setQuery={setQuery} showAll={showAll} setShowAll={setShowAll} />}
          {isEnvironment && done !== null && <EnvironmentProgress done={done} recommendationReady={done === 1 && Boolean(plan)}
            failed={failed} progress={progress}
            onRecommendationClosed={() => { if (confirmed && done === 1) installConfirmed() }}
            recommendation={reviewing && plan && configuration && install ? <>
              <EnvironmentSetup plan={plan} configuration={configuration} onModelsChange={selectModels} />
              <EnvironmentInstallList plan={install} driver={needsCable && !cable ? <Field className="flex-row items-center">
                <Checkbox id="onboarding-vb-cable" checked={installCable} onCheckedChange={setInstallCable} />
                <FieldLabel htmlFor="onboarding-vb-cable">{cableName}</FieldLabel>
              </Field> : undefined} />
            </> : undefined} />}
        </OnboardingLayout>
      )}
    </TooltipProvider>
  </div>
}
