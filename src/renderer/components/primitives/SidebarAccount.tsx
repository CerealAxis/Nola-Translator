import { lazy, Suspense, useEffect, useEffectEvent, useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { EllipsisVertical, Globe, LogIn, LogOut, MessagesSquare, Settings, UserRound, UserRoundPlus, X } from 'lucide-react'
import nolaAvatarUrl from '@/assets/nola-avatar.png'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { useI18n } from '@/i18n'
import { useRoute } from '@/routes'
import { getBridge } from '@/store'
import type { NolaAccountAction, NolaAccountMembership, NolaAccountProfile, NolaAccountSnapshot } from '../../../shared/nola-account'
import { notifyError, notifyInfo, notifySuccess } from './notify'

const MENU_ITEM = 'nola-menu-item flex cursor-pointer items-center gap-3 rounded-nola-ui-xl px-3 py-2 type-body'
const FeedbackDialog = lazy(() => import('@/features/feedback/FeedbackDialog'))

export function SidebarAccount() {
  const { t } = useI18n()
  const { navigate } = useRoute()
  const account = getBridge()?.nolaAccount
  const [snapshot, setSnapshot] = useState<NolaAccountSnapshot>()
  const [feedback, setFeedback] = useState<'unopened' | 'open' | 'closed'>('unopened')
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

  const receive = useEffectEvent((next: NolaAccountSnapshot) => {
    setSnapshot(next)
    if (next.status !== 'signed-in') setFeedback('unopened')
    if (next.status === 'pending') notifyInfo(t('shellAccount.continueInBrowser'))
    if (next.status === 'signed-in') notifySuccess(t('shellAccount.signedIn'))
    if (next.status === 'expired') notifyError(t('shellAccount.expired'))
    if (next.status === 'failed') notifyError(t('shellAccount.failed'))
  })
  useEffect(() => {
    if (!account) return
    let reading = true
    const unsubscribe = account.onChanged(next => {
      reading = false
      receive(next)
    })
    void account.command('status').then(next => {
      if (reading) setSnapshot(next)
    }, () => {
      if (reading) receive({ status: 'failed' })
    })
    return () => { reading = false; unsubscribe() }
  }, [account])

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

  function run(action: NolaAccountAction) {
    void account?.command(action).catch(() => notifyError(t('shellAccount.failed')))
  }

  function openFeedback() {
    if (account && profile) {
      setFeedback('open')
      return
    }
    notifyInfo(t('feedback.signInRequired'), account && !pending ? {
      action: { label: t('shellAccount.signIn'), onPress: () => run('sign-in') },
    } : {})
  }

  return <><Menu.Root>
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
        <Menu.Popup data-slot="dropdown-menu-content" className="z-dropdown min-w-56 max-w-xs rounded-nola-ui-xl bg-overlay p-1 text-overlay-foreground shadow-overlay">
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
            <Menu.Item className={MENU_ITEM} onClick={openFeedback}>
              <MessagesSquare aria-hidden="true" />{t('feedback.title')}
            </Menu.Item>
            {pending ? <Menu.Item className={MENU_ITEM} onClick={() => run('cancel')}>
              <X aria-hidden="true" />{t('common.cancel')}
            </Menu.Item> : profile ? <Menu.Item className={MENU_ITEM} onClick={() => run('sign-out')}>
              <LogOut aria-hidden="true" />{t('shellAccount.signOut')}
            </Menu.Item> : account && <>
              <Menu.Item className={MENU_ITEM} disabled={!snapshot} onClick={() => run('sign-in')}>
                <LogIn aria-hidden="true" />{t('shellAccount.signIn')}
              </Menu.Item>
              <Menu.Item className={MENU_ITEM} disabled={!snapshot} onClick={() => run('sign-up')}>
                <UserRoundPlus aria-hidden="true" />{t('shellAccount.signUp')}
              </Menu.Item>
            </>}
          </Menu.List>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
  {account && profile && feedback !== 'unopened' && <Suspense>
    <FeedbackDialog open={feedback === 'open'} onOpenChange={open => setFeedback(open ? 'open' : 'closed')}
      onPublished={() => setFeedback('unopened')}
      account={account} author={name} authorEmail={profile.email}
      onSignIn={() => run('sign-in')} />
  </Suspense>}
  </>
}
