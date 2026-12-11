import { Menu } from '@base-ui/react/menu'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export const DropdownMenu = Menu.Root
export const DropdownMenuTrigger = Menu.Trigger
export const DropdownMenuRadioGroup = Menu.RadioGroup

const item = 'nola-menu-item flex cursor-pointer items-center gap-2 rounded-nola-ui-sm px-2 type-body'

export function DropdownMenuContent({ align, className, ...props }: Menu.Popup.Props & Pick<Menu.Positioner.Props, 'align'>) {
  return <Menu.Portal>
    <Menu.Positioner align={align} sideOffset={4} className="z-popup">
      <Menu.Popup data-slot="dropdown-menu-content" className={cn('rounded-nola-ui-lg bg-overlay text-overlay-foreground shadow-overlay', className)} {...props} />
    </Menu.Positioner>
  </Menu.Portal>
}

export function DropdownMenuItem({ className, ...props }: Menu.Item.Props) {
  return <Menu.Item className={cn(item, typeof className === 'string' && className)} {...props} />
}

export function DropdownMenuRadioItem({ children, className, ...props }: Menu.RadioItem.Props) {
  return <Menu.RadioItem className={cn(item, typeof className === 'string' && className)} {...props}>
    {children}
    <Menu.RadioItemIndicator className="ml-auto"><Check className="size-4" aria-hidden="true" /></Menu.RadioItemIndicator>
  </Menu.RadioItem>
}
