import type { LucideIcon } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { SidebarMenuButton } from '@/components/ui/sidebar'
import { Button } from '../ui/button'
export interface NavigationItemProps {
  id?: string
  icon: LucideIcon
  label: string
  active?: boolean
  onPress?: () => void
  hint?: string
  onboardingTarget?: string
  animateSelection?: boolean
}
export function NavigationItem({ id, icon: Icon, label, active = false, onPress, hint, onboardingTarget, animateSelection }: NavigationItemProps) {
  const reducedMotion = useReducedMotion()
  return (
    <SidebarMenuButton
      render={<Button variant="nav" size="icon" />}
      tooltip={hint ?? label}
      isActive={active}
      onClick={onPress}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      data-onboarding={onboardingTarget ?? (id ? `nav-${id}` : undefined)}
      data-sliding-selection={animateSelection || undefined}
      className="nola-nav-button"
    >
      {active && animateSelection && <motion.span layoutId={reducedMotion ? undefined : 'desktop-nav-selection'}
        className="nola-nav-selection" aria-hidden="true" transition={{ type: 'spring', stiffness: 420, damping: 38 }} />}
      <Icon aria-hidden="true" data-icon="inline-start" />
      <span className="nola-nav-label" aria-hidden="true">{label}</span>
    </SidebarMenuButton>
  )
}
