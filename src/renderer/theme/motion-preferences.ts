import { useSyncExternalStore } from 'react'
import { settingsStore } from '@/store/settingsStore'

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

const systemPreference = typeof window === 'undefined' ? undefined : window.matchMedia?.(REDUCED_MOTION_QUERY)

export function prefersReducedMotion(): boolean {
  return !!(settingsStore.getState().settings?.appearance?.reduceMotion || systemPreference?.matches)
}

function subscribe(listener: () => void): () => void {
  systemPreference?.addEventListener('change', listener)
  const unsubscribe = settingsStore.subscribe(listener)
  return () => {
    systemPreference?.removeEventListener('change', listener)
    unsubscribe()
  }
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false)
}
