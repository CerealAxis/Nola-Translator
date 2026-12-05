import { attachLiquidLens } from '@liquefy-ui/core'
import { useEffect, useRef } from 'react'
import { useStore } from '@/store/createStore'
import { settingsStore } from '@/store/settingsStore'

const solidSurfaceQuery = '(prefers-reduced-transparency: reduce), (forced-colors: active)'

export function GlassBackdrop() {
  const glass = useStore(settingsStore, state => state.settings?.appearance.glass ?? 'off')
  const layer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = layer.current
    if (!element || glass === 'off') return

    const solidSurface = window.matchMedia?.(solidSurfaceQuery)
    let lens: ReturnType<typeof attachLiquidLens> = null
    const syncLens = () => {
      lens?.destroy()
      lens = solidSurface?.matches ? null : attachLiquidLens(element, {
        blur: glass === 'ultra' ? 5 : 9,
        dispersion: glass === 'ultra' ? 0.42 : 0,
        strength: glass === 'ultra' ? 0.92 : 0.58,
        respectReducedTransparency: true,
      })
    }
    syncLens()
    solidSurface?.addEventListener('change', syncLens)
    return () => {
      solidSurface?.removeEventListener('change', syncLens)
      lens?.destroy()
    }
  }, [glass])

  if (glass === 'off') return null
  return <div ref={layer} className="nola-glass-backdrop" data-glass={glass} aria-hidden="true" />
}
