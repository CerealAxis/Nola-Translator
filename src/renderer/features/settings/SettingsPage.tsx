import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { quickGatewayBinding, sceneModelBinding } from '../../../shared/model-policy'
import { PageHeader } from '@/components/primitives/PageHeader'
import { PageLoading } from '@/components/primitives/PageLoading'
import { Skeleton } from '@/components/ui/skeleton'
import { useI18n } from '@/i18n'
import { DEFAULT_SETTINGS_TAB, useRoute } from '@/routes'
import { isEngineConnected, stores, useStore } from '@/store'
import { GeneralTab } from './tabs/GeneralTab'
import { InterfaceTab } from './tabs/InterfaceTab'
import { TranslationTab } from './tabs/TranslationTab'
import { AudioTab } from './tabs/AudioTab'
import { AppearanceTab, ResetCaptionAppearanceButton } from './tabs/AppearanceTab'
import { StorageTab } from './tabs/StorageTab'
import { EngineDiagnostics } from './tabs/AdvancedTab'
import { MoreTab } from './tabs/MoreTab'
import { ComputeTab } from './tabs/ComputeTab'
import { PerformanceTab } from './tabs/PerformanceTab'
import { BrowserTab } from './tabs/BrowserTab'
import { DeveloperTab } from './tabs/DeveloperTab'
import { ShortcutsTab } from './tabs/ShortcutsTab'
import { PromptEditor } from './text-processing/PromptEditor'
import { TextProcessingTab } from './text-processing/TextProcessingTab'
import { SETTINGS_NAVIGATION } from './settingsNavigation'

const textProcessingScroll = new Map<string, number>()

export function SettingsPage() {
  const { t } = useI18n()
  const route = useRoute()
  const { tab, path } = route
  const settings = useStore(stores.settings, (state) => state.settings)
  const loadError = useStore(stores.settings, (state) => state.loadError)
  const error = useStore(stores.settings, (state) => state.error)
  const active = tab ?? DEFAULT_SETTINGS_TAB
  const processingSubpage = settings && (route.textProcessingFeature || route.textProcessingLibrary || route.textProcessingSection === 'hotwords')
  const showSkeleton = active !== 'engine' && !settings && !loadError && isEngineConnected()
  const page = useRef<HTMLElement>(null)
  const [headingActionTarget, setHeadingActionTarget] = useState<HTMLDivElement | null>(null)
  let headingAction: ReactNode
  if (settings && active === 'appearance') headingAction = <ResetCaptionAppearanceButton />
  if (settings && (active === 'shortcuts' || active === 'prompts')) headingAction = <div ref={setHeadingActionTarget} />

  useLayoutEffect(() => {
    const scroller = page.current?.closest('.nola-main')
    if (!scroller) return
    scroller.scrollTop = active === 'text-processing' ? textProcessingScroll.get(path) ?? 0 : 0
    if (active !== 'text-processing' || processingSubpage) return
    const remember = () => textProcessingScroll.set(path, scroller.scrollTop)
    scroller.addEventListener('scroll', remember, { passive: true })
    return () => scroller.removeEventListener('scroll', remember)
  }, [path, active, processingSubpage, showSkeleton])

  useEffect(() => { if (loadError) console.error('[settings.load]', loadError) }, [loadError])
  useEffect(() => { if (error) console.error('[settings]', error) }, [error])

  const panels = settings ? {
    general: <GeneralTab settings={settings} />,
    interface: <InterfaceTab settings={settings} />,
    translation: <TranslationTab settings={settings} />,
    shortcuts: <ShortcutsTab settings={settings} headingActionTarget={headingActionTarget} />,
    audio: <AudioTab settings={settings} />,
    engine: <div className="settings-panel">
      <ComputeTab settings={settings} />
      <PerformanceTab settings={settings} />
      <EngineDiagnostics />
    </div>,
    appearance: <AppearanceTab settings={settings} />,
    storage: <StorageTab settings={settings} />,
    'text-processing': <TextProcessingTab route={route} />,
    prompts: <PromptEditor headingActionTarget={headingActionTarget}
      mtBinding={quickGatewayBinding(settings, 'mt') || sceneModelBinding(settings, 'mt')} />,
    help: <MoreTab />,
    browser: <BrowserTab />,
    developer: import.meta.env.DEV ? <DeveloperTab /> : null,
  } : null

  if (showSkeleton) return <PageLoading>
    <div className="grid gap-[var(--field-gap)]">
      {['w-1/4', 'w-1/3', 'w-2/5'].map(width => <div key={width} className="flex min-h-[var(--field-control-height)] items-center justify-between gap-[var(--field-gap)]">
        <Skeleton className={`h-4 ${width} max-w-full motion-reduce:animate-none`} />
        <Skeleton className="h-4 w-1/5 max-w-[calc(var(--space-8)*4)] motion-reduce:animate-none" />
      </div>)}
    </div>
  </PageLoading>

  return (
    <section className="settings-page" ref={page} aria-labelledby="settings-heading">
      {!processingSubpage && (
        <PageHeader
          titleId="settings-heading"
          title={t(SETTINGS_NAVIGATION[active].label)}
          subtitle={active === 'browser' ? t('browser.pageDescription') : undefined}
          actions={headingAction}
        />
      )}
      <div className="settings-panels">
        {panels ? panels[active] : active === 'engine' ? <EngineDiagnostics /> : null}
      </div>
    </section>
  )
}
