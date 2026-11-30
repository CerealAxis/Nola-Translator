import { flushSync } from 'react-dom'

let activeTransition: ViewTransition | undefined

export function stopThemeTransition(): void {
  activeTransition?.skipTransition()
}

export function transitionTheme(update: () => void): void {
  if (!document.startViewTransition || document.documentElement.dataset.routeMotion ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update()
    return
  }
  stopThemeTransition()
  const transition = document.startViewTransition(() => flushSync(update))
  activeTransition = transition
  void transition.ready.catch(() => undefined)
  void transition.finished.catch(() => undefined).finally(() => {
    if (activeTransition === transition) activeTransition = undefined
  })
}
