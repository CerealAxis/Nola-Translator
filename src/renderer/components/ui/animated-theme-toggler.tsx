import { Moon, Sun } from 'lucide-react'
import { Button, type ButtonProps } from './button'

type Theme = 'light' | 'dark'

interface AnimatedThemeTogglerProps extends Omit<ButtonProps, 'children' | 'onClick'> {
  theme: Theme
  onThemeChange: (theme: Theme) => void
}
export function AnimatedThemeToggler({ theme, onThemeChange, ...props }: AnimatedThemeTogglerProps) {
  return (
    <Button type="button" variant="bare" size="icon" {...props} onClick={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')}>
      {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </Button>
  )
}
