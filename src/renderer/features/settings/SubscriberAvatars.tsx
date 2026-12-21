import { EmptyState } from '@/components/ui/empty'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Users, UserRound } from 'lucide-react'
import { notifyError } from '@/components/primitives/notify'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import type { SubscriberAvatarPage } from '../../../shared/nola-account'
import { SettingGroup } from './SettingsControls'

export function SubscriberAvatars({ subscribeAction }: { subscribeAction: ReactNode }) {
  const { t } = useI18n()
  const grid = useRef<HTMLDivElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState<SubscriberAvatarPage | null>(null)
  const [failed, setFailed] = useState(false)
  const cursor = page?.nextCursor
  const finished = !!page && cursor === null
  const reportFailure = useEffectEvent((cause: unknown) => {
    setFailed(true)
    notifyError(t('more.subscriberAvatarsFailed'), {
      cause,
      action: { label: t('common.retry'), onPress: () => setFailed(false) },
    })
  })

  useEffect(() => {
    const listing = grid.current
    const end = bottom.current
    if (!listing || !end || failed || finished) return
    const scroller = end.closest('.nola-main')
    let active = true
    let requested = false

    async function load() {
      if (requested || !listing) return
      requested = true
      try {
        const account = getBridge()?.nolaAccount
        if (!account?.listSubscriberAvatars) throw new Error('Subscriber avatars are unavailable')
        const style = getComputedStyle(listing)
        const columns = style.gridTemplateColumns.split(' ').filter(track => parseFloat(track) > 0).length
        const rowHeight = parseFloat(style.gridAutoRows) + parseFloat(style.rowGap)
        const rows = Math.ceil((scroller?.clientHeight ?? window.innerHeight) / rowHeight)
        const limit = Math.max(1, Math.min(100, columns * rows || 1))
        const next = await account.listSubscriberAvatars({ cursor: cursor ?? undefined, limit })
        if (!active) return
        if (next.nextCursor && next.nextCursor === cursor) throw new Error('Subscriber avatar cursor did not advance')
        setPage(previous => {
          const existing = previous?.items ?? []
          const ids = new Set(existing.map(item => item.id))
          return { items: [...existing, ...next.items.filter(item => !ids.has(item.id))], nextCursor: next.nextCursor }
        })
      } catch (error) {
        if (active) reportFailure(error)
      }
    }

    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void load()
    }, { root: scroller, rootMargin: '0px 0px 25% 0px' })
    observer.observe(end)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [cursor, failed, finished])

  const status = failed
    ? t('more.subscriberAvatarsStatusFailed')
    : !page ? t('common.loading') : null

  return (
    <SettingGroup
      legend={t('more.sponsors')}
      headingAction={(
        <div className="flex flex-wrap justify-end gap-[var(--space-2)]">
          {subscribeAction}
          {failed && <Button variant="secondary" size="sm" onClick={() => setFailed(false)}>{t('common.retry')}</Button>}
        </div>
      )}
    >
      <div ref={grid} className="settings-more__sponsors">
        {page?.items.map(({ id, avatarUrl }) => (
          <Avatar key={id} aria-hidden="true">
            {avatarUrl && <AvatarImage src={avatarUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
            <AvatarFallback><UserRound aria-hidden="true" /></AvatarFallback>
          </Avatar>
        ))}
      </div>
      {!status && finished && page?.items.length === 0 && <EmptyState icon={Users} label={t('more.noSubscribers')} />}
      {status && (
        <p role="status" className="grid min-h-[var(--field-control-height)] place-items-center text-center type-muted">
          {status}
        </p>
      )}
      <div ref={bottom} className="h-px" aria-hidden="true" />
    </SettingGroup>
  )
}
