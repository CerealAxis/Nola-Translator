import { useLayoutEffect, useRef } from 'react'

export function SlidingSelectionIndicator({ selectedBy }: { selectedBy: 'aria-pressed' | 'aria-selected' }) {
  const ref = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const indicator = ref.current
    const list = indicator?.parentElement
    if (!indicator || !list) return

    const items = `:scope > [${selectedBy}]`
    const update = () => {
      const selected = list.querySelector<HTMLElement>(`:scope > [${selectedBy}="true"]:not([hidden])`)
      if (indicator.hidden !== !selected) indicator.hidden = !selected
      if (!selected) return
      indicator.style.setProperty('--active-tab-left', `${selected.offsetLeft}px`)
      indicator.style.setProperty('--active-tab-top', `${selected.offsetTop}px`)
      indicator.style.setProperty('--active-tab-width', `${selected.offsetWidth}px`)
      indicator.style.setProperty('--active-tab-height', `${selected.offsetHeight}px`)
    }

    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    const observeItems = () => {
      resize?.disconnect()
      resize?.observe(list)
      list.querySelectorAll(items).forEach(item => resize?.observe(item))
    }
    const changes = new MutationObserver(records => {
      if (records.some(record => record.type === 'childList' && record.target === list)) observeItems()
      update()
    })
    changes.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: [selectedBy, 'hidden'] })
    observeItems()
    update()
    return () => { resize?.disconnect(); changes.disconnect() }
  }, [selectedBy])

  return <span ref={ref} className="prism-toggle-indicator" aria-hidden="true" hidden />
}
