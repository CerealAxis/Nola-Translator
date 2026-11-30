import { attachLiquidLens } from '@liquefy-ui/core'
import { useEffect, useRef } from 'react'
import { stores, useStore } from '@/store'

export function GlassBackdrop() {
  const glass = useStore(stores.settings, state => state.settings?.appearance.glass ?? 'off')
  const layer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!layer.current || glass === 'off') return
    const lens = attachLiquidLens(layer.current, {
      blur: glass === 'ultra' ? 5 : 9,
      dispersion: glass === 'ultra' ? 0.42 : 0,
      strength: glass === 'ultra' ? 0.92 : 0.58,
      respectReducedTransparency: true,
    })
    return () => lens?.destroy()
  }, [glass])

  if (glass === 'off') return null
  return <div ref={layer} className="nola-glass-backdrop" aria-hidden="true" />
}
