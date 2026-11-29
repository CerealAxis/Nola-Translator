/**
 * Page header: title, optional subtitle, optional action slot. The subtitle has no
 * default and renders no `<p>` unless passed — a line that restates the title is the
 * easiest copy mistake to make here.
 */

import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'

export interface PageHeaderProps {
  /** Page title. */
  title: ReactNode
  titleId?: string
  warning?: string
  /** Subtitle, not rendered unless passed. Only worth text the user cannot infer. */
  subtitle?: ReactNode
  /** Action slot. At most one `variant="primary"` per screen. */
  actions?: ReactNode
}

export function PageHeader({ title, titleId, warning, subtitle, actions }: PageHeaderProps) {
  const hasSubtitle = subtitle !== undefined && subtitle !== null && subtitle !== ''
  const heading = <h1 id={titleId} className="type-h3 min-w-0 wrap-anywhere text-foreground">{title}</h1>

  return (
    <header
      data-slot="page-header"
      className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-[var(--page-heading-gap)] gap-y-[var(--label-gap)]"
    >
      <div data-slot="page-header-copy" className="flex min-w-0 flex-col gap-[var(--description-gap)]">
        {warning ? <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {heading}
          <Badge variant="warning" className="h-auto max-w-full whitespace-normal">{warning}</Badge>
        </div> : heading}
        {hasSubtitle ? <p className="type-body min-w-0 wrap-anywhere text-muted">{subtitle}</p> : null}
      </div>
      {actions ? (
        <div
          data-slot="page-header-actions"
          className="ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-[var(--label-gap)] empty:hidden"
        >
          {actions}
        </div>
      ) : null}
    </header>
  )
}
