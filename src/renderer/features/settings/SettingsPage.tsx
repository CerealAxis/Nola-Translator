import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { Fieldset } from '@base-ui/react/fieldset'

import type { AppSettings } from '@/bridge'
import { quickGatewayBinding, sceneModelBinding } from '../../../shared/model-policy'
import { PageHeader } from '@/components/primitives/PageHeader'
import { PageLoading } from '@/components/primitives/PageLoading'
import { Switch, SwitchThumb } from '@/components/ui'
import { Skeleton } from '@/components/ui/skeleton'
import { FieldGroup } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TabsRoot, TabsList, TabsTrigger } from '@/components/ui/tabs'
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

export interface SettingsPanelProps { settings: AppSettings }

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

export interface SettingGroupProps {
  legend: string
  legendHint?: ReactNode
  headingAction?: ReactNode
  actions?: ReactNode
  children: ReactNode
  id?: string
}

export function SettingGroup({ legend, legendHint, headingAction, actions, children, id }: SettingGroupProps) {
  const headingId = useId()
  return (
    <section id={id} className="settings-group">
      <div className="settings-group__heading">
        <p id={headingId}>{legend}</p>
        {legendHint ? <span className="settings-group__hint">{legendHint}</span> : null}
        {headingAction ? <div className="ms-auto">{headingAction}</div> : null}
      </div>
      <Fieldset.Root className="settings-group__fields" aria-labelledby={headingId}>
        <FieldGroup className="gap-0">{children}</FieldGroup>
        {actions ? <div className="settings-group__actions">{actions}</div> : null}
      </Fieldset.Root>
    </section>
  )
}

export interface PickerOption { value: string; label: string; isDisabled?: boolean; detail?: string; group?: string; fontFamily?: string }
export interface SettingSelectProps {
  value: string; options: readonly PickerOption[]; onChange: (value: string) => void; ariaLabel: string
  className?: string; isDisabled?: boolean; id?: string; triggerRef?: Ref<HTMLButtonElement>
  onOpenChange?: (open: boolean) => void; onOpenChangeComplete?: (open: boolean) => void
}

function pickerLabel({ label, fontFamily }: PickerOption) {
  return fontFamily ? <span style={{ fontFamily }}>{label}</span> : label
}

export function SettingSelect({ value, options, onChange, ariaLabel, className, isDisabled, id, triggerRef, onOpenChange, onOpenChangeComplete }: SettingSelectProps) {
  const groups = new Map<string | undefined, PickerOption[]>()
  for (const option of options) {
    const group = groups.get(option.group)
    if (group) group.push(option)
    else groups.set(option.group, [option])
  }
  /* The wrapper is the field-sized box; the shared shadcn select owns its trigger and popup. */
  return (
    <div className={['select', 'settings-control-field', className].filter(Boolean).join(' ')}>
      <Select value={value} disabled={isDisabled} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}
        onValueChange={(next) => { if (typeof next === 'string') onChange(next) }}>
        <SelectTrigger id={id} ref={triggerRef} className="settings-select-trigger" aria-label={ariaLabel}>
          <SelectValue>{(current) => {
            const option = options.find(item => item.value === current)
            return option ? pickerLabel(option) : String(current ?? '')
          }}</SelectValue>
        </SelectTrigger>
        <SelectContent className="settings-select-content" align="start" alignItemWithTrigger={false}>
          {[...groups].map(([group, items]) => <SelectGroup key={group ?? ''}>
            {group ? <SelectLabel>{group}</SelectLabel> : null}
            {items.map(option => <SelectItem key={option.value} value={option.value} disabled={option.isDisabled} detail={option.detail} className="settings-select-item">{pickerLabel(option)}</SelectItem>)}
          </SelectGroup>)}
        </SelectContent>
      </Select>
    </div>
  )
}

export function SettingTabs({ label, value, options, onChange }: {
  label: string
  value: string
  options: readonly PickerOption[]
  onChange: (value: string) => void
}) {
  return (
    <TabsRoot value={value} onValueChange={next => { if (typeof next === 'string') onChange(next) }}>
      <TabsList className="nola-segmented" aria-label={label}>
        {options.map(option => (
          <TabsTrigger key={option.value} value={option.value} disabled={option.isDisabled}>
            {option.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </TabsRoot>
  )
}

export interface SettingSwitchProps { isSelected: boolean; onChange: (next: boolean) => void; ariaLabel: string; isDisabled?: boolean }
export function SettingSwitch({ isSelected, onChange, ariaLabel, isDisabled }: SettingSwitchProps) {
  /*
   * The root is the switch itself, so the track is a child of it: `switch__control` draws the
   * rail and `switch__thumb` slides inside it, both keyed off the root's `aria-checked`.
   */
  return (
    <Switch checked={isSelected} onCheckedChange={onChange} disabled={isDisabled} aria-label={ariaLabel}>
      <span className="switch__control"><SwitchThumb /></span>
    </Switch>
  )
}
