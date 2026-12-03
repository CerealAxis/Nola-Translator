import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const bubbleSurfaces = {
  muted: '*:data-[slot=bubble-content]:bg-nola-ui-muted',
  outline: '*:data-[slot=bubble-content]:border-nola-ui-border *:data-[slot=bubble-content]:bg-nola-ui-card',
} as const

export function Bubble({ variant = 'muted', className, ...props }: ComponentProps<'div'> & { variant?: keyof typeof bubbleSurfaces }) {
  return (
    <div
      data-slot="bubble"
      data-variant={variant}
      className={cn('group/bubble relative flex w-fit min-w-0 max-w-full flex-col', bubbleSurfaces[variant], className)}
      {...props}
    />
  )
}

export function BubbleContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="bubble-content"
      className={cn('flex min-w-0 flex-col gap-(--description-gap) rounded-(--radius-lg) border border-transparent px-(--field-gap) py-(--label-gap) type-body', className)}
      {...props}
    />
  )
}
