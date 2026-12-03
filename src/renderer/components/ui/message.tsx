import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Message({ align = 'start', className, ...props }: ComponentProps<'div'> & { align?: 'start' | 'end' }) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={cn('group/message relative flex w-full min-w-0 gap-(--label-gap) data-[align=end]:flex-row-reverse', className)}
      {...props}
    />
  )
}

export function MessageHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="message-header" className={cn('flex min-w-0 items-center gap-(--label-gap)', className)} {...props} />
}

export function MessageContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="message-content"
      className={cn('flex w-full min-w-0 flex-col gap-(--description-gap) wrap-anywhere', className)}
      {...props}
    />
  )
}
