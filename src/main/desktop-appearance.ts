import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { DESKTOP_APPEARANCE_BOOT, SYSTEM_TEXT_SCALE_CHANGED } from '../shared/bridge'
import { desktopAppearanceData, desktopAppearanceVariables, type DesktopAppearanceBoot } from '../shared/desktop-appearance'
import type { AppSettings } from '../shared/settings'

const run = promisify(execFile)
let readAppearanceBoot: (() => DesktopAppearanceBoot) | undefined
let systemTextScale = 100

export const getSystemTextScale = (): number => systemTextScale

ipcMain.on(DESKTOP_APPEARANCE_BOOT, event => {
  event.returnValue = readAppearanceBoot?.() ?? null
})

async function readSystemTextScale(): Promise<number> {
  if (process.platform !== 'win32') return 100
  const registry = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
  try {
    const { stdout } = await run(registry, ['query', 'HKCU\\Software\\Microsoft\\Accessibility', '/v', 'TextScaleFactor'], {
      windowsHide: true,
      timeout: 1500,
    })
    const factor = Number(stdout.match(/REG_DWORD\s+(0x[\da-f]+)/i)?.[1])
    return factor >= 100 && factor <= 225 ? factor : 100
  } catch {
    return 100
  }
}

export async function registerDesktopAppearance(getSettings: () => AppSettings, onSystemScaleChanged: () => void): Promise<void> {
  systemTextScale = await readSystemTextScale()
  readAppearanceBoot = () => {
    const { theme, appearance } = getSettings()
    const mode = theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : theme
    return {
      theme, systemTextScale, variables: desktopAppearanceVariables(appearance, systemTextScale, mode), data: desktopAppearanceData(appearance),
    }
  }
  if (process.platform !== 'win32') return
  let query: Promise<void> | null = null
  app.on('browser-window-focus', () => {
    query ??= readSystemTextScale().then(next => {
      if (next === systemTextScale) return
      systemTextScale = next
      onSystemScaleChanged()
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(SYSTEM_TEXT_SCALE_CHANGED, next)
      }
    }).finally(() => { query = null })
  })
}
