import { loggedHandle } from './logged-ipc'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RuntimeManager } from './runtime-manager'
import { isRuntimeKind, type RuntimeKind } from '../shared/compute'
import type { EngineProcess } from './engine-process'
import { resolveDataRoot } from './data-root'
import { desktopText } from '../shared/i18n/desktop'
import { resolveUiLanguage } from '../shared/languages'
import type { UiLanguage, UiLanguagePreference } from '../shared/languages'

/** Mirrors `app-ipc.ts`: native dialogs follow the persisted interface language before React mounts. */
async function dialogLanguage(): Promise<UiLanguage> {
  let preference: UiLanguagePreference = 'auto'
  try {
    const raw = JSON.parse(await readFile(join(resolveDataRoot(), 'settings.json'), 'utf8')) as { uiLanguage?: unknown }
    if (typeof raw.uiLanguage === 'string' && ['auto', 'zh-CN', 'zh-TW', 'zh-HK', 'ko', 'ja', 'en'].includes(raw.uiLanguage)) {
      preference = raw.uiLanguage as UiLanguagePreference
    }
  } catch {
    // A missing or unreadable settings file falls back to the system locale.
  }
  return resolveUiLanguage(preference, app.getLocale())
}

/** Python import and DLL paths are fixed at launch; a changed selection needs a new child. */
export async function recheckRuntimeEnvironment(manager: Pick<RuntimeManager, 'recheck' | 'selectedDirectories'>,
  engine: Pick<EngineProcess, 'currentState' | 'stop' | 'start'>, components?: readonly RuntimeKind[]) {
  const previous = JSON.stringify(manager.selectedDirectories())
  await manager.recheck(components)
  const directories = manager.selectedDirectories()
  if (JSON.stringify(directories) !== previous || engine.currentState !== 'ready') {
    await engine.stop()
    await engine.start()
  }
  return directories
}

export function registerRuntimeIpc(manager: RuntimeManager, window: () => BrowserWindow | null,
  prepare: (components?: readonly RuntimeKind[]) => Promise<void>, isSessionBusy: () => boolean,
  whenRuntimeReady: () => Promise<void> = async () => {},
  install: (id: string, repair: boolean) => Promise<void> = (id, repair) => manager.install(id, repair),
  uninstall: (kind: RuntimeKind) => Promise<void> = kind => manager.uninstall(kind)): () => void {
  const channels = ['runtime:list', 'runtime:install', 'runtime:import', 'runtime:cancel', 'runtime:prepare', 'runtime:settings', 'runtime:uninstall']
  loggedHandle(channels[5], (_event, component: unknown) => {
    if (component !== 'engine' && component !== 'llama' && component !== 'crisp') throw new Error('INVALID_ARGUMENT')
    const main = window()
    if (!main) return
    if (main.isMinimized()) main.restore()
    main.show(); main.focus()
    main.webContents.send('app:appearance-requested', component === 'engine' ? 'torch' : component === 'crisp' ? 'crisp' : 'llama')
  })
  loggedHandle(channels[0], async () => { await whenRuntimeReady(); return manager.snapshot() })
  loggedHandle(channels[1], async (_event, id: unknown, repair: unknown) => {
    await whenRuntimeReady()
    if (isSessionBusy()) throw new Error('sessionAlreadyRunning')
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) throw new Error('INVALID_ARGUMENT')
    if (repair !== undefined && typeof repair !== 'boolean') throw new Error('INVALID_ARGUMENT')
    return install(id, repair === true)
  })
  loggedHandle(channels[6], async (_event, kind: unknown) => {
    await whenRuntimeReady()
    if (isSessionBusy()) throw new Error('sessionAlreadyRunning')
    if (!isRuntimeKind(kind)) throw new Error('INVALID_ARGUMENT')
    return uninstall(kind)
  })
  loggedHandle(channels[2], async () => {
    await whenRuntimeReady()
    if (isSessionBusy()) throw new Error('sessionAlreadyRunning')
    const parent = window()
    if (!parent) return false
    const result = await dialog.showOpenDialog(parent, {
      title: desktopText(await dialogLanguage(), 'runtime.importPackageTitle'), properties: ['openFile'], filters: [{ name: 'Runtime package / dependency wheel', extensions: ['zip', 'whl'] }],
    })
    if (result.canceled || !result.filePaths[0]) return false
    await manager.importArchive(result.filePaths[0])
    return true
  })
  loggedHandle(channels[3], () => manager.cancel())
  loggedHandle(channels[4], async (_event, requested: unknown) => {
    await whenRuntimeReady()
    if (requested !== undefined && (!Array.isArray(requested) || requested.some(kind => !isRuntimeKind(kind)))) {
      throw new Error('INVALID_ARGUMENT')
    }
    await prepare(requested as RuntimeKind[] | undefined)
    return manager.snapshot()
  })
  return () => { manager.cancel(); for (const channel of channels) ipcMain.removeHandler(channel) }
}
