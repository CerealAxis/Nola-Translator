import { EmptyState } from '@/components/ui/empty'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Megaphone, ArrowRight, ChevronRight, Newspaper } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogClose, DialogCloseButton, DialogContent, DialogDescription, DialogFooter, DialogHeader,
  DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { dismissNotice, notifyError } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { ONBOARDING_PATH, useRoute } from '@/routes'
import { getBridge } from '@/store'
import type { RecentReleaseFeed, ReleaseAnnouncement } from '../../../shared/app-updates'
import { ReleaseNotesMarkdown } from '../settings/AppUpdateNotice'
import { HomeListRow } from './HomeListRow'
import { HomeAnimatedList } from './HomeAnimatedList'

type ReleaseFeed =
  | { status: 'loading' }
  | { status: 'error'; cause: unknown }
  | ({ status: 'ready' } & RecentReleaseFeed)

let cachedFeed: Extract<ReleaseFeed, { status: 'ready' }> | undefined

function initialFeed(): ReleaseFeed {
  return cachedFeed && Date.now() < cachedFeed.expiresAt ? cachedFeed : { status: 'loading' }
}

function communityArticleHtml(page: string): string {
  const template = document.createElement('template')
  template.innerHTML = page
  const article = template.content.querySelector('article h1')?.parentElement
  const body = article?.querySelector('[data-slot="embed-hydration"] > .prose')
    ?? article?.querySelector(':scope > .mt-6')
  if (!body?.textContent?.trim() && !body?.children.length) throw new Error('Missing community changelog body')
  return body.innerHTML
}

function ChangelogEntry({ release }: { release: ReleaseAnnouncement }) {
  const { t } = useI18n()
  const { contentHtml, url } = release
  const [article, setArticle] = useState<string>()

  useEffect(() => {
    if (contentHtml) return
    let active = true
    const load = async () => {
      try {
        const page = await getBridge()?.app.getChangelogEntry?.(url)
        if (!page) throw new Error('Community changelog entry unavailable')
        const html = communityArticleHtml(page)
        if (active) setArticle(html)
      } catch (cause) {
        if (active) {
          setArticle('')
          notifyError(t('suite.actionFailed'), { cause })
        }
      }
    }
    void load()
    return () => { active = false }
  }, [contentHtml, url, t])

  const html = contentHtml ?? article
  if (html === undefined) return <p className="type-body" role="status">{t('common.loading')}</p>
  if (!html) return <p className="type-body">{t('appUpdate.notesUnavailable')}</p>
  return <ReleaseNotesMarkdown notes={'<div>' + html + '</div>'} releaseUrl={url} />
}

function HomeReleaseRow({ release }: { release: ReleaseAnnouncement }) {
  const { language, t } = useI18n()
  const { navigate } = useRoute()
  const [isOpen, setOpen] = useState(false)
  const open = t('homeRelease.open')
  const replay = t('onboarding.replay')
  const downloadUrl = `https://www.nolax.org/${language === 'en' ? '' : language + '/'}download/`
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(release.publishedAt))
  const published = <time dateTime={release.publishedAt}>{date}</time>

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <HomeListRow
        icon={Newspaper}
        title={release.title}
        detail={published}
        action={
          <DialogTrigger
            render={<Button variant="secondary" size="sm" />}
            aria-label={open + ' ' + release.title}
          >
            {open}<ChevronRight data-icon="inline-end" aria-hidden="true" />
          </DialogTrigger>
        }
      />
      <DialogContent size="wide" className="app-update-dialog modal__dialog--lg">
        <DialogHeader className="app-update-dialog-header">
          <DialogTitle>{release.title}</DialogTitle>
          <DialogDescription>{published}</DialogDescription>
          <DialogCloseButton />
        </DialogHeader>
        <div className="app-update-dialog-body nola-scrollbar flex-1" role="region" aria-label={t('appUpdate.notes')} tabIndex={0}>
          {isOpen && <ChangelogEntry release={release} />}
        </div>
        <DialogFooter className="app-update-dialog-footer">
          <DialogClose render={<Button variant="secondary" size="sm" onClick={() => navigate(ONBOARDING_PATH)}>{replay}</Button>} />
          <Button size="sm" nativeButton={false} role="link" render={<a href={downloadUrl} target="_blank" rel="noreferrer" />}>
            {t('homeRelease.download')}<ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function HomeReleaseAnnouncements() {
  const { t } = useI18n()
  const heading = t('homeRelease.heading')
  const empty = t('homeRelease.empty')
  const [feed, setFeed] = useState<ReleaseFeed>(initialFeed)
  const reportedFailure = useRef<unknown>(null)
  const failureNotice = useRef<string | null>(null)

  const retry = useCallback(() => {
    if (failureNotice.current) dismissNotice(failureNotice.current)
    failureNotice.current = null
    setFeed({ status: 'loading' })
  }, [])

  useEffect(() => {
    if (feed.status === 'ready') {
      const timer = window.setTimeout(retry, Math.max(0, feed.expiresAt - Date.now()))
      return () => window.clearTimeout(timer)
    }
    if (feed.status !== 'loading') return
    let active = true
    const request = getBridge()?.app.listRecentReleases?.()
    if (!request) {
      setFeed({ status: 'error', cause: new Error('Release feed bridge unavailable') })
      return
    }
    void request.then(
      result => {
        cachedFeed = { status: 'ready', ...result }
        if (active) setFeed(cachedFeed)
      },
      cause => { if (active) setFeed({ status: 'error', cause }) },
    )
    return () => { active = false }
  }, [feed, retry])

  useEffect(() => {
    if (feed.status === 'error' && reportedFailure.current !== feed.cause) {
      if (failureNotice.current) dismissNotice(failureNotice.current)
      reportedFailure.current = feed.cause
      failureNotice.current = notifyError(t('homeRelease.loadFailed'), {
        cause: feed.cause,
        action: { label: t('common.retry'), onPress: retry },
      })
    } else if (feed.status !== 'error') {
      reportedFailure.current = null
      if (feed.status === 'ready' && failureNotice.current) dismissNotice(failureNotice.current)
      if (feed.status === 'ready') failureNotice.current = null
    }
  }, [feed, retry, t])

  useEffect(() => () => {
    if (failureNotice.current) dismissNotice(failureNotice.current)
  }, [])

  if (feed.status === 'error') return null

  const releases = feed.status === 'ready'
    ? feed.releases.filter(release => release.url.startsWith('https://community.nolax.org/changelog/'))
    : []
  return (
    <section className="nola-home-section" aria-labelledby="nola-home-releases-title">
      <h3 id="nola-home-releases-title" className="nola-home-section__heading">{heading}</h3>
      <Card>
        <CardContent>
          {feed.status === 'loading' && <p className="type-body" role="status">{t('common.loading')}</p>}
          <HomeAnimatedList
            items={releases}
            label={heading}
            getKey={release => release.url}
            renderItem={release => <HomeReleaseRow release={release} />}
          />
          {feed.status === 'ready' && releases.length === 0 && <EmptyState icon={Megaphone} label={empty} />}
        </CardContent>
      </Card>
    </section>
  )
}
