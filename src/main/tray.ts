import { sharingLabels } from '../shared/sharing-labels'
import { app, Menu, nativeImage, Tray, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import type { AppSettings } from '../shared/settings'
import type { FeatureActivitySnapshot } from '../shared/feature-activity'
import { resolveUiLanguage } from '../shared/languages'
import { desktopDictionaries } from '../shared/i18n/desktop'
import { appNameForLanguage } from '../shared/window-titles'

export interface NolaTrayOptions {
  getSettings(): AppSettings
  getActivity(): FeatureActivitySnapshot
  show(): void
  stop(): Promise<void>
  quit(): void
  sharing?: { active(): boolean; stop(): void }
  screenTranslation?: {
    status(): string
    open(): void
    pause(): Promise<void>
    resume(): Promise<void>
    stop(): Promise<void>
  }
}

export class NolaTray {
  private tray: Tray | null = null
  constructor(private readonly options: NolaTrayOptions) {}
  private language() { return resolveUiLanguage(this.options.getSettings().uiLanguage, app.getLocale()) }
  private dictionary() {
    const dictionary = desktopDictionaries[this.language()]
    return { ...dictionary.gateway, meeting: dictionary.meeting.title, 'screen-translation': dictionary.screen.title,
      'game-translation': dictionary.suite.gameTitle, 'comic-translation': dictionary.suite.comicTitle, screen: dictionary.screen }
  }
  async initialize(): Promise<void> {
    // Use a bundled image instead of relying on Windows shell extraction or its icon cache.
    const iconPath = app.isPackaged ? join(process.resourcesPath, 'tray.png') : join(app.getAppPath(), 'build/tray.png')
    const icon = nativeImage.createFromPath(iconPath)
    if (icon.isEmpty()) throw new Error(`Tray icon could not be loaded: ${iconPath}`)
    this.tray = new Tray(icon.resize({ width: 32, height: 32 }))
    this.tray.on('double-click', () => this.options.show())
    this.refresh()
  }
  refresh(): void {
    const t = this.dictionary()
    // The tooltip follows the interface language, like the window titles do.
    this.tray?.setToolTip(appNameForLanguage(this.language()))
    const activity = this.options.getActivity()
    this.tray?.setContextMenu(Menu.buildFromTemplate([
      { label: t.trayOpen, click: () => this.options.show() },
      ...(this.options.sharing?.active() ? [{
        label: sharingLabels(this.language()).stop, click: () => this.options.sharing?.stop(),
      }] : []),
      ...(this.options.screenTranslation ? [
        { label: t.screen.title, click: () => this.options.screenTranslation!.open() },
        ...(['running', 'waiting', 'paused'].includes(this.options.screenTranslation.status()) ? [
          { label: this.options.screenTranslation.status() === 'paused' ? t.screen.resume : t.screen.pause,
            click: () => { const control = this.options.screenTranslation!; void (control.status() === 'paused' ? control.resume() : control.pause()).catch(error => console.error('screen translation control failed', error)) } },
          { label: t.screen.stop, click: () => { void this.options.screenTranslation!.stop().catch(error => console.error('screen translation stop failed', error)) } },
        ] : []),
      ] : []),
      { type: 'separator' },
      ...((activity.activities?.length ? activity.activities : activity.owner ? [{ owner: activity.owner, phase: activity.phase }] : []).map(item => ({ label: `${t[item.owner]} · ${t[item.phase === 'idle' ? 'stopped' : item.phase]}`, enabled: false }))),
      ...(!activity.owner ? [{ label: t.trayIdle, enabled: false }] : []),
      { label: t.trayStop, enabled: !!activity.owner && activity.phase !== 'stopping', click: () => { void this.options.stop().catch(error => console.error('tray stop failed', error)) } },
      { type: 'separator' },
      { label: t.trayExit, click: () => this.options.quit() },
    ]))
  }
  activityChanged(): void { this.refresh() }
  dispose(): void {
    this.tray?.destroy()
    this.tray = null
  }
}
