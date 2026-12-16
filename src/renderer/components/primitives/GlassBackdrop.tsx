import { attachLiquidLens } from '@liquefy-ui/core'
import { useCallback } from 'react'
import { useStore } from '@/store/createStore'
import { settingsStore } from '@/store/settingsStore'
import type { AppearancePrefs } from '../../../shared/settings'

const solidSurfaceQuery = '(prefers-reduced-transparency: reduce), (forced-colors: active)'

export function useLiquidGlass<T extends HTMLElement>(mode?: AppearancePrefs['glass'], refract = true, dispersion = 0) {
  const preference = useStore(settingsStore, state => state.settings?.appearance?.glass ?? 'off')
  const glass = mode ?? preference
  const ref = useCallback((element: T | null) => {
    if (!element || glass !== 'ultra' || !refract || typeof globalThis.CSS?.supports !== 'function') return

    const solidSurface = window.matchMedia?.(solidSurfaceQuery)
    let lens: ReturnType<typeof attachLiquidLens> = null
    const syncLens = () => {
      lens?.destroy()
      lens = solidSurface?.matches ? null : attachLiquidLens(element, {
        blur: 4,
        dispersion,
        strength: 0.92,
        respectReducedTransparency: true,
      })
    }
    syncLens()
    solidSurface?.addEventListener('change', syncLens)
    return () => {
      solidSurface?.removeEventListener('change', syncLens)
      lens?.destroy()
    }
  }, [glass, refract, dispersion])
  return { glass, ref }
}

export function GlassBackdrop({ mode, refract = true }: { mode?: AppearancePrefs['glass']; refract?: boolean }) {
  const { glass, ref } = useLiquidGlass<HTMLSpanElement>(mode, refract, 0.2)
  if (glass === 'off') return null
  return <span ref={ref} className="nola-glass-backdrop" data-glass={glass} aria-hidden="true" />
}
