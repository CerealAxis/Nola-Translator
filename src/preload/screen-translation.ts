import type { DesktopIpc } from '../tauri/ipc'
import type { ScreenTranslationBridge, ScreenSnapshot } from '../shared/screen-translation'

export function createScreenPreload(ipc: DesktopIpc): ScreenTranslationBridge {
  return {
    snapshot: () => ipc.invoke('screen:snapshot'),
    sources: () => ipc.invoke('screen:sources'),
    command: command => ipc.invoke('screen:command', command),
    windowBootstrap: () => ipc.invoke('screen:bootstrap'),
    onChanged: callback => {
      const listener = (_event: unknown, snapshot: ScreenSnapshot) => callback(snapshot)
      ipc.on('screen:changed', listener)
      return () => { ipc.removeListener('screen:changed', listener) }
    },
  }
}
