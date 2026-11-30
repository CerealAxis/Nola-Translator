import { BROWSER_HOST_NAME, browserAppearanceSchema } from '../../src/shared/browser'
import { createBridge } from './bridge'
import { DESKTOP_APPEARANCE_KEY } from './preferences'

export function setupAppearanceSync(): void {
  let bridge: ReturnType<typeof createBridge> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let revision = 0

  function disconnect() {
    clearTimeout(retry)
    retry = undefined
    const previous = bridge
    bridge = undefined
    previous?.close()
  }

  function connect() {
    const current = createBridge('nola-appearance', () => chrome.runtime.connectNative(BROWSER_HOST_NAME), 'background')
    bridge = current
    const reconnect = () => {
      if (bridge !== current) return
      disconnect()
      const delay = Math.min(1000 * 2 ** failures, 16_000)
      failures = Math.min(failures + 1, 4)
      retry = setTimeout(refresh, delay)
    }
    current.subscribe(response => {
      if (bridge !== current) return
      if (response.type === 'error' && response.id === '*') {
        reconnect()
      } else if (response.type === 'appearanceChanged') {
        const appearance = browserAppearanceSchema.safeParse(response.appearance)
        if (appearance.success) {
          failures = 0
          void chrome.storage.local.set({ [DESKTOP_APPEARANCE_KEY]: appearance.data }).catch(() => undefined)
        }
      }
    })
    const browser = navigator.userAgent.includes('Firefox/') ? 'firefox' : navigator.userAgent.includes('Edg/') ? 'edge' : 'chrome'
    void current.request({ type: 'hello', browser }).then(value => {
      if (!value || !('features' in value) || !value.features?.desktopAppearanceV1) {
        reconnect()
        return
      }
      if (bridge === current) return current.request({ type: 'subscribeAppearance' })
    }).catch(reconnect)
  }

  function refresh() {
    const requested = ++revision
    void chrome.storage.local.get(['themeSource']).then(({ themeSource }) => {
      if (requested !== revision) return
      if (themeSource === 'desktop') {
        if (!bridge) connect()
      } else {
        disconnect()
        failures = 0
      }
    }).catch(() => undefined)
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.themeSource) {
      // Stop accepting desktop messages as soon as the user switches back to local.
      if (changes.themeSource.newValue !== 'desktop') disconnect()
      refresh()
    }
  })
  refresh()
}
