import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group'
import { Toggle as TogglePrimitive } from '@base-ui/react/toggle'
import { createContext, useContext, useId, type ComponentProps, type RefAttributes } from 'react'
import { LayoutGroup, motion } from 'motion/react'
import { usePrefersReducedMotion } from '@/theme/motion-preferences'
import { cn } from '@/lib/utils'

export interface ToggleGroupProps<Value extends string = string> extends ToggleGroupPrimitive.Props<Value>, RefAttributes<HTMLDivElement> {}
export interface ToggleGroupItemProps extends ComponentProps<typeof TogglePrimitive> {}

const SingleSelectionMotion = createContext(false)

function ToggleGroup<Value extends string>({ className, multiple, ...props }: ToggleGroupProps<Value>) {
  const groupId = useId()
  const reduceMotion = usePrefersReducedMotion()
  const animated = !multiple && !reduceMotion
  const group = <ToggleGroupPrimitive data-slot="toggle-group" className={cn('nola-segmented', className)} multiple={multiple} {...props} />
  return <SingleSelectionMotion.Provider value={animated}>
    {multiple ? group : <LayoutGroup id={groupId}>{group}</LayoutGroup>}
  </SingleSelectionMotion.Provider>
}

function ToggleGroupItem({ className, render, nativeButton, ...props }: ToggleGroupItemProps) {
  const animated = useContext(SingleSelectionMotion) && !render && nativeButton !== false
  return <TogglePrimitive
    data-slot="toggle-group-item"
    data-prism-segment={animated ? '' : undefined}
    className={cn('toggle-button', className)}
    {...props}
    nativeButton={nativeButton}
    render={animated ? ({ children, ...buttonProps }, state) => <button {...buttonProps}>
      {state.pressed && <motion.span
        aria-hidden="true"
        className="prism-toggle-indicator"
        layoutId="toggle-selection"
        transition={{ layout: { type: 'spring', stiffness: 520, damping: 38 } }}
      />}
      {children}
    </button> : render}
  />
}

export { ToggleGroup, ToggleGroupItem }
