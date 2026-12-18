import { flushSync } from 'react-dom'
import { stopThemeTransition } from '@/theme/theme-transition'
import { prefersReducedMotion } from '@/theme/motion-preferences'
import type { AppearancePrefs } from '../shared/settings'
import type { Route } from './routes'
import { voicePages } from './features/voice-assistant/pages'
import './route-motion.css'

const navigationOrder = [
  'home', 'models', 'model-gateway', 'voices',
  ...voicePages['voice-input'], ...voicePages['voice-assistant'], 'workbench',
  'workspace', 'meeting', 'game-translation', 'video-translation', 'recording-translation', 'document-translation', 'comic-translation',
  'screen-translation', 'records', 'settings', 'downloads',
]
const scrollPositions = new Map<string, { main: number; table: number }>()
let activeTransition: Animation | undefined
const origins = new Map<string, string>()
const modelViewOrder = ['sources', 'search']

export function stopRouteTransition(): void {
  activeTransition?.cancel()
  activeTransition = undefined
  delete document.documentElement.dataset.routeMotion
}

export function transitionPage(style: AppearancePrefs['pageTransition'] | undefined, backward: boolean, update: () => void): void {
  stopRouteTransition()
  stopThemeTransition()
  // Commit the sidebar, title and body together. Only animate the incoming page.
  update()
  if (!style || document.hidden || prefersReducedMotion()) return

  const page = document.querySelector<HTMLElement>(
    '.nola-onboarding__stage, .nola-main > .nola-route-content, .nola-main > .nola-workbench-page:not([hidden])',
  )
  if (!page) return
  const theme = getComputedStyle(page)
  const frames = style === 'slide'
    ? [{ transform: `translateX(${backward ? '-' : ''}100%)` }, { transform: 'none' }]
    : [{ opacity: 0 }, { opacity: 1 }]
  const animation = page.animate(frames, {
    duration: parseFloat(theme.getPropertyValue('--dur-page')),
    easing: theme.getPropertyValue('--ease-nola').trim(),
  })
  activeTransition = animation
  document.documentElement.dataset.routeMotion = style
  animation.onfinish = animation.oncancel = () => {
    if (activeTransition === animation) stopRouteTransition()
  }
}

export function observeRouteSurface(route: Route, navigate: (path: string) => void) {
  const main = document.querySelector<HTMLElement>('.nola-main')
  if (!main) return
  const parent = origins.get(route.path) ?? detailParent(route)
  if (!parent) return
  let start: Touch | undefined
  let distance = 0
  const handlesHorizontalScroll = (target: EventTarget | null): boolean => {
    for (let node = target instanceof HTMLElement ? target : null; node && node !== main; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX)) return true
    }
    return false
  }
  const startDrag = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (event.touches.length !== 1 || !touch || touch.clientX - main.getBoundingClientRect().left > 24) return
    if (handlesHorizontalScroll(event.target)) return
    if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"], [role="slider"], canvas')) return
    start = touch
  }
  const clear = () => {
    start = undefined
    distance = 0
    main.style.removeProperty('--route-pan')
  }
  const move = (event: TouchEvent) => {
    if (!start) return
    const touch = event.touches[0]
    if (!touch || touch.identifier !== start.identifier || event.touches.length !== 1) { clear(); return }
    const x = touch.clientX - start.clientX
    const y = Math.abs(touch.clientY - start.clientY)
    if (distance === 0 && y > 8 && y > x) { clear(); return }
    if (x < 8 && distance === 0) return
    if (!event.cancelable) { clear(); return }
    event.preventDefault()
    distance = Math.max(0, x)
    if (!prefersReducedMotion()) main.style.setProperty('--route-pan', distance + 'px')
  }
  const finish = (canReturn: boolean) => {
    const travel = distance
    clear()
    if (canReturn && travel > Math.min(main.clientWidth * .28, 112)) {
      navigate(parent)
    } else if (travel && !prefersReducedMotion()) {
      main.querySelector('.nola-route-content')?.animate([{ translate: travel + 'px' }, { translate: '0' }], { duration: 160, easing: 'ease-out' })
    }
  }
  const end = () => finish(true)
  const cancel = () => finish(false)
  let wheelEnd: ReturnType<typeof setTimeout> | undefined
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey || !event.cancelable || event.deltaMode !== 0) return
    if (wheelEnd === undefined && (event.clientX - main.getBoundingClientRect().left > 24 || event.deltaX >= 0 || handlesHorizontalScroll(event.target))) return
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
    event.preventDefault()
    distance = Math.max(0, distance - event.deltaX)
    if (!prefersReducedMotion()) main.style.setProperty('--route-pan', distance + 'px')
    clearTimeout(wheelEnd)
    wheelEnd = setTimeout(() => {
      wheelEnd = undefined
      end()
    }, 100)
  }
  main.addEventListener('wheel', wheel, { passive: false })
  main.addEventListener('touchstart', startDrag, { passive: true })
  main.addEventListener('touchmove', move, { passive: false })
  main.addEventListener('touchend', end)
  main.addEventListener('touchcancel', cancel)
  return () => {
    clearTimeout(wheelEnd)
    clear()
    main.removeEventListener('wheel', wheel)
    main.removeEventListener('touchstart', startDrag)
    main.removeEventListener('touchmove', move)
    main.removeEventListener('touchend', end)
    main.removeEventListener('touchcancel', cancel)
  }
}

function section(route: Route) {
  if (route.voicePage) return route.voicePage
  if (route.route === 'record') return 'records'
  if (route.route === 'overlay') return 'workspace'
  if (route.route === 'game-translation-demo') return 'game-translation'
  return route.route
}

function detailParent(route: Route): string | undefined {
  if (route.route === 'record') return '#/records'
  if (route.projectId) return route.pageId && !route.reader ? '#/comic-translation/' + encodeURIComponent(route.projectId) : '#/comic-translation'
  if (route.gameId) return route.gameLibrary ? '#/game/library' : '#/game-translation'
  if (route.gameLibrary) return '#/game'
  if (route.gatewayRequests) return '#/model-gateway'
  if (route.route === 'meeting' && route.reader) return '#/meeting'
  if (route.textProcessingTableId || route.glossaryLibraryId) return route.path.slice(0, route.path.lastIndexOf('/'))
  if (route.textProcessingSection === 'hotwords') return '#/settings/text-processing/recognition'
  if (route.textProcessingLibrary || route.textProcessingFeature || route.textProcessingSection) return '#/settings/text-processing'
}

export function changeRoute(
  previous: Route, next: Route, style: AppearancePrefs['pageTransition'], settingsOrder: readonly string[], update: () => void,
) {
  const main = document.querySelector<HTMLElement>('.nola-main')
  if (!main) { transitionPage(undefined, false, update); return }

  const parent = detailParent(next)
  const pop = (origins.get(previous.path) ?? detailParent(previous)) === next.path
  const push = !pop && Boolean(parent && (
    parent === previous.path || (next.route === 'record' && previous.route === 'home')
    || (next.projectId && previous.path === '#/comic-translation')
  ))
  const nestedTable = '.nola-records-table__container'
  scrollPositions.delete(previous.path)
  scrollPositions.set(previous.path, { main: main.scrollTop, table: main.querySelector(nestedTable)?.scrollTop ?? 0 })
  if (scrollPositions.size > 80) scrollPositions.delete(scrollPositions.keys().next().value!)
  const commit = () => {
    if (push) {
      origins.delete(next.path)
      origins.set(next.path, previous.path)
      if (origins.size > 80) origins.delete(origins.keys().next().value!)
    }
    flushSync(update)
    const position = scrollPositions.get(next.path)
    if (position) {
      main.scrollTop = position.main
      const table = main.querySelector(nestedTable)
      if (table) table.scrollTop = position.table
    }
  }
  const rank = (route: Route) => {
    if (route.tab && previous.tab && next.tab) return settingsOrder.indexOf(route.tab)
    if (previous.route === 'models' && next.route === 'models') return modelViewOrder.indexOf(route.modelManagementView ?? 'sources')
    return navigationOrder.indexOf(section(route))
  }
  transitionPage(previous.path === next.path ? undefined : style, pop || (!push && rank(next) < rank(previous)), commit)
}
