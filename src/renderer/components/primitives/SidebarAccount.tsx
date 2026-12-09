import { useEffect, useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { CreditCard, EllipsisVertical, Globe, LogIn, LogOut, MessagesSquare, Settings, UserRound, X } from 'lucide-react'
import nolaAvatarUrl from '@/assets/nola-avatar.png'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { useAccountFeedback } from '@/features/feedback/FeedbackProvider'
import { useI18n } from '@/i18n'
import { useRoute } from '@/routes'
import type { NolaAccountMembership, NolaAccountProfile } from '../../../shared/nola-account'
import { GlassBackdrop } from './GlassBackdrop'

const MENU_ITEM = 'nola-menu-item flex cursor-pointer items-center gap-3 rounded-nola-ui-xl px-3 py-2 type-body'

export function SidebarAccount() {
  const { t } = useI18n()
  const { navigate } = useRoute()
  const { account, snapshot, run, openFeedback } = useAccountFeedback()
  const [membership, setMembership] = useState<{ profile: NolaAccountProfile; plan: NolaAccountMembership }>()
  const profile = snapshot?.status === 'signed-in' ? snapshot.profile : undefined
  const pending = snapshot?.status === 'pending'
  const name = profile?.name || profile?.email || t(profile ? 'shellAccount.account' : 'shellUi.localAccount')
  const email = profile?.name ? profile.email : undefined
  const plan = profile ? (membership?.profile === profile ? membership.plan : undefined) : 'free'
  const accountName = <span className="flex min-w-0 items-start gap-1">
    <span className="truncate">{name}</span>
    {plan && <Badge variant={plan === 'plus' ? 'accent' : 'secondary'} className="px-1.5">{plan}</Badge>}
  </span>
  const avatar = <Avatar aria-hidden="true">
    <AvatarImage src={profile?.avatarUrl || nolaAvatarUrl} alt="" referrerPolicy="no-referrer" />
    <AvatarFallback><UserRound /></AvatarFallback>
  </Avatar>

  useEffect(() => {
    if (!account || !profile) return
    let revision = 0
    const refreshMembership = async () => {
      const current = ++revision
      const next = await account.command('membership').catch(() => undefined)
      if (revision === current && next?.status === 'signed-in' && next.membership) {
        setMembership({ profile, plan: next.membership })
      }
    }
    void refreshMembership()
    window.addEventListener('focus', refreshMembership)
    return () => {
      revision++
      window.removeEventListener('focus', refreshMembership)
    }
  }, [account, profile])

  return <Menu.Root>
    <div className="nola-sidebar-account">
      {avatar}
      <span className="nola-sidebar-copy nola-sidebar-account__copy">
        {accountName}
        {email && <span className="nola-sidebar-account__email">{email}</span>}
      </span>
      <Menu.Trigger render={<Button type="button" variant="bare" size="icon"
        className="nola-sidebar-account__action" aria-label={t('homeRecordsUi.moreActions', { name })} />}>
        <EllipsisVertical aria-hidden="true" />
      </Menu.Trigger>
    </div>
    <Menu.Portal>
      <Menu.Positioner className="z-dropdown" side="top" align="start" sideOffset={4}>
        <Menu.Popup data-slot="dropdown-menu-content" className="nola-glass-surface z-dropdown min-w-56 max-w-xs rounded-nola-ui-xl bg-overlay p-1 text-overlay-foreground shadow-overlay">
          <GlassBackdrop refract={false} />
          <div className="flex items-center gap-2 px-3 py-2">
            {avatar}
            <div className="min-w-0">
              {accountName}
              {email && <div className="truncate type-muted text-muted-foreground">{email}</div>}
            </div>
          </div>
          <Separator />
          <Menu.List>
            <Menu.Item className={MENU_ITEM} onClick={() => navigate('#/settings/general')}>
              <Settings aria-hidden="true" />{t('nav.settings')}
            </Menu.Item>
            <Menu.Item className={MENU_ITEM} render={<a href="https://nolax.org" target="_blank" rel="noreferrer" />}>
              <Globe aria-hidden="true" />{t('shellAccount.website')}
            </Menu.Item>
            {account && (
              <Menu.Item className={MENU_ITEM} onClick={() => run('open-pricing')}>
                <CreditCard aria-hidden="true" />{t('settings.desktopAppearance.subscribe')}
              </Menu.Item>
            )}
            <Menu.Item className={MENU_ITEM} onClick={openFeedback}>
              <MessagesSquare aria-hidden="true" />{t('feedback.title')}
            </Menu.Item>
            {pending ? <Menu.Item className={MENU_ITEM} onClick={() => run('cancel')}>
              <X aria-hidden="true" />{t('common.cancel')}
            </Menu.Item> : profile ? <Menu.Item className={MENU_ITEM} onClick={() => run('sign-out')}>
              <LogOut aria-hidden="true" />{t('shellAccount.signOut')}
            </Menu.Item> : account && (
              <Menu.Item className={MENU_ITEM} disabled={!snapshot} onClick={() => run('sign-in')}>
                <LogIn aria-hidden="true" />{t('shellAccount.signIn')}
              </Menu.Item>
            )}
          </Menu.List>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
}
