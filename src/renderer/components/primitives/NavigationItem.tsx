import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { motion } from 'motion/react'
import { usePrefersReducedMotion } from '@/theme/motion-preferences'
import { SidebarMenuButton } from '@/components/ui/sidebar'
import { Button } from '../ui/button'
export interface NavigationItemProps {
  id?: string
  icon: LucideIcon
  label: string
  active?: boolean
  onPress?: () => void
  hint?: string
  animateSelection?: boolean
  submenu?: Pick<NavigationItemProps, 'icon' | 'label' | 'active' | 'onPress' | 'id'>[]
}
export function NavigationItem({ id, icon: Icon, label, active = false, onPress, hint, animateSelection, submenu }: NavigationItemProps) {
  const reducedMotion = usePrefersReducedMotion()
  const [open, setOpen] = useState(false)
  const button = (
    <SidebarMenuButton
      render={<Button variant="nav" size="icon" />}
      tooltip={hint ?? label}
      isActive={active}
      onClick={submenu ? undefined : onPress}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      data-sliding-selection={animateSelection || undefined}
      className="nola-nav-button"
    >
      {active && animateSelection && <motion.span layoutId={reducedMotion ? undefined : 'desktop-nav-selection'}
        className="nola-nav-selection" aria-hidden="true" transition={{ type: 'spring', stiffness: 420, damping: 38 }} />}
      <Icon aria-hidden="true" data-icon="inline-start" />
      <span className="nola-nav-label" aria-hidden="true">{label}</span>
    </SidebarMenuButton>
  )
  if (!submenu) return button
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={button} />
    <PopoverContent side="inline-end" align="start" sideOffset={8} aria-label={label}
      className="max-h-[var(--available-height)] w-56 max-w-[var(--available-width)] gap-0.5 overflow-y-auto p-1.5">
      {submenu.map(item => (
        <Button key={item.id} variant="bare" size="sm" className="justify-start aria-[current=page]:bg-muted aria-[current=page]:text-primary"
          aria-current={item.active ? 'page' : undefined} onClick={() => { setOpen(false); item.onPress?.() }}>
          <item.icon aria-hidden="true" /><span className="truncate" title={item.label}>{item.label}</span>
        </Button>
      ))}
    </PopoverContent>
  </Popover>
}
