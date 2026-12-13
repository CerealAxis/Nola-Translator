/** Desktop shell geometry is owned here; route content owns its only padding. */
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useEffect, useState, type ReactNode } from 'react'
import { Ellipsis, Pin } from 'lucide-react'
import { LayoutGroup } from 'motion/react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { ResizableHandle } from '@/components/ui/resizable'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader,
  SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger,
} from '@/components/ui/sidebar'
import { useIsMobile } from '@/hooks/use-mobile'
import { useI18n } from '@/i18n'
import { useRoute } from '@/routes'
import nolaLogoSvg from '../../../../assets/brand/nola-logo.svg?raw'
import { GlassBackdrop } from './GlassBackdrop'
import { SidebarAccount } from './SidebarAccount'
import { FeatureActivityNotice } from './FeatureActivityNotice'
import { TitleBar } from './TitleBar'
import { NavigationItem } from './NavigationItem'
import type { NavigationItemProps } from './NavigationItem'

const nolaLogoMarkup = { __html: nolaLogoSvg }

export interface AppShellNavigationItem extends NavigationItemProps {
  id: string
  path: string
  section: 'overview' | 'features' | 'settings'
}
export interface AppShellProps {
  children: ReactNode
  navigation?: AppShellNavigationItem[]
  title?: string
  sidebarContent?: ReactNode
  heading?: ReactNode
  actions?: ReactNode
  className?: string
}

const pinnedFeaturesKey = 'nola.sidebar.pinned-features'
const pinnableFeatures = new Set(['records', 'browser', 'workbench'])

function readPinnedFeatures(): string[] | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(pinnedFeaturesKey) ?? 'null')
    return Array.isArray(saved) ? [...new Set(saved.filter((id): id is string => typeof id === 'string' && pinnableFeatures.has(id)))] : null
  } catch {
    return null
  }
}

function FeatureNavigation({ items }: { items: AppShellNavigationItem[] }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(readPinnedFeatures)
  const fixed = items.filter(item => !pinnableFeatures.has(item.id))
  const optional = items.filter(item => pinnableFeatures.has(item.id))
  const pinnedIds = saved ?? []
  const pinned = pinnedIds.flatMap(id => optional.find(item => item.id === id) ?? [])
  const hidden = optional.filter(item => !pinnedIds.includes(item.id))
  const more = t('shellUi.moreFeatures')

  useEffect(() => {
    if (saved === null) return
    try { localStorage.setItem(pinnedFeaturesKey, JSON.stringify(saved)) } catch { /* Keep the current layout in memory. */ }
  }, [saved])

  return <>
    {[...fixed, ...pinned].map(item => <SidebarMenuItem key={item.id}><NavigationItem {...item} animateSelection /></SidebarMenuItem>)}
    {optional.length > 0 && <SidebarMenuItem>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<SidebarMenuButton render={<Button variant="nav" size="icon" />}
          tooltip={more} isActive={hidden.some(item => item.active)} className="nola-nav-button" aria-label={more} />}>
          <Ellipsis aria-hidden="true" data-icon="inline-start" />
          <span className="nola-nav-label" aria-hidden="true">{more}</span>
        </PopoverTrigger>
        <PopoverContent side="inline-end" align="start" sideOffset={8} aria-label={more}
          className="nola-glass-surface max-h-[var(--available-height)] w-56 max-w-[var(--available-width)] gap-0.5 overflow-y-auto p-1.5">
          <GlassBackdrop refract={false} />
          {optional.map(item => {
            const isPinned = pinnedIds.includes(item.id)
            const pinLabel = t(isPinned ? 'shellUi.moveFeatureToMore' : 'shellUi.pinFeature')
            return <div key={item.id} className="group/feature flex min-w-0 items-center gap-0.5">
              <Button variant="bare" size="sm" className="min-w-0 flex-1 justify-start"
                aria-current={item.active ? 'page' : undefined} onClick={() => { setOpen(false); item.onPress?.() }}>
                <item.icon aria-hidden="true" />
                <span className="truncate" title={item.label}>{item.label}</span>
              </Button>
              <Button variant="bare" size="icon-sm" tooltip={pinLabel} aria-label={`${pinLabel} · ${item.label}`}
                className={isPinned ? 'shrink-0' : 'shrink-0 opacity-0 group-hover/feature:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'}
                onClick={() => setSaved(isPinned ? pinnedIds.filter(id => id !== item.id) : [...pinnedIds, item.id])}>
                <Pin aria-hidden="true" className={isPinned ? 'fill-current' : undefined} />
              </Button>
            </div>
          })}
        </PopoverContent>
      </Popover>
    </SidebarMenuItem>}
  </>
}

export function AppShell({ children, navigation, title, sidebarContent, heading, actions, className = '' }: AppShellProps) {
  const { t } = useI18n()
  const { navigate } = useRoute()
  const compact = useIsMobile(1025)
  const name = 'Nola Translator'
  const settings = navigation?.some(item => item.id === 'settings-back')
  const pageTitle = title ?? (settings ? t('nav.settings') : navigation?.find(item => item.active)?.label) ?? name
  const home = navigation?.find(item => item.id === 'home')

  return (
    <div className={`nola-app-shell ${className}`}>
      <FeatureActivityNotice />
      <SidebarProvider className="nola-shell-layout" defaultOpen={!compact} storageKey="nola-sidebar-width">
        <Sidebar variant="inset" className="nola-sidebar">
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <Button type="button" variant="bare" aria-label={name}
                  className="nola-sidebar-brand" onClick={settings || sidebarContent ? () => navigate('#/') : home?.onPress}>
                  <span className="nola-sidebar-brand__logo" aria-hidden="true" dangerouslySetInnerHTML={nolaLogoMarkup} />
                  <span className="nola-sidebar-copy" aria-hidden="true">{name}</span>
                </Button>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent key={settings ? 'settings' : 'main'} className="nola-sidebar-nav"
            data-settings-navigation={settings || undefined} aria-label={t(settings ? 'modelsSettingsUi.settingsTabs' : 'shellUi.mainNavigation')}>
            {sidebarContent ?? <LayoutGroup>{navigation && (settings ? ['settings'] as const : ['overview', 'features', 'settings'] as const).map(section => (
              <SidebarGroup key={section}>
                {section === 'features' && <SidebarGroupLabel>{t('shellUi.toolsGroup')}</SidebarGroupLabel>}
                <SidebarMenu>
                  {section === 'features' ? <FeatureNavigation items={navigation.filter(item => item.section === section)} /> : navigation.filter(item => item.section === section).map(item => (
                    <SidebarMenuItem key={item.id}><NavigationItem {...item} animateSelection /></SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            ))}</LayoutGroup>}
          </SidebarContent>
          <SidebarFooter className="nola-sidebar-footer">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarAccount />
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>
        <ResizableHandle className="nola-sidebar-resizer nola-no-drag" aria-label={t('shellUi.resizeSidebar')} />
        <SidebarInset className="nola-shell-content">
          <TitleBar brand={false} actions={actions} leading={
            <div className="nola-shell-heading">
              <SidebarTrigger className="nola-no-drag nola-titlebar-icon nola-sidebar-trigger"
                expandLabel={t('shellUi.expandSidebar')} collapseLabel={t('shellUi.collapseSidebar')} />
              <Separator orientation="vertical" />
              <Tooltip>
                <TooltipTrigger render={<div className="nola-shell-heading__title [-webkit-app-region:no-drag]" />}>
                  {heading ?? pageTitle}
                </TooltipTrigger>
                <TooltipContent>{pageTitle}</TooltipContent>
              </Tooltip>
            </div>
          } />
          <div className="nola-app-body">
            <main className="nola-main">{children}</main>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </div>
  )
}
