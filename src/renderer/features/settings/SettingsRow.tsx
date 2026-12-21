import { useId } from 'react'
import type { ReactNode } from 'react'
import { HelpTooltip } from '@/components/primitives/HelpTooltip'
import { useI18n } from '@/i18n'
import { Label } from '@/components/ui/label'

/**
 * Row layout for the settings tabs — not the `SettingRow` in `@/components/primitives`.
 *
 * Near-identical names, not interchangeable: this one is `.settings-row` (wider label column,
 * `var(--separator)` rule between rows, `settings.css`); the primitive is `.nola-setting-row`.
 */
export interface SettingsRowProps {
  label: ReactNode
  desc?: ReactNode
  children?: ReactNode
  className?: string
  descriptionTooltip?: boolean
}

const LABEL_CLASS = 'type-body font-medium text-foreground'

export function SettingsRow({ label, desc, children, className = '', descriptionTooltip = false }: SettingsRowProps) {
  const labelId = useId()
  const infoId = useId()
  const { t } = useI18n()
  return (
    <div className={['settings-row', className].filter(Boolean).join(' ')}>
      <div className="settings-row__label">
        <div className="settings-row__title">
          <Label id={labelId} className={LABEL_CLASS}>{label}</Label>
          {desc && descriptionTooltip ? <>
            <HelpTooltip labelledBy={`${labelId} ${infoId}`}>{desc}</HelpTooltip>
            <span id={infoId} className="sr-only">{t('common.info')}</span>
          </> : null}
        </div>
        {desc && !descriptionTooltip ? <p className="type-muted wrap-break-word">{desc}</p> : null}
      </div>
      {children != null && <div className="settings-row__control">{children}</div>}
    </div>
  )
}
