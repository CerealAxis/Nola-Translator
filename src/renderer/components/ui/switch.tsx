import { Switch as SwitchPrimitive } from '@base-ui/react/switch'
import { cn } from '@/lib/utils'
import { useRef, type ComponentProps } from 'react'

export interface SwitchProps extends ComponentProps<typeof SwitchPrimitive.Root> {}
export interface SwitchThumbProps extends ComponentProps<typeof SwitchPrimitive.Thumb> {}

function Switch({ className, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, onLostPointerCapture, onClickCapture, ...props }: SwitchPrimitive.Root.Props) {
  const drag = useRef<{ pointer: number; x: number; position: number; travel: number; direction: number; dragging: boolean } | null>(null)
  const skipClick = useRef(false)

  function clearDrag(node: HTMLElement) {
    drag.current = null
    node.removeAttribute('data-prism-dragging')
    node.style.removeProperty('--prism-switch-position')
  }

  return <SwitchPrimitive.Root
    data-slot="switch"
    className={cn('switch', className)}
    {...props}
    onPointerDown={event => {
      onPointerDown?.(event)
      const node = event.currentTarget
      if (event.defaultPrevented || !event.isPrimary || event.button !== 0 ||
          node.matches('[data-disabled], [aria-disabled="true"], [aria-readonly="true"]')) return
      skipClick.current = false
      const thumb = node.querySelector('.switch__thumb')
      if (!thumb) return
      drag.current = {
        pointer: event.pointerId,
        x: event.clientX,
        position: node.getAttribute('aria-checked') === 'true' ? 1 : 0,
        travel: Math.max(1, (thumb.parentElement ?? node).clientWidth - thumb.getBoundingClientRect().width),
        direction: getComputedStyle(node).direction === 'rtl' ? -1 : 1,
        dragging: false,
      }
    }}
    onPointerMove={event => {
      onPointerMove?.(event)
      const start = drag.current
      if (!start || start.pointer !== event.pointerId || event.defaultPrevented) return
      const distance = event.clientX - start.x
      const node = event.currentTarget
      if (!start.dragging) {
        if (Math.abs(distance) < 4) return
        start.dragging = true
        node.setPointerCapture(event.pointerId)
        node.setAttribute('data-prism-dragging', '')
      }
      const progress = Math.min(1, Math.max(0, start.position + start.direction * distance / start.travel))
      node.style.setProperty('--prism-switch-position', String(progress))
    }}
    onPointerUp={event => {
      onPointerUp?.(event)
      const start = drag.current
      if (!start || start.pointer !== event.pointerId) return
      if (start.dragging) {
        const node = event.currentTarget
        const progress = start.position + start.direction * (event.clientX - start.x) / start.travel
        skipClick.current = event.defaultPrevented || (progress >= 0.5) === (node.getAttribute('aria-checked') === 'true')
      }
      clearDrag(event.currentTarget)
    }}
    onPointerCancel={event => {
      onPointerCancel?.(event)
      if (drag.current?.pointer === event.pointerId) clearDrag(event.currentTarget)
    }}
    onPointerLeave={event => {
      onPointerLeave?.(event)
      if (drag.current?.pointer === event.pointerId && !drag.current.dragging) clearDrag(event.currentTarget)
    }}
    onLostPointerCapture={event => {
      onLostPointerCapture?.(event)
      if (event.target === event.currentTarget && drag.current?.pointer === event.pointerId) clearDrag(event.currentTarget)
    }}
    onClickCapture={event => {
      if (skipClick.current && event.detail > 0) {
        skipClick.current = false
        event.preventDefault()
        event.stopPropagation()
        return
      }
      onClickCapture?.(event)
    }}
  />
}
function SwitchThumb({ className, ...props }: SwitchPrimitive.Thumb.Props) {
  return <SwitchPrimitive.Thumb className={cn('switch__thumb', className)} {...props} />
}

export { Switch, SwitchThumb }
