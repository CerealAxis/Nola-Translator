import { createContext, useContext } from 'react'
import { usePendingModelOptions } from '@/available-models'
import { useI18n } from '@/i18n'
import { SettingSelect, type PickerOption } from '../settings/SettingsControls'
import type { PlaygroundModel } from '../workbench/installed-models'
import { ModelAvailabilityLabel } from '../workspace/ModelAvailabilityLabel'
import { assistantLabels } from './SettingsCopy'

export const VoiceModelsProvider = createContext<readonly PlaygroundModel[]>([])

const labels = {
  asr: 'session.recognitionModel',
  mt: 'session.translationModel',
  llm: 'workbench.llm',
  tts: 'session.speechModel',
} as const

function useModelOptions() {
  const { language, t } = useI18n()
  const models = useContext(VoiceModelsProvider)
  const pending = usePendingModelOptions()
  const l = assistantLabels(language)

  return (kind: PlaygroundModel['kind'], saved: string) => {
    const options: PickerOption[] = [
      { value: '', label: t('session.followDefault') },
      ...models.filter(model => model.kind === kind).map(model => ({ value: model.id, label: model.name })),
    ]
    if (kind === 'asr' || kind === 'mt') options.push(...pending[kind])
    if (saved && !options.some(option => option.value === saved)) {
      options.push({ value: saved, label: l.unavailable, isDisabled: true })
    }
    return options
  }
}

export function VoiceModelField({ kind, value, onChange }: {
  kind: PlaygroundModel['kind']
  value: string
  onChange: (id: string) => void
}) {
  const { t } = useI18n()
  const options = useModelOptions()
  const label = t(labels[kind])
  return (
    <div className="nola-settings-field">
      <ModelAvailabilityLabel label={label} hint={t(`gateway.${kind}Hint`)} />
      <SettingSelect ariaLabel={label} value={value} options={options(kind, value)} onChange={onChange} />
    </div>
  )
}

export function VoiceTranslationField({ llm, value, onChange }: {
  llm: boolean
  value: string
  onChange: (llm: boolean, id: string) => void
}) {
  const { t, language } = useI18n()
  const options = useModelOptions()
  const label = t(labels.mt)
  const selected = llm ? 'llm' : 'mt'
  const choices = (['mt', 'llm'] as const).flatMap(kind => {
    const group = t(`workbench.${kind}`)
    return options(kind, kind === selected ? value : '').map(item => ({
      ...item,
      group,
      value: `${kind}:${item.value}`,
      label: item.value || kind === 'mt' ? item.label : `${item.label} · ${group}`,
    }))
  })
  return (
    <div className="nola-settings-field">
      <ModelAvailabilityLabel label={label} hint={assistantLabels(language).dedicated} />
      <SettingSelect ariaLabel={label} value={`${selected}:${value}`} options={choices}
        onChange={next => onChange(next.startsWith('llm:'), next.slice(next.indexOf(':') + 1))} />
    </div>
  )
}
