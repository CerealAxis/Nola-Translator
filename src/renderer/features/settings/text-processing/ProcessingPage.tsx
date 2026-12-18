import { Select as SelectPrimitive } from '@base-ui/react/select'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectGroup, SelectItem } from '@/components/ui/select'
import type { GlossaryScope } from '../../../../shared/glossary'
import { ArrowLeft } from 'lucide-react'
import { createContext, Fragment, useContext, useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { selectionSummary, useI18n } from '@/i18n'

export const textProcessingPath = '#/settings/text-processing'

export const ProcessingNavigation = createContext((path: string) => { location.hash = path })
export const useProcessingNavigate = () => useContext(ProcessingNavigation)

export interface BreadcrumbEntry {
  label: string
  href?: string
}

type ScopeTarget = Extract<GlossaryScope, { mode: 'selected' }>['targets'][number]
export const scopeLabels = {
  realtime: 'nav.workspace', meeting: 'meeting.navTitle', game: 'suite.gameTitle',
  video: 'suite.videoTitle', document: 'documents.title', comic: 'suite.comicTitle', screen: 'screen.navTitle', tool: 'workbench.title',
} as const
type ScopeOption = keyof typeof scopeLabels
export const scopeOptions = Object.keys(scopeLabels) as ScopeOption[]

function newTarget(kind: ScopeOption): ScopeTarget {
  if (kind === 'realtime' || kind === 'meeting' || kind === 'video' || kind === 'document' || kind === 'tool') return { kind }
  return { kind, ids: '*' }
}

export function ProcessingScopeSelect({ id, name, kind, scope, disabled, onChange }: {
  id?: string
  name: string
  kind: 'glossary' | 'preserve' | 'mask'
  scope: GlossaryScope
  disabled: boolean
  onChange: (scope: GlossaryScope) => void
}) {
  const { t } = useI18n()
  const targets = scope.mode === 'selected' ? scope.targets : []
  const options: ScopeOption[] = kind === 'mask' ? ['realtime', 'meeting', 'game', 'video'] : scopeOptions
  const selected = options.filter(value => scope.mode === 'global' || targets.some(target => target.kind === value))
  const labels = selected.length === options.length ? [t('homeRecent.all')]
    : selected.length ? selected.map(value => t(scopeLabels[value])) : [t('screen.select')]
  function change(values: ScopeOption[]) {
    if (!values.length) return
    const next = values.flatMap<ScopeTarget>(value => {
      const existing = targets.filter(target => target.kind === value)
      return existing.length ? existing : [newTarget(value)]
    })
    const all = values.length === options.length && next.every(target => !('ids' in target) || target.ids === '*')
    onChange(all ? { mode: 'global' } : { mode: 'selected', targets: next })
  }
  return (
    <Select multiple value={selected} onValueChange={change} disabled={disabled}>
      <SelectPrimitive.Trigger id={id} type="button"
        aria-label={[t('suite.scope'), name, ...labels].join(' ')}
        className="relative z-10 inline-flex w-fit min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-xl border-0 bg-transparent p-0 text-start focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default">
        <Badge className="min-w-0 max-w-full" variant="secondary"><span className="truncate">{selectionSummary(t, labels)}</span></Badge>
      </SelectPrimitive.Trigger>
      <SelectContent className="w-max!">
        <SelectGroup>
          {options.map(value => <SelectItem key={value} value={value}>{t(scopeLabels[value])}</SelectItem>)}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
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
