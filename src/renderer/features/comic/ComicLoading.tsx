import { useState, type ReactNode } from 'react'
import { ImageOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ImageGeneration } from '@/components/assistant-ui/native/image-generation'
import { Skeleton } from '@/components/ui/skeleton'
import { useI18n } from '@/i18n'
import { PageLoading } from '@/components/primitives/PageLoading'

export function ComicImage({
  src,
  alt,
  loading = true,
  failed,
  retry,
  fallback,
  aspectRatio,
  showStatus = false,
  processing,
}: {
  src?: string
  alt: string
  loading?: boolean
  failed?: boolean
  retry?: () => void
  fallback?: ReactNode
  aspectRatio?: string
  showStatus?: boolean
  processing?: string
}) {
  const { t } = useI18n()
  const [result, setResult] = useState<{ src: string; loaded: boolean }>()
  const decoded = src && result?.src === src ? result.loaded : undefined
  const status = processing
    ? 'processing'
    : failed || decoded === false || (!src && !loading)
      ? 'unavailable'
      : decoded ? 'ready' : 'loading'

  return (
    <div
      className="comic-image"
      style={{ aspectRatio }}
      data-state={status}
      aria-busy={status === 'loading' || undefined}
    >
      {src && status !== 'unavailable' && status !== 'processing' && (
        <img
          key={src}
          src={src}
          alt={alt}
          draggable={false}
          onLoad={() => setResult({ src, loaded: true })}
          onError={() => setResult({ src, loaded: false })}
        />
      )}
      {status === 'processing' ? (
        <ImageGeneration label={showStatus ? processing : undefined} />
      ) : status === 'unavailable' ? (
        <div className="comic-image__fallback">
          {retry ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setResult(undefined)
                retry()
              }}
            >
              {t('suite.retry')}
            </Button>
          ) : fallback ?? <ImageOff aria-hidden="true" />}
        </div>
      ) : (
        <Skeleton className="comic-loading-skeleton comic-image__placeholder" aria-hidden="true" />
      )}
      {showStatus && status === 'loading' && (
        <span className="comic-image__status">{t('common.loading')}</span>
      )}
    </div>
  )
}

export function ComicBooksLoading() {
  return (
    <PageLoading>
      <div className="comic-bookshelf">
        {[0, 1, 2, 3].map((item) => (
          <Skeleton key={item} className="comic-bookshelf-loading__cover motion-reduce:animate-none" />
        ))}
      </div>
    </PageLoading>
  )
}

export function ComicProjectLoading({ comparison = false }: { comparison?: boolean }) {
  return (
    <PageLoading>
      <div className="comic-project-loading">
        <Skeleton className="comic-project-loading__page motion-reduce:animate-none" />
        {comparison && <Skeleton className="comic-project-loading__page motion-reduce:animate-none" />}
      </div>
    </PageLoading>
  )
}
