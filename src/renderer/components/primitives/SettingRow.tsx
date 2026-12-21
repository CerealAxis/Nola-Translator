import { useId, type ReactNode } from 'react'
import { HelpTooltip } from './HelpTooltip'

export interface SettingRowProps {
  label: ReactNode
  desc?: ReactNode
  children: ReactNode
  className?: string
  descriptionTooltip?: boolean
}
const LABEL_CLASS = 'type-body font-medium text-foreground'
export function SettingRow({ label, desc, children, className = '', descriptionTooltip = false }: SettingRowProps) {
  const labelId = useId()
  return (
    <div role="group" aria-labelledby={labelId} className={['nola-setting-row', className].filter(Boolean).join(' ')}>
      <div className="min-w-0">
        <div className="settings-row__title">
          <span id={labelId} className={LABEL_CLASS}>{label}</span>
          {desc && descriptionTooltip ? <HelpTooltip labelledBy={labelId}>{desc}</HelpTooltip> : null}
        </div>
        {desc && !descriptionTooltip ? <p className="mt-1 type-muted text-muted">{desc}</p> : null}
      </div>
      <div className="nola-setting-control">{children}</div>
    </div>
  )
}
