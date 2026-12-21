import { useId } from 'react'
import type { ReactNode, Ref } from 'react'
import { Fieldset } from '@base-ui/react/fieldset'

import type { AppSettings } from '@/bridge'
import { Switch, SwitchThumb } from '@/components/ui'
import { FieldGroup } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TabsRoot, TabsList, TabsTrigger } from '@/components/ui/tabs'

export interface SettingsPanelProps { settings: AppSettings }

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
