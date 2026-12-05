import { forwardRef } from 'react'
import type { ReactNode } from 'react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { Separator } from '@/components/ui/separator'
import { usePrefersReducedMotion } from '@/theme/motion-preferences'

const itemTransition = {
  layout: { type: 'spring', stiffness: 330, damping: 30 },
  opacity: { duration: 0.16 },
  y: { type: 'spring', stiffness: 360, damping: 32 },
} as const

const HomeAnimatedListItem = forwardRef<HTMLLIElement, {
  children: ReactNode
  divided: boolean
  reducedMotion: boolean
}>(function HomeAnimatedListItem({ children, divided, reducedMotion }, ref) {
  const present = useIsPresent()
  return (
    <motion.li
      ref={ref}
      layout={reducedMotion ? false : 'position'}
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
      transition={reducedMotion ? { duration: 0 } : itemTransition}
      inert={!present}
      aria-hidden={present ? undefined : true}
    >
      {divided && <Separator />}
      {children}
    </motion.li>
  )
})

export function HomeAnimatedList<Item>({ items, label, getKey, renderItem }: {
  items: readonly Item[]
  label: string
  getKey: (item: Item) => string
  renderItem: (item: Item) => ReactNode
}) {
  const reducedMotion = usePrefersReducedMotion()
  return (
    <ul className="relative m-0 list-none p-0" aria-label={label} aria-hidden={items.length === 0 ? true : undefined}>
      <AnimatePresence initial={false} mode={reducedMotion ? 'sync' : 'popLayout'}>
        {items.map((item, index) => (
          <HomeAnimatedListItem key={getKey(item)} divided={index > 0} reducedMotion={reducedMotion}>
            {renderItem(item)}
          </HomeAnimatedListItem>
        ))}
      </AnimatePresence>
    </ul>
  )
}
