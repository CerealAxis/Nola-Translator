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
import { useI18n } from '@/i18n'
import { notifyError } from '@/components/primitives/notify'
import { hotwordsFit, type SceneRules, type HotwordLibrary } from '../../../../shared/text-processing'
import { readPreviewSetting } from './text-processing-preview'
import { SettingSwitch } from '../SettingsControls'

export const textProcessingPath = '#/settings/text-processing'

export const ProcessingNavigation = createContext((path: string) => { location.hash = path })
export const useProcessingNavigate = () => useContext(ProcessingNavigation)

export interface BreadcrumbEntry {
  label: string
  href?: string
}

export const RuleSelection = createContext<{
  support: { preprocess: boolean; recognition: boolean; optimization: boolean; mask: boolean }
  rules: SceneRules
  update: (rules: SceneRules) => void
  disabled: boolean
} | null>(null)

export function RuleSwitch({ group, label, ids }: {
  group: Exclude<keyof SceneRules, 'enabled' | 'wordOverrides'>
  label: string
  ids: string[]
}) {
  const selection = useContext(RuleSelection)
  const { t } = useI18n()
  if (!selection) return null
  const { support, rules, disabled, update } = selection
  const supported = group === 'regex' || group === 'features' && ids[0] === 'python-pre' ? support.preprocess
    : group === 'hotwords' ? support.recognition : group === 'mask' ? support.mask : support.optimization
  const current: string[] = rules[group]
  const checked = ids.some(id => current.includes(id))
  return <SettingSwitch ariaLabel={label} isSelected={supported && checked}
    isDisabled={disabled || !supported || !ids.length}
    onChange={on => {
      const next = on ? [...new Set([...current, ...ids])] : current.filter(id => !ids.includes(id))
      if (group === 'hotwords' && on && !hotwordsFit(readPreviewSetting<HotwordLibrary[]>('hotwordLibraries', []), next)) {
        return notifyError(t('suite.hotwordLimit'))
      }
      update({ ...rules, [group]: next, enabled: on || rules.enabled })
    }} />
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
