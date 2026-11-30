import { useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { notifyError } from './notify'
import './prism-text-selection.css'

type Point = { x: number; y: number }
type Endpoint = 'start' | 'end'
type Bounds = { start: Point; end: Point; top: number; clip: DOMRect }
type Loupe = { point: Point; text: string; style: CSSProperties }

function caretAt(x: number, y: number, root: HTMLElement) {
  const caret = document.caretRangeFromPoint(x, y)
  return caret && caret.startContainer instanceof Text && root.contains(caret.startContainer) ? caret : undefined
}

function selectWord(caret: Range) {
  const text = caret.startContainer.textContent ?? ''
  const offset = Math.min(caret.startOffset, text.length - 1)
  const word = new Intl.Segmenter(document.documentElement.lang || undefined, { granularity: 'word' }).segment(text).containing(offset)
  if (!word) return
  caret.setStart(caret.startContainer, word.index)
  caret.setEnd(caret.startContainer, word.index + word.segment.length)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(caret)
}

function magnify(caret: Range, point: Point): Loupe | undefined {
  const cell = caret.startContainer.parentElement
  if (!cell) return
  const box = cell.getBoundingClientRect()
  const css = getComputedStyle(cell)
  return { point, text: cell.textContent ?? '', style: {
    left: '50%', top: '50%', width: box.width, boxSizing: 'border-box', padding: css.padding,
    color: css.color, font: css.font, direction: css.direction === 'rtl' ? 'rtl' : 'ltr', letterSpacing: css.letterSpacing,
    whiteSpace: css.whiteSpace, overflowWrap: css.overflowWrap as CSSProperties['overflowWrap'], textAlign: css.textAlign as CSSProperties['textAlign'],
    transform: `scale(1.55) translate(${box.left - point.x}px, ${box.top - point.y}px)`,
  } }
}

export function PrismTextSelection(props: HTMLAttributes<HTMLDivElement>) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement>(null)
  const touch = useRef(false)
  const toolbar = useRef<HTMLDivElement>(null)
  const moving = useRef<{ side: Endpoint; pointer: number; offset: Point } | null>(null)
  const [bounds, setBounds] = useState<Bounds>()
  const [loupe, setLoupe] = useState<Loupe>()

  useEffect(() => {
    const scope = root.current
    if (!scope) return
    let hold: ReturnType<typeof setTimeout> | undefined
    let initial: Point | undefined
    const cancelHold = () => { clearTimeout(hold); initial = undefined }
    const update = () => {
      const selection = document.getSelection()
      const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
      if (!touch.current || !range || range.collapsed || !scope.contains(range.commonAncestorContainer)) {
        setBounds(undefined)
        return
      }
      const first = range.cloneRange(), last = range.cloneRange()
      first.collapse(true)
      last.collapse(false)
      const a = first.getBoundingClientRect(), b = last.getBoundingClientRect()
      const clip = scope.getBoundingClientRect()
      if (a.bottom < Math.max(0, clip.top) && b.bottom < Math.max(0, clip.top)
        || a.top > Math.min(innerHeight, clip.bottom) && b.top > Math.min(innerHeight, clip.bottom)) {
        setBounds(undefined)
        return
      }
      setBounds({ start: { x: a.left, y: a.bottom }, end: { x: b.left, y: b.bottom }, top: a.top, clip })
    }
    const down = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-prism-selection-tools]')) return
      cancelHold()
      touch.current = event.pointerType === 'touch' && event.isPrimary && scope.contains(event.target as Node)
      setBounds(undefined)
      setLoupe(undefined)
      if (!touch.current) return
      initial = { x: event.clientX, y: event.clientY }
      const caret = caretAt(initial.x, initial.y, scope)
      if (caret) hold = setTimeout(() => { selectWord(caret); update() }, 450)
    }
    const move = (event: globalThis.PointerEvent) => {
      if (initial && Math.hypot(initial.x - event.clientX, initial.y - event.clientY) > 8) cancelHold()
    }
    const key = (event: KeyboardEvent) => {
      if (toolbar.current?.contains(event.target as Node) && event.key !== 'Escape') return
      touch.current = false
      setBounds(undefined)
      setLoupe(undefined)
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointermove', move, true)
    document.addEventListener('pointerup', cancelHold)
    document.addEventListener('pointercancel', cancelHold)
    document.addEventListener('keydown', key)
    document.addEventListener('selectionchange', update)
    document.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      cancelHold()
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointermove', move, true)
      document.removeEventListener('pointerup', cancelHold)
      document.removeEventListener('pointercancel', cancelHold)
      document.removeEventListener('keydown', key)
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [])

  function drag(event: PointerEvent<HTMLSpanElement>) {
    const drag = moving.current, selection = window.getSelection()
    if (!drag || event.pointerId !== drag.pointer || !root.current || !selection?.rangeCount) return
    const point = { x: event.clientX + drag.offset.x, y: event.clientY + drag.offset.y }
    const caret = caretAt(point.x, point.y, root.current)
    if (!caret) return
    const range = selection.getRangeAt(0).cloneRange()
    const fixed = range.cloneRange()
    fixed.collapse(drag.side === 'end')
    const order = caret.compareBoundaryPoints(Range.START_TO_START, fixed)
    if (!order) return
    const side = order < 0 ? 'start' : 'end'
    const start = side === 'start' ? caret : fixed, end = side === 'end' ? caret : fixed
    selection.setBaseAndExtent(start.startContainer, start.startOffset, end.startContainer, end.startOffset)
    drag.side = side
    setLoupe(magnify(caret, point))
  }
  const selectAll = () => {
    const scope = root.current
    if (!scope) return
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
    const first = walker.nextNode()
    if (!first) return
    let last = first
    while (walker.nextNode()) last = walker.currentNode
    window.getSelection()?.setBaseAndExtent(first, 0, last, last.textContent?.length ?? 0)
  }
  const stop = () => { moving.current = null; setLoupe(undefined) }
  const copy = async () => {
    const selected = window.getSelection()?.toString()
    if (!selected) return
    try {
      await navigator.clipboard.writeText(selected)
      touch.current = false
      setBounds(undefined)
    } catch (cause) { notifyError(t('suite.actionFailed'), { cause }) }
  }
  return <>
    <div {...props} ref={root} onContextMenu={event => { if (touch.current) event.preventDefault() }} />
    {bounds && createPortal(<div data-prism-selection-tools="" className="prism-selection">
      {(['start', 'end'] as const).map(side => <span key={side} aria-hidden="true" data-side={side}
        className="prism-selection__handle" style={{ left: bounds[side].x, top: bounds[side].y, visibility: bounds[side].y < bounds.clip.top || bounds[side].y > bounds.clip.bottom ? 'hidden' : undefined }}
        onPointerDown={event => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          moving.current = { side, pointer: event.pointerId, offset: { x: bounds[side].x - event.clientX, y: bounds[side].y - event.clientY - 2 } }
        }} onPointerMove={drag} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} />)}
      {loupe ? <div aria-hidden="true" className="prism-selection__loupe" style={{ left: `clamp(3.5rem, ${loupe.point.x}px, calc(100vw - 3.5rem))`, top: `max(4rem, ${loupe.point.y}px)` }}>
        <div style={loupe.style}>{loupe.text}</div>
      </div> : <div ref={toolbar} role="group" className="prism-selection__toolbar"
        style={{ left: `clamp(min(8rem, 50vw), ${(bounds.start.x + bounds.end.x) / 2}px, max(calc(100vw - 8rem), 50vw))`,
          top: `clamp(3rem, ${Math.max(bounds.clip.top, bounds.top)}px, 100vh)` }}
        onPointerDown={event => event.preventDefault()}>
        <Button variant="bare" size="sm" onClick={() => void copy()}>{t('gateway.copy')}</Button>
        <Button variant="bare" size="sm" onClick={selectAll}>{t('wordRules.selectAll')}</Button>
      </div>}
    </div>, document.body)}
  </>
}
