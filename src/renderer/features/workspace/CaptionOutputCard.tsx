import type { ReactNode } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { FieldGroup } from '@/components/ui/field'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { ChoiceLabel } from '@/components/primitives/ChoiceField'

export function CaptionOutputCard({ title, hint, enabled, disabled, onChange, children }: {
  title: string
  hint?: string
  enabled: boolean
  disabled?: boolean
  onChange: (enabled: boolean) => void
  children: ReactNode
}) {
  return <Card className="nola-section-card nola-settings-card" role="region" aria-label={title}>
    <CardContent className="nola-settings-content">
      <FieldGroup className="nola-settings-fields">
        <div className="nola-settings-heading flex items-center justify-between gap-(--label-gap)">
          <h4><ChoiceLabel label={title} hint={hint} /></h4>
          <Switch aria-label={title} checked={enabled} disabled={disabled} onCheckedChange={onChange}><SwitchThumb /></Switch>
        </div>
        {children}
      </FieldGroup>
    </CardContent>
  </Card>
}
