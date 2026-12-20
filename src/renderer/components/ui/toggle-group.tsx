import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group'
import { Toggle as TogglePrimitive } from '@base-ui/react/toggle'
import type { ComponentProps, RefAttributes } from 'react'
import { cn } from '@/lib/utils'
import { SlidingSelectionIndicator } from './sliding-selection-indicator'

export interface ToggleGroupProps<Value extends string = string> extends ToggleGroupPrimitive.Props<Value>, RefAttributes<HTMLDivElement> {
  indicator?: boolean
}
export interface ToggleGroupItemProps extends ComponentProps<typeof TogglePrimitive> {}

function ToggleGroup<Value extends string>({ children, className, multiple, indicator = true, ...props }: ToggleGroupProps<Value>) {
  return <ToggleGroupPrimitive data-slot="toggle-group" className={cn('nola-segmented', className)} multiple={multiple} {...props}>
    {children}
    {indicator && !multiple && <SlidingSelectionIndicator selectedBy="aria-pressed" />}
  </ToggleGroupPrimitive>
}

function ToggleGroupItem({ className, ...props }: ToggleGroupItemProps) {
  return <TogglePrimitive
    data-slot="toggle-group-item"
    className={cn('toggle-button', className)}
    {...props}
  />
}

export { ToggleGroup, ToggleGroupItem }
