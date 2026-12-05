/** Desktop shell geometry is owned here; route content owns its only padding. */
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { ReactNode } from 'react'
import { LayoutGroup } from 'motion/react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { ResizableHandle } from '@/components/ui/resizable'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader,
  SidebarInset, SidebarMenu, SidebarMenuItem, SidebarProvider, SidebarTrigger,
} from '@/components/ui/sidebar'
import { useIsMobile } from '@/hooks/use-mobile'
import { useI18n } from '@/i18n'
import { useRoute } from '@/routes'
import nolaLogoSvg from '../../../../assets/brand/nola-logo.svg?raw'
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
                  {navigation.filter(item => item.section === section).map(item => (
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
