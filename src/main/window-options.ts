import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, screen } from 'electron'

import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'

import type { AppSettings } from '../shared/settings'

/** Window objects can outlive a crashed or detached renderer frame. */
export function sendToRenderer(window: BrowserWindow, channel: string, ...args: unknown[]): boolean {
  try {
    if (window.isDestroyed()) return false
    const contents = window.webContents
    if (contents.isDestroyed() || contents.isCrashed()) return false
    const frame = contents.mainFrame
    if (frame.detached || frame.isDestroyed()) return false
    frame.send(channel, ...args)
    return true
  } catch (error) {
    if (/Render frame was disposed|Render frame was destroyed|Object has been destroyed/.test(String(error))) return false
    throw error
  }
}

/** Match renderer documents, never the shared null origin of arbitrary file URLs. */
export function isTrustedRendererUrl(raw: string, mainDirectory: string, rendererUrl = process.env.ELECTRON_RENDERER_URL): boolean {
  try {
    const url = new URL(raw)
    if (rendererUrl) {
      const base = new URL(rendererUrl)
      if (url.origin === base.origin && url.pathname === base.pathname) return true
    }
    return ['index.html', 'performance-monitor.html', 'screen.html'].some(entry => {
      const expected = rendererUrl ? new URL(entry, rendererUrl) : pathToFileURL(join(mainDirectory, '../renderer', entry))
      return url.origin === expected.origin && url.protocol === expected.protocol && url.host === expected.host && url.pathname === expected.pathname
    })
  } catch { return false }
}

/** Copy controls need sanitized writes; clipboard reads and non-audio capture stay denied. */
export function isAllowedRendererPermission(permission: string, trustedMainFrame: boolean, mediaTypes: readonly string[] = []): boolean {
  return trustedMainFrame && (permission === 'clipboard-sanitized-write'
    || permission === 'speaker-selection'
    || permission === 'media' && mediaTypes.length > 0 && mediaTypes.every(type => type === 'audio'))
}

/** Matches the light/dark surfaces the renderer paints, so the window never shows a bare white frame before the page draws. */
const SURFACE = { light: '#F2F7FF', dark: '#101A2D' } as const

export function resolvePreloadPath(mainDirectory: string): string {
  return join(mainDirectory, '../preload/index.cjs')
}

/**
 * `electron-vite` bundles the main process to `out/main/index.js`, so the project root that
 * holds `build/icon.ico` is two levels up from the directory handed in here.
 *
 * Packaged builds place the same icon in the resources directory as an extra resource.
 */
export function resolveWindowIconPath(mainDirectory: string): string | undefined {
  const name = process.platform === 'win32' ? 'icon.ico' : 'tray.png'
  const icon = app.isPackaged
    ? join(process.resourcesPath, name)
    : join(mainDirectory, '..', '..', 'build', name)
  return existsSync(icon) ? icon : undefined
}

export function createMainWindowOptions(
  preload: string,
  theme: AppSettings['theme'] = 'system',
  // Passed in rather than read from `__dirname`: only `src/main/index.ts` runs as the real
  // CommonJS bundle, and the unit tests load this module through Vite, which substitutes its own
  // `__dirname`.
  mainDirectory?: string
): BrowserWindowConstructorOptions {
  const icon = mainDirectory ? resolveWindowIconPath(mainDirectory) : undefined
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(1180, Math.floor(area.width * 0.9))
  const height = Math.min(780, Math.floor(area.height * 0.9))
  return {
    width, height, center: true,
    minWidth: Math.min(760, width),
    minHeight: Math.min(560, height),
    resizable: true,
    show: false,
    autoHideMenuBar: true,
    ...(icon ? { icon } : {}),
    // Only a definite preference can pick a colour; 'system' has to wait for the renderer to
    // resolve it, and guessing light here is exactly the white flash this is meant to avoid.
    backgroundColor: theme === 'light' || theme === 'dark' ? SURFACE[theme] : '#00000000',
    backgroundMaterial: 'mica',
    titleBarStyle: 'hidden',
    ...(process.platform !== 'linux' ? {} : {
      titleBarOverlay: {
        color: '#00000000',
        symbolColor: '#1f1f1f',
        height: 48
      }
    }),
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  }
}
