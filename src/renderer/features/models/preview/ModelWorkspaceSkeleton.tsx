import { PageLoading } from '@/components/primitives/PageLoading'
import { Skeleton } from '@/components/ui/skeleton'

export function ModelWorkspaceSkeleton() {
  return (
    <PageLoading>
      <div className="@container flex min-w-0 flex-col gap-[var(--panel-gap)]">
        <div className="h-[var(--field-control-height)]" />
        <div className="grid gap-[var(--panel-gap)] @[40rem]:grid-cols-[clamp(12rem,23%,17rem)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-[var(--field-gap)] p-[var(--panel-padding)]">
            {['w-24', 'w-20', 'w-28'].map(width => <div key={width} className="flex min-w-0 items-center gap-[var(--label-gap)]">
              <Skeleton className="size-6 shrink-0 motion-reduce:animate-none" />
              <Skeleton className={`h-4 ${width} max-w-full motion-reduce:animate-none`} />
            </div>)}
          </div>
          <div className="flex min-w-0 flex-col gap-[var(--field-gap)] p-[var(--panel-padding)]">
            <div className="flex items-center gap-[var(--label-gap)]">
              <Skeleton className="size-[var(--field-control-height)] shrink-0 motion-reduce:animate-none" />
              <div className="flex min-w-0 flex-1 flex-col gap-[var(--label-gap)]">
                <Skeleton className="h-5 w-36 max-w-full motion-reduce:animate-none" />
                <Skeleton className="h-3 w-56 max-w-full motion-reduce:animate-none" />
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-[var(--label-gap)]">
              <Skeleton className="h-4 w-72 max-w-full motion-reduce:animate-none" />
              <Skeleton className="h-4 w-48 max-w-full motion-reduce:animate-none" />
            </div>
          </div>
        </div>
      </div>
    </PageLoading>
  )
}
