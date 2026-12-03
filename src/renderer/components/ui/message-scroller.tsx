import type { ComponentProps } from 'react'
import { MessageScroller as Primitive } from '@shadcn/react/message-scroller'
import { Button } from './button'
import { cn } from '@/lib/utils'

export const MessageScrollerProvider = Primitive.Provider

export function MessageScroller({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root
    data-slot="message-scroller"
    className={cn('relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', className)}
    {...props}
  />
}

export function MessageScrollerViewport({ className, ...props }: ComponentProps<typeof Primitive.Viewport>) {
  return <Primitive.Viewport
    data-slot="message-scroller-viewport"
    className={cn('nola-scrollbar min-h-0 flex-1 overflow-auto overscroll-contain data-pending-scroll:invisible', className)}
    {...props}
  />
}

export function MessageScrollerContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Content
    data-slot="message-scroller-content"
    className={cn('flex min-w-0 flex-col', className)}
    {...props}
  />
}

export function MessageScrollerItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item
    data-slot="message-scroller-item"
    className={cn('min-w-0 shrink-0', className)}
    {...props}
  />
}

export function MessageScrollerButton(props: ComponentProps<typeof Primitive.Button>) {
  return <Primitive.Button
    data-slot="message-scroller-button"
    className="absolute bottom-(--label-gap) left-1/2 -translate-x-1/2 data-[active=false]:invisible"
    render={<Button variant="secondary" />}
    {...props}
  />
}
