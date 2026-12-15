import type { ReactNode } from 'react'
import { Star } from 'lucide-react'
import { ErrorBoundary } from '@/components/primitives'
import { buttonVariants } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { useRoute } from '@/routes'
import poster from '@/assets/home-poster.png'
import { HomeFeatures } from './HomeFeatures'
import { HomeReleaseAnnouncements } from './HomeReleaseAnnouncements'
import { RecentMeetings } from './RecentMeetings'

export function HomePage(): ReactNode {
  const { t } = useI18n()
  const { path } = useRoute()

  return (
    <ErrorBoundary resetKey={path}>
      <div className="nola-home nola-home--dashboard">
        <section className="nola-home-poster" aria-labelledby="home-poster-title">
          <img src={poster} alt="" className="nola-home-poster__image" />
          <div className="nola-home-poster__copy">
            <div className="nola-home-poster__heading">
              <h1 id="home-poster-title">{t('app.name')}</h1>
              <p>{t('homePoster.description')}</p>
            </div>
            <div className="flex flex-wrap gap-[var(--space-1)]">
              <a
                href="https://github.com/CerealAxis/Nola-Translator"
                target="_blank"
                rel="noreferrer"
                data-slot="button"
                data-variant="default"
                className={buttonVariants({ size: 'sm', className: 'button no-underline' })}
              >
                <Star data-icon="inline-start" aria-hidden="true" />
                {t('homePoster.action')}
              </a>
              <a
                href="https://nolax.org"
                target="_blank"
                rel="noreferrer"
                data-slot="button"
                data-variant="secondary"
                className={buttonVariants({ variant: 'secondary', size: 'sm', className: 'button no-underline' })}
              >
                {t('homePoster.website')}
              </a>
              <a
                href="https://discord.gg/6eqXHVMmXD"
                target="_blank"
                rel="noreferrer"
                data-slot="button"
                data-variant="secondary"
                className={buttonVariants({ variant: 'secondary', size: 'sm', className: 'button no-underline' })}
              >
                Discord
              </a>
            </div>
          </div>
        </section>
        <HomeFeatures />
        <RecentMeetings />
        <HomeReleaseAnnouncements />
      </div>
    </ErrorBoundary>
  )
}
