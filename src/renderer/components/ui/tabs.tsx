import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { cn } from '@/lib/utils'
import { useRef, type ComponentProps } from 'react'
import { useLiquidGlass } from '@/components/primitives/GlassBackdrop'

export interface TabsRootProps extends ComponentProps<typeof TabsPrimitive.Root> {}
export interface TabsListProps extends ComponentProps<typeof TabsPrimitive.List> {
  variant?: 'default' | 'line'
  dragSelection?: boolean
}
export interface TabsTriggerProps extends ComponentProps<typeof TabsPrimitive.Tab> {}
export interface TabsContentProps extends ComponentProps<typeof TabsPrimitive.Panel> {}
export interface TabsIndicatorProps extends ComponentProps<typeof TabsPrimitive.Indicator> {}

function Tabs({ className, ...props }: TabsPrimitive.Root.Props) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn('min-w-0', className)} {...props} />
}
function canSelect(tab: HTMLElement) {
  return !tab.matches('[data-disabled], [aria-disabled="true"], :disabled')
}

function tabAt(list: HTMLElement, x: number, y: number) {
  const bounds = list.getBoundingClientRect()
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return
  let nearest: { tab: HTMLElement; distance: number } | undefined
  for (const tab of list.querySelectorAll<HTMLElement>(':scope > [role="tab"]')) {
    if (!canSelect(tab)) continue
    const rect = tab.getBoundingClientRect()
    const distance = Math.abs(x - rect.left - rect.width / 2)
    if (!nearest || distance < nearest.distance) nearest = { tab, distance }
  }
  return nearest?.tab
}

function TabsList({
  children, className, variant = 'default', dragSelection = false,
  onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, onLostPointerCapture,
  onClickCapture, onKeyDownCapture, ...props
}: TabsListProps) {
  const drag = useRef<{ id: number; x: number; moving: boolean } | null>(null)
  const suppressClick = useRef(false)
  const { ref: glassIndicator } = useLiquidGlass<HTMLSpanElement>()
  const draggable = dragSelection && variant === 'default'

  function clearDrag(list: HTMLElement) {
    const pointer = drag.current?.id
    drag.current = null
    if (pointer !== undefined && list.hasPointerCapture(pointer)) list.releasePointerCapture(pointer)
    list.removeAttribute('data-prism-tab-dragging')
    list.style.removeProperty('--prism-tab-drag-left')
    list.style.removeProperty('--prism-tab-drag-width')
  }

  return <TabsPrimitive.List
    data-slot="tabs-list"
    data-variant={variant}
    data-prism-drag-selection={draggable ? '' : undefined}
    className={cn('tabs__list', className)}
    {...props}
    onPointerDown={event => {
      onPointerDown?.(event)
      if (event.defaultPrevented || !draggable || !event.isPrimary || event.button !== 0) return
      suppressClick.current = false
      const tab = event.target instanceof Element ? event.target.closest<HTMLElement>('[role="tab"]') : null
      if (tab?.parentElement === event.currentTarget && canSelect(tab)) drag.current = { id: event.pointerId, x: event.clientX, moving: false }
    }}
    onPointerMove={event => {
      onPointerMove?.(event)
      const state = drag.current
      if (!state || state.id !== event.pointerId || event.defaultPrevented) return
      const list = event.currentTarget
      if ((event.buttons & 1) === 0) {
        clearDrag(list)
        return
      }
      if (!state.moving) {
        if (Math.abs(event.clientX - state.x) < 5) return
        state.moving = true
        suppressClick.current = true
        list.setPointerCapture(state.id)
        list.setAttribute('data-prism-tab-dragging', '')
      }
      const tab = tabAt(list, event.clientX, event.clientY)
      if (!tab) {
        clearDrag(list)
        return
      }
      const bounds = list.getBoundingClientRect()
      const width = tab.getBoundingClientRect().width
      const left = Math.max(0, Math.min(bounds.width - width, event.clientX - bounds.left - width / 2))
      list.style.setProperty('--prism-tab-drag-left', `${left}px`)
      list.style.setProperty('--prism-tab-drag-width', `${width}px`)
    }}
    onPointerUp={event => {
      onPointerUp?.(event)
      const state = drag.current
      if (!state || state.id !== event.pointerId) return
      const list = event.currentTarget
      const tab = state.moving && !event.defaultPrevented ? tabAt(list, event.clientX, event.clientY) : undefined
      clearDrag(list)
      if (tab) {
        tab.focus({ preventScroll: true })
        tab.click()
      }
    }}
    onPointerCancel={event => {
      onPointerCancel?.(event)
      if (drag.current?.id === event.pointerId) clearDrag(event.currentTarget)
    }}
    onPointerLeave={event => {
      onPointerLeave?.(event)
      if (drag.current?.id === event.pointerId && !drag.current.moving) clearDrag(event.currentTarget)
    }}
    onLostPointerCapture={event => {
      onLostPointerCapture?.(event)
      if (event.target === event.currentTarget && drag.current?.id === event.pointerId && drag.current.moving) clearDrag(event.currentTarget)
    }}
    onClickCapture={event => {
      if (suppressClick.current && event.detail > 0) {
        suppressClick.current = false
        event.preventDefault()
        event.stopPropagation()
      } else onClickCapture?.(event)
    }}
    onKeyDownCapture={event => {
      if (event.key === 'Escape' && drag.current?.moving) {
        clearDrag(event.currentTarget)
        event.preventDefault()
        event.stopPropagation()
      } else onKeyDownCapture?.(event)
    }}
  >
    {children}
    {variant === 'default' && <TabsPrimitive.Indicator ref={glassIndicator} data-slot="prism-tab-indicator" aria-hidden="true" />}
  </TabsPrimitive.List>
}
function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return <TabsPrimitive.Tab data-slot="tabs-trigger" className={cn('tabs__tab', className)} {...props} />
}
function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return <TabsPrimitive.Panel data-slot="tabs-content" className={cn('tabs__panel', className)} {...props} />
}
function TabsIndicator({ className, ...props }: TabsPrimitive.Indicator.Props) {
  return <TabsPrimitive.Indicator data-slot="tabs-indicator" className={cn('tabs__indicator', className)} {...props} />
}

export { Tabs, Tabs as TabsRoot, TabsList, TabsTrigger, TabsContent, TabsIndicator }
