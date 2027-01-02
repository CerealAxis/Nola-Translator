import type { ReactNode } from 'react'
import { AudioLines } from 'lucide-react'
import { ErrorBoundary } from '@/components/primitives'
import { Button, buttonVariants } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { pathOf, useRoute } from '@/routes'
import poster from '@/assets/home-poster.png'
import { HomeFeatures } from './HomeFeatures'
import { HomeReleaseAnnouncements } from './HomeReleaseAnnouncements'

export function HomePage(): ReactNode {
  const { t } = useI18n()
  const { path, navigate } = useRoute()

  return (
    <ErrorBoundary resetKey={path}>
      <div className="nola-home nola-home--dashboard">
        <section className="nola-home-poster" aria-labelledby="home-poster-title">
          <img src={poster} alt="" fetchPriority="high" className="nola-home-poster__image" />
          <div className="nola-home-poster__copy">
            <div className="nola-home-poster__heading">
              <h1 id="home-poster-title">{t('app.name')}</h1>
              <p>{t('homePoster.description')}</p>
            </div>
            <div className="flex flex-wrap gap-[var(--space-1)]">
              <Button size="sm" onClick={() => navigate(pathOf('overlay'))}>
                <AudioLines data-icon="inline-start" />{t('nav.workspace')}
              </Button>
              <a
                href="https://github.com/CerealAxis/Nola-Translator"
                target="_blank"
                rel="noreferrer"
                data-slot="button"
                data-variant="secondary"
                className={buttonVariants({ variant: 'secondary', size: 'sm', className: 'button no-underline' })}
              >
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
        <HomeReleaseAnnouncements />
      </div>
    </ErrorBoundary>
  )
}
