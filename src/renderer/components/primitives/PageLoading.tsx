import type { ReactNode } from 'react'
import { useI18n } from '@/i18n'
import { Skeleton } from '../ui/skeleton'

export function PageLoading({ children, fullWindow = false }: { children?: ReactNode; fullWindow?: boolean }) {
  const { t } = useI18n()
  return (
    <div role="status" aria-label={t('common.loading')} data-page-loading=""
      className={fullWindow ? 'min-h-dvh p-[var(--nola-page-padding)]' : 'min-w-0'}>
      <div aria-hidden="true" className="flex min-w-0 flex-col gap-[var(--panel-gap)]">
        <div className="flex flex-col gap-[var(--description-gap)]" data-slot="page-heading-skeleton">
          <div className="flex min-h-[var(--leading-h3)] items-center">
            <Skeleton className="h-[var(--text-h3)] w-[calc(var(--space-8)*1.5)] max-w-full motion-reduce:animate-none" />
          </div>
          <div className="flex min-h-[var(--leading-body)] items-center">
            <Skeleton className="h-[var(--text-body)] w-[calc(var(--space-8)*2)] max-w-full motion-reduce:animate-none" />
          </div>
        </div>
        {children ?? (
          <div className="flex flex-col gap-[var(--field-gap)] py-[var(--label-gap)]">
            {['w-40', 'w-32', 'w-36'].map(width => <div key={width} className="flex items-center gap-[var(--label-gap)]">
              <Skeleton className="size-[var(--field-control-height)] shrink-0 motion-reduce:animate-none" />
              <div className="flex min-w-0 flex-1 flex-col gap-[var(--label-gap)]">
                <Skeleton className={`h-4 ${width} max-w-full motion-reduce:animate-none`} />
                <Skeleton className="h-3 w-56 max-w-full motion-reduce:animate-none" />
              </div>
            </div>)}
          </div>
        )}
      </div>
    </div>
  )
}
