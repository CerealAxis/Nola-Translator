import { ArrowLeft } from 'lucide-react'
import { Fragment, useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'

export const textProcessingPath = '#/settings/text-processing'

export interface BreadcrumbEntry {
  label: string
  href?: string
}

export function ProcessingRowLink({ href, children }: { href: string; children: ReactNode }) {
  return <a className="cursor-pointer font-medium text-foreground no-underline outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
    href={href}>{children}</a>
}

export function ProcessingIconButton({
  label, children, nativeButton, ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button variant="bare" size="icon-sm" nativeButton={nativeButton}
      role={nativeButton === false ? 'link' : undefined}
      type={nativeButton === false ? undefined : 'button'} aria-label={label} tooltip={label} {...props}>
      {children}
    </Button>
  )
}

export function ProcessingBackButton({ back }: { back: string | (() => void) }) {
  const { t } = useI18n()
  return typeof back === 'string'
    ? <ProcessingIconButton label={t('suite.back')} nativeButton={false} render={<a href={back} />}><ArrowLeft /></ProcessingIconButton>
    : <ProcessingIconButton label={t('suite.back')} onClick={back}><ArrowLeft /></ProcessingIconButton>
}

export function ProcessingPageHeading({ title, actions, breadcrumbs }: {
  title: string
  actions?: ReactNode
  breadcrumbs?: readonly BreadcrumbEntry[]
}) {
  const { t } = useI18n()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [title])
  return (
    <>
      <h3 id="settings-heading" ref={heading} tabIndex={-1} className="sr-only">{title}</h3>
      {(breadcrumbs?.length || actions) ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          {breadcrumbs?.length ? (
            <Breadcrumb aria-label={t('suite.textProcessing')}>
              <BreadcrumbList>
                {breadcrumbs.map((crumb, index) => (
                  <Fragment key={`${crumb.label}-${index}`}>
                    {index > 0 && <BreadcrumbSeparator />}
                    <BreadcrumbItem>
                      {crumb.href ? (
                        <a className="transition-colors hover:text-foreground" href={crumb.href}>{crumb.label}</a>
                      ) : (
                        <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                      )}
                    </BreadcrumbItem>
                  </Fragment>
                ))}
              </BreadcrumbList>
            </Breadcrumb>
          ) : null}
          {actions ? <div className="ms-auto flex flex-wrap items-center justify-end gap-2">{actions}</div> : null}
        </div>
      ) : null}
    </>
  )
}

export function ProcessingNotFound({ back }: { back: string }) {
  const { t } = useI18n()
  return (
    <div className="settings-panel flex flex-col items-start gap-3">
      <h3 id="settings-heading" className="sr-only">{t('suite.notFound')}</h3>
      <p className="type-muted">{t('suite.notFound')}</p>
      <Button variant="secondary" size="sm" nativeButton={false} render={<a href={back} />}>{t('suite.back')}</Button>
    </div>
  )
}
