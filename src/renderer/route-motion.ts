import { flushSync } from 'react-dom'
import { stopThemeTransition } from '@/theme/theme-transition'
import type { Route } from './routes'
import './route-motion.css'

const navigationOrder = ['home', 'models', 'model-gateway', 'voices', 'workspace', 'meeting', 'screen-translation', 'game-translation', 'comic-translation', 'records', 'workbench', 'settings']
const scrollPositions = new Map<string, { main: number; table: number }>()
let transition: ViewTransition | undefined
let generation = 0

const sourceSelector = 'tr[data-testid], [data-slot="card"], .comic-book-cover'
let source: { element: Element; time: number } | undefined
const origins = new Map<string, { parent: string; label?: string | null }>()
const labelOf = (element: Element) => element.getAttribute('data-testid') ?? element.getAttribute('aria-label') ?? element.textContent?.trim()

export function observeRouteSurface(route: Route, navigate: (path: string) => void) {
  const main = document.querySelector<HTMLElement>('.nola-main')
  if (!main) return
  const parent = origins.get(route.path)?.parent ?? detailParent(route)
  let start: Touch | undefined
  let distance = 0
  const handlesHorizontalScroll = (target: EventTarget | null): boolean => {
    for (let node = target instanceof HTMLElement ? target : null; node && node !== main; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX)) return true
    }
    return false
  }
  const clicked = (event: MouseEvent) => {
    const element = event.target instanceof Element && event.target.closest(sourceSelector)
    source = element ? { element, time: performance.now() } : undefined
  }
  const startDrag = (event: TouchEvent) => {
    const touch = event.touches[0]
    if (!parent || event.touches.length !== 1 || !touch || touch.clientX - main.getBoundingClientRect().left > 24) return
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
    main.style.setProperty('--route-pan', distance + 'px')
  }
  const finish = (canReturn: boolean) => {
    const travel = distance
    clear()
    if (canReturn && parent && travel > Math.min(main.clientWidth * .28, 112)) {
      navigate(parent)
    } else if (travel && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      main.querySelector('.nola-route-content')?.animate([{ translate: travel + 'px' }, { translate: '0' }], { duration: 160, easing: 'ease-out' })
    }
  }
  const end = () => finish(true)
  const cancel = () => finish(false)
  let wheelEnd: ReturnType<typeof setTimeout> | undefined
  const wheel = (event: WheelEvent) => {
    if (!parent || event.ctrlKey || !event.cancelable || event.deltaMode !== 0) return
    if (wheelEnd === undefined && (event.clientX - main.getBoundingClientRect().left > 24 || event.deltaX >= 0 || handlesHorizontalScroll(event.target))) return
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
    event.preventDefault()
    distance = Math.max(0, distance - event.deltaX)
    main.style.setProperty('--route-pan', distance + 'px')
    clearTimeout(wheelEnd)
    wheelEnd = setTimeout(() => {
      wheelEnd = undefined
      end()
    }, 100)
  }
  main.addEventListener('click', clicked, true)
  if (!parent) return () => main.removeEventListener('click', clicked, true)
  main.addEventListener('wheel', wheel, { passive: false })
  main.addEventListener('touchstart', startDrag, { passive: true })
  main.addEventListener('touchmove', move, { passive: false })
  main.addEventListener('touchend', end)
  main.addEventListener('touchcancel', cancel)
  return () => {
    clearTimeout(wheelEnd)
    clear()
    main.removeEventListener('wheel', wheel)
    main.removeEventListener('click', clicked, true)
    main.removeEventListener('touchstart', startDrag)
    main.removeEventListener('touchmove', move)
    main.removeEventListener('touchend', end)
    main.removeEventListener('touchcancel', cancel)
  }
}

function setCardBounds(main: HTMLElement, element: Element | undefined) {
  if (!element) return false
  const stage = main.getBoundingClientRect()
  const box = element.getBoundingClientRect()
  if (!box.width || !box.height || box.bottom <= stage.top || box.top >= stage.bottom) return false
  const inset = [box.top - stage.top, stage.right - box.right, stage.bottom - box.bottom, box.left - stage.left]
  document.documentElement.style.setProperty('--route-card', 'inset(' + inset.map(n => Math.max(0, n) + 'px').join(' ') + ' round var(--radius))')
  return true
}

function section(route: Route) {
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
  if (route.textProcessingTableId || route.glossaryLibraryId) return route.path.slice(0, route.path.lastIndexOf('/'))
  if (route.textProcessingLibrary || route.textProcessingFeature || route.textProcessingSection) return '#/settings/text-processing'
}

export function changeRoute(
  previous: Route, next: Route, style: 'slide' | 'fade', settingsOrder: readonly string[], update: () => void,
) {
  const current = ++generation
  transition?.skipTransition()
  const main = document.querySelector<HTMLElement>('.nola-main')
  if (!main) { update(); return }

  const parent = detailParent(next)
  const pop = (origins.get(previous.path)?.parent ?? detailParent(previous)) === next.path
  const push = !pop && Boolean(parent && (
    parent === previous.path || (next.route === 'record' && previous.route === 'home')
    || (next.projectId && previous.path === '#/comic-translation')
  ))
  const recordTransition = (push && next.route === 'record') ||
    (previous.route === 'record' && (pop || next.route === 'records'))
  const nestedTable = '.nola-records-table__container'
  scrollPositions.delete(previous.path)
  scrollPositions.set(previous.path, { main: main.scrollTop, table: main.querySelector(nestedTable)?.scrollTop ?? 0 })
  if (scrollPositions.size > 80) scrollPositions.delete(scrollPositions.keys().next().value!)
  const root = document.documentElement
  const card = push && !recordTransition && source && performance.now() - source.time < 700 && main.contains(source.element) ? source.element : undefined
  source = undefined
  if (push) {
    const label = card && labelOf(card)
    origins.delete(next.path)
    origins.set(next.path, { parent: previous.path, label })
    if (origins.size > 80) origins.delete(origins.keys().next().value!)
  }
  const commit = () => {
    if (current !== generation) return
    flushSync(update)
    const position = scrollPositions.get(next.path)
    if (position) {
      main.scrollTop = position.main
      const table = main.querySelector(nestedTable)
      if (table) table.scrollTop = position.table
    }
    const origin = pop && origins.get(previous.path)
    if (origin && origin.label && origin.parent === next.path && root.dataset.routeMotion === 'pop') {
      const target = Array.from(main.querySelectorAll(sourceSelector)).find(element => labelOf(element) === origin.label)
      if (setCardBounds(main, target)) root.dataset.routeMotion = 'close-card'
    }
  }
  if (!document.startViewTransition || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    commit()
    return
  }
  const rank = (route: Route) => route.tab && previous.tab && next.tab
    ? settingsOrder.indexOf(route.tab) : navigationOrder.indexOf(section(route))
  root.dataset.routeMotion = recordTransition ? 'record' : push ? (setCardBounds(main, card) ? 'open-card' : 'push') : pop ? 'pop' : style
  root.style.setProperty('--route-forward', rank(next) < rank(previous) ? '-100%' : '100%')
  stopThemeTransition()
  const active = document.startViewTransition(commit)
  transition = active
  void active.ready.catch(() => undefined)
  const clearSnapshot = () => {
    if (transition !== active) return
    transition = undefined
    delete root.dataset.routeMotion
    root.style.removeProperty('--route-forward')
    root.style.removeProperty('--route-card')
  }
  const releaseSnapshot = setTimeout(() => {
    if (transition === active) active.skipTransition()
    clearSnapshot()
  }, 500)
  void active.finished.finally(() => {
    clearTimeout(releaseSnapshot)
    clearSnapshot()
  }).catch(() => undefined)
}
