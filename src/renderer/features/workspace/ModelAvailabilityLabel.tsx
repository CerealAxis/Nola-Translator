import type { ReactNode } from 'react'
import { HelpTooltip } from '@/components/primitives/HelpTooltip'

export interface ModelAvailabilityLabelProps {
  label: ReactNode
  hint: ReactNode
}

/** Explain why a model can be missing without adding unavailable models to the picker. */
export function ModelAvailabilityLabel({ label, hint }: ModelAvailabilityLabelProps) {
  return <span className="inline-flex items-center gap-1">
    {label}<HelpTooltip label={typeof label === 'string' ? label : undefined}>{hint}</HelpTooltip>
  </span>
}
