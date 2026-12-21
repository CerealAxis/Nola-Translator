import type { ReactNode } from 'react'
import { CircleHelp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TooltipHint } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'

export function HelpTooltip({ label, labelledBy, children }: {
  label?: string
  labelledBy?: string
  children: ReactNode
}) {
  const { t } = useI18n()
  const info = t('common.info')

  return <TooltipHint content={children}>
    <Button type="button" variant="bare" size="icon-xs" className="settings-row__help"
      aria-label={label ? `${label}, ${info}` : info} aria-labelledby={labelledBy}>
      <CircleHelp className="size-3.5" aria-hidden="true" />
    </Button>
  </TooltipHint>
}
