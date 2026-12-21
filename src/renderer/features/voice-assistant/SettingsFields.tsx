import { useId, type ReactNode } from 'react'
import { SettingSelect, type PickerOption } from '../settings/SettingsControls'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { ChoiceLabel } from '@/components/primitives/ChoiceField'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldGroup } from '@/components/ui/field'
import { dismissNotice, notifyInfo } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { stores } from '@/store'
import { type UiLanguage } from '../../../shared/languages'
import type { AssistantSettings } from '../../../shared/voice-assistant'
import { assistantLabels } from './SettingsCopy'

export type Change = (patch: Partial<AssistantSettings>, onSaved?: () => void) => void

export function SettingsCard({ legend, legendHint, headingAction, children }: {
  legend: string; legendHint?: string; headingAction?: ReactNode; children: ReactNode
}) {
  return <Card className="nola-section-card nola-settings-card">
    <CardContent className="nola-settings-content">
      <FieldGroup className="nola-settings-fields" role="region" aria-label={legend}>
        <div className="nola-settings-heading flex items-center gap-[var(--label-gap)]">
          <h4>{legend}</h4>
          {legendHint && <span className="type-muted tabular-nums text-muted">{legendHint}</span>}
          {headingAction && <div className="ms-auto">{headingAction}</div>}
        </div>
        {children}
      </FieldGroup>
    </CardContent>
  </Card>
}

export function SettingsField({ label, desc, children }: { label: string; desc?: string; children: ReactNode }) {
  return <Field className="nola-settings-field">
    <ChoiceLabel label={label} hint={desc} />
    {children}
  </Field>
}

export function useUndoDelete() {
  const { t, language } = useI18n()
  return (name: string, restore: (latest: AssistantSettings) => void) => () => {
    const notice = notifyInfo(assistantLabels(language).deleted, {
      description: name,
      action: {
        label: t('suite.undo'),
        onPress: () => {
          dismissNotice(notice)
          const latest = stores.settings.getState().settings?.voiceAssistant
          if (latest) restore(latest)
        },
      },
    })
  }
}

export function selectRow<Value extends string>(
  label: string, value: Value, options: readonly PickerOption[], onChange: (value: Value) => void, desc?: string,
) {
  return (
    <SettingsField label={label} desc={desc}>
      <SettingSelect ariaLabel={label} value={value} options={options}
        onChange={next => { if (options.some(item => item.value === next)) onChange(next as Value) }}
      />
    </SettingsField>
  )
}

function SwitchField({ label, value, onChange, desc }: {
  label: string; value: boolean; onChange: (enabled: boolean) => void; desc?: string
}) {
  const id = useId()
  return (
    <Field className="nola-settings-field">
      <ChoiceLabel id={id} label={label} hint={desc} />
      <Switch id={id} aria-label={label} checked={value} onCheckedChange={onChange}><SwitchThumb /></Switch>
    </Field>
  )
}

export function switchRow(label: string, value: boolean, onChange: (enabled: boolean) => void, desc?: string) {
  return <SwitchField label={label} value={value} onChange={onChange} desc={desc} />
}

export function outputOptions(language: UiLanguage) {
  const l = assistantLabels(language)
  return [{ value: 'insert', label: l.write }, { value: 'preview', label: l.preview }, { value: 'copy', label: l.copy }]
}
