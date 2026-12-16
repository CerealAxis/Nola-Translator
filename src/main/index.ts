import { ComicTranslation } from './comic'
import { translateComicPage } from './comic-model'
import { WordRulesStore } from './word-rules-store'
import { wordRuleMutationSchema, wordRuleTestSchema, resolveWordRules, realtimeWordRulesSnapshot, protectTranslation } from '../shared/word-rules'
import { FeatureActivity, type FeatureLease } from './feature-activity'
import { ModelGateway } from './model-gateway'
import { createTtsRuntime, type TtsRuntime } from './tts/tts-runtime'
import { registerVoiceLibraryIpc } from './tts/voice-library-ipc'
import { synthesisVoiceRef } from '../shared/tts/settings-migration'
import { migrateLegacyVoice } from '../shared/tts/migration'
import { NolaTray } from './tray'
import { ScreenTranslation } from './screen-translation'
import { screenConfigSchema, screenTranslationModel } from '../shared/screen-translation'
import { GlossaryStore, realtimeGlossarySnapshot } from './glossary-store'
import { TextProcessing } from './text-processing'
import { textProcessingErrorKey } from '../shared/text-processing'
import { desktopText } from '../shared/i18n/desktop'
import { DesktopDataManager } from './desktop-data'
import { getSystemTextScale, registerDesktopAppearance } from './desktop-appearance'
import { drainLoggedIpc } from './logged-ipc'
import { registerDesktopDataIpc } from './desktop-data-ipc'
import { isManagedComicVisualResource } from '../shared/comic-resources'
import { GameTranslation } from './game-translation'
import { GameUnity } from './game-unity'
import { unityConnectionSchema, unityControlSchema, unityPathSchema } from '../shared/game-unity'
import { inspectUnityDirectory } from './game-unity-directory'
import { diagnoseGameFailure } from './game-diagnostics'
import { glossaryMutationSchema, glossaryTestSchema } from '../shared/glossary'
import { resolveGlossaryTerms } from '../shared/glossary-match'
import { printDocumentText } from './document-pdf'
import { defaultDesktopS2s, directSpeechSlot } from '../shared/live-translation'
import { powerMonitor } from 'electron'
import { CaptionSharingServer } from './caption-sharing'
import { ObsCaptionsServer } from './obs-captions'
import { configureIpcSenderValidation, loggedHandle } from './logged-ipc'
import { modelEngines, supportsSelectedEngine, translationRuntimeKind, type TranslationRuntimeKind } from '../shared/model-engines'
import { INDEX_TRANSLATE_MODEL_IDS } from '../shared/index-translate'
import { registerWorkbench } from './workbench'
import { windowTitleForUrl } from '../shared/window-titles'
import { resolveUiLanguage } from '../shared/languages'
import { AgentWorkspace } from './agent-workspace'
import { customCredentialSlot, customModelsOf } from '../shared/custom-models'
import { captureMainConsole, initializeSessionLog, logActivityTotals, logDiagnostic, relocateSessionLogs } from './session-log'
import { resolveDeviceIntent } from '../shared/device-selection'
import { join, normalize } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { existsSync, mkdirSync } from 'node:fs'

import { releaseVirtualCable } from './virtual-cable-installer'
import { app, BrowserWindow, dialog, ipcMain, safeStorage, screen, session, shell, type IpcMainInvokeEvent } from 'electron'

import type { AppSettings, CredentialProvider, OverlaySettings } from '../shared/settings'
import { DEFAULT_APPEARANCE, defaultRealtimeS2s, MIMO_TTS_BINDING, NO_TRANSLATION_LANGUAGE, REALTIME_S2S_MODELS } from '../shared/settings'
import { z } from 'zod'
import { followGatewayBinding, isModelEnabled } from '../shared/model-policy'
import { gatewayConcurrency, bindingIsLocal, needsPreloadedModel, normalizeModelBinding, resolveSessionModelBindings } from '../shared/model-gateway'
import { meetingAudioIssue, meetingModeSettingsSchema } from '../shared/meeting-mode'
import { audioSourceSchema } from '../shared/schemas'
import type { SessionConfig } from '../shared/contracts'
import type { MainErrorNotification } from '../shared/bridge'
import { randomUUID, createHash } from 'node:crypto'
import { handleMeetingAudio, MEETING_AUDIO_SCHEME, registerMeetingAudioScheme } from './audio-protocol'
import { listRecentReleases } from './github-updates'
import { registerAppIpc, resetOverlayLock } from './app-ipc'
import { createEngineLaunchSpec, EngineProcess } from './engine-process'
import { BackendSupervisor, backendLaunchSpec } from './backend-supervisor'
import { BackendSession, mapBrowserSessionConfig, mapSessionConfig, type BackendSessionConfig } from './backend-session'
import { PerformanceMonitorWindow } from './performance-monitor-window'
import { gatewayPerformanceSnapshot } from './gateway-performance'
import { BackendScreenOcr, backendAsrHeaders, backendMtHeaders, backendCloudAsr, backendCloudMt, gatewayMtBackup, inferBackendModel, inferBackendMt, prepareCloudMtConnection, openBackendAsrStream, openBackendLanguageModel, backendGatewayControl, backendGatewayInstances, probeBackendS2s, type OpenPlanTranslation } from './backend-direct-model'
import { createGatewayLanguageModel, generateGatewayText } from './gateway-language-model'
import { LlmTranslationRelay } from './llm-translation-relay'
import { ChatGptPlan } from './chatgpt-plan'
import { NolaAccount } from './nola-account'
import { nolaAccountAction } from '../shared/nola-account'
import { CHATGPT_PLAN_SERVICE, chatGptPlanRequest } from '../shared/chatgpt-plan'
import { cloudModelError, cloudModelProbeError, fetchCloudChatModels, probeCloudLanguageModel } from './cloud-model-tools'
import { cloudModelListRequestSchema, cloudModelProbeRequestSchema } from '../shared/cloud-model-tools'
import { astrBotSpeechPresetForBinding } from '../shared/astrbot-speech-presets'
import { ALIYUN_S2S_SPEECH_LANGUAGES, fallbackTranslationFieldsOf, recognitionFieldsOf, remoteSourceLanguages, translationOptionsFor } from '../shared/cloud-config'
import { aliyunConnectionReady } from '../shared/cloud-models'
import { clearDataRootPointer, clearPendingDataMigration, defaultDataRoot, fallbackDataRoot, legacyDefaultDataRoot, readDataRootPointer, readPendingDataMigration, resolveDataRoot, setSessionDataRoot, writeDataRootPointer, writePendingDataMigration } from './data-root'
import { freeBytesForDirectory } from './disk-usage'
import { dataRootEntries, migrateDataRoot, planDataRootMigration } from './data-migration'
import { MeetingStore } from './meeting-store'
import {
  cleanupStorageCaches, clearIdleCache, modelStorageEnvironment, pruneManagedCache, recoverLegacyCacheJournal,
} from './model-storage'
import { registerEngineIpc } from './ipc'
import { SessionController } from './session-controller'
import { MeetingMode, MeetingModeError } from './meeting-mode'
import { BrowserConnection, browserTextModel } from './browser-connection'
import { BrowserIntegrations } from './browser-integrations'
import { RuntimeManager } from './runtime-manager'
import { registerRuntimeIpc, recheckRuntimeEnvironment } from './runtime-ipc'
import { OfflineManager } from './offline-manager'
import { registerOfflineIpc } from './offline-ipc'
import { runOfflineModelWorker } from './offline-worker'
import { SettingsStore } from './settings-store'
import { SecureCredentialStore } from './secure-store'
import { createMainWindowOptions, isAllowedRendererPermission, isTrustedRendererUrl, resolvePreloadPath, resolveWindowIconPath, sendToRenderer } from './window-options'
import { computeOverlayBounds, createOverlayWindowOptions, suppressSystemMenuOnRightClick } from './windows'
import { prepareOverlayMenu } from './overlay-menu'
import { isMainlandChina, resolveModelNetwork } from './network-region'

const sameDirectory = (left: string, right: string): boolean =>
  process.platform === 'win32'
    ? left.replace(/[\\/]+$/, '').toLowerCase() === right.replace(/[\\/]+$/, '').toLowerCase()
    : left.replace(/\/+$/, '') === right.replace(/\/+$/, '')

let mainWindow: BrowserWindow | null = null
let migrationWindow: BrowserWindow | null = null
let migrationProgress = -1
let overlayWindow: BrowserWindow | null = null
let overlayToastWindow: BrowserWindow | null = null
let overlayToastTimer: NodeJS.Timeout | null = null
const pendingOverlayToasts: MainErrorNotification[] = []
let overlayToastReady = false
let engine: EngineProcess | null = null
let backend: BackendSupervisor | null = null
let backendInitialization: Promise<void> | null = null
let disposeIpc: (() => void) | null = null
let disposeAppIpc: (() => void) | null = null
let disposeRuntimeIpc: (() => void) | null = null
let disposeOfflineIpc: (() => Promise<void>) | null = null
let quitting = false
let desktopData: DesktopDataManager | undefined
let disposeDesktopDataIpc: (() => void) | undefined
let flushDesktopData: (() => Promise<void>) | undefined
let browserConnection: BrowserConnection | null = null
let tray: NolaTray | null = null
let gateway: ModelGateway | null = null
let ttsRuntime: TtsRuntime | undefined
const llmTranslationRelay = new LlmTranslationRelay()
let stopWorkbench: (() => Promise<void>) | null = null
let stopSessions: (() => Promise<void>) | null = null
let screenTranslation: ScreenTranslation | null = null
let comicQuitPending = false
let comicQuitFlushed = false
let comicTranslation: ComicTranslation | null = null
let gameTranslation: GameTranslation | null = null
let gameUnity: GameUnity | null = null
let screenOcr: BackendScreenOcr | undefined
let closeBehavior: () => AppSettings['closeBehavior'] = () => 'tray'
let requestQuit: () => void = () => app.quit()
const activity = new FeatureActivity(snapshot => {
  for (const window of BrowserWindow.getAllWindows()) sendToRenderer(window, 'feature-activity:changed', snapshot)
  tray?.activityChanged()
})
function assertFeatureSender(event: IpcMainInvokeEvent, mainOnly = false): void {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window || window.isDestroyed() || event.senderFrame !== event.sender.mainFrame) throw new Error('Access denied')
  if (mainOnly ? window !== mainWindow : ![mainWindow, overlayWindow].includes(window)) throw new Error('Access denied')
  if (!isTrustedRendererUrl(event.sender.getURL(), __dirname)) throw new Error('Access denied')
}
function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createMainWindow({ theme, onboardingStatus, uiLanguage }: AppSettings): void {
  const preload = resolvePreloadPath(__dirname)
  const window = new BrowserWindow({
    ...createMainWindowOptions(preload, theme, __dirname),
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 12, y: 17 } } : {}),
  })
  mainWindow = window
  window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) comicTranslation?.rendererUnavailable()
  })
  let recoveryOpen = false
  const showRendererRecovery = async () => {
    if (quitting || recoveryOpen || window.isDestroyed() || !window.isVisible() || !window.webContents.isCrashed()) return
    recoveryOpen = true
    try {
      const language = resolveUiLanguage(uiLanguage, app.getLocale())
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning',
        message: desktopText(language, 'errors.pageCrashed'),
        buttons: [desktopText(language, 'errors.pageCrashedAction'), desktopText(language, 'common.close')],
        defaultId: 0,
        cancelId: 1,
      })
      if (window.isDestroyed() || !window.webContents.isCrashed()) return
      if (response === 0) window.webContents.reload()
      else window.hide()
    } finally {
      recoveryOpen = false
    }
  }
  const offerRendererRecovery = () => {
    void showRendererRecovery().catch(error => logDiagnostic('app.renderer-recovery.failed', { error }))
  }
  window.webContents.on('render-process-gone', () => {
    comicTranslation?.rendererUnavailable()
    offerRendererRecovery()
  })
  window.on('show', offerRendererRecovery)
  window.webContents.on('destroyed', () => comicTranslation?.rendererUnavailable())

  window.once('ready-to-show', () => {
    window.show()
  })
  window.on('close', event => {
    if (quitting && desktopData?.pending) { event.preventDefault(); return }
    if (quitting) return
    event.preventDefault()
    if (closeBehavior() === 'quit') requestQuit()
    else window.hide()
  })
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  const hash = onboardingStatus === 'pending' ? '/onboarding' : undefined
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    url.searchParams.set('theme', theme)
    if (hash) url.hash = hash
    void window.loadURL(url.toString())
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'), { query: { theme }, hash })
  }
}

/** Paint the migration dialog before walking or copying data; no stores exist at this point. */
async function showDataMigrationWindow(): Promise<void> {
  const window = new BrowserWindow({
    ...createMainWindowOptions(resolvePreloadPath(__dirname), 'system', __dirname),
    width: 520, height: 200, minWidth: 520, minHeight: 200,
    resizable: false, maximizable: false, minimizable: false, closable: false,
    frame: false, backgroundMaterial: 'none',
  })
  migrationWindow = window
  migrationProgress = -1
  const painted = new Promise<void>(resolve => window.once('ready-to-show', () => resolve()))
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    url.searchParams.set('migration', '1')
    await window.loadURL(url.toString())
  } else {
    await window.loadFile(join(__dirname, '../renderer/index.html'), { query: { migration: '1' } })
  }
  await painted
  window.show()
}

function publishMigrationProgress(percent: number): void {
  // Keep thousands of small files from flooding the startup renderer with IPC messages.
  const next = Math.max(0, Math.min(100, Math.floor(percent)))
  if (next === migrationProgress) return
  migrationProgress = next
  if (migrationWindow && !migrationWindow.isDestroyed()) {
    migrationWindow.webContents.send('app:data-migration-progress', next)
  }
}

function createOverlayWindow(theme: AppSettings['theme'], overlay: OverlaySettings): void {
  const preload = resolvePreloadPath(__dirname)
  const display = screen.getPrimaryDisplay()
  // The whole overlay settings object comes in, not just the theme: the minimum height is
  // derived from the caption font sizes, so a previously saved large font would otherwise
  // start out in a window too short to render it.
  const window = new BrowserWindow(
    { ...createOverlayWindowOptions(preload, display.workArea.width, overlay, display.workArea.height), icon: resolveWindowIconPath(__dirname) },
  )
  overlayWindow = window
  window.webContents.once('did-finish-load', () => {
    if (!window.isDestroyed()) prepareOverlayMenu(window, theme)
  })
  suppressSystemMenuOnRightClick(window)
  window.setAlwaysOnTop(overlay.alwaysOnTop, 'screen-saver')
  window.setFocusable(true)
  window.setBounds(computeOverlayBounds('bottom', display.workArea, window.getBounds()))
  const publishVisibility = (): void => {
    if (quitting) return
    const visible = !window.isDestroyed() && window.isVisible() && !window.isMinimized()
    for (const target of BrowserWindow.getAllWindows()) {
      if (target !== window) sendToRenderer(target, 'overlay:visibility-changed', visible)
    }
  }
  window.on('show', publishVisibility)
  window.on('hide', publishVisibility)
  window.on('minimize', publishVisibility)
  window.on('restore', publishVisibility)
  // The lock belongs to the window that carried it, so a rebuilt one starts unlocked; the reset
  // also re-applies the window flags through `applyOverlay` instead of leaving them stale.
  resetOverlayLock()
  window.on('closed', () => {
    if (overlayWindow === window) overlayWindow = null
    publishVisibility()
  })
  window.webContents.on('render-process-gone', () => {
    if (!window.isDestroyed()) window.destroy()
  })
  let ready: Promise<void>
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    url.searchParams.set('overlay', '1')
    url.searchParams.set('theme', theme)
    ready = window.loadURL(url.toString())
  } else {
    ready = window.loadFile(join(__dirname, '../renderer/index.html'), { query: { overlay: '1', theme } })
  }
  void ready.catch(error => { if (!window.isDestroyed()) window.destroy(); console.error('overlay load failed', error) })
}

function showOverlayToast(notification: MainErrorNotification, source: BrowserWindow): void {
  const bounds = screen.getDisplayMatching(source.getBounds()).workArea
  const width = 460
  const height = 190
  if (!overlayToastWindow || overlayToastWindow.isDestroyed()) {
    const window = new BrowserWindow({
      x: bounds.x + bounds.width - width - 20, y: bounds.y + bounds.height - height - 20,
      width, height, frame: false, transparent: true, backgroundColor: '#00000000',
      hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false,
      skipTaskbar: true, show: false, focusable: true, alwaysOnTop: true,
      webPreferences: { preload: resolvePreloadPath(__dirname), contextIsolation: true, sandbox: true, nodeIntegration: false },
    })
    overlayToastWindow = window
    overlayToastReady = false
    window.setAlwaysOnTop(true, 'floating')
    window.on('closed', () => { if (overlayToastWindow === window) { overlayToastWindow = null; overlayToastReady = false } })
    window.once('ready-to-show', () => {
      overlayToastReady = true
      if (pendingOverlayToasts.length && !window.isDestroyed()) {
        for (const notification of pendingOverlayToasts.splice(0)) window.webContents.send('app:main-error-notification', notification)
      }
    })
    if (process.env.ELECTRON_RENDERER_URL) {
      const url = new URL(process.env.ELECTRON_RENDERER_URL)
      url.searchParams.set('overlayToast', '1')
      url.searchParams.set('theme', 'system')
      void window.loadURL(url.toString())
    } else {
      void window.loadFile(join(__dirname, '../renderer/index.html'), { query: { overlayToast: '1', theme: 'system' } })
    }
  }
  const window = overlayToastWindow
  if (!window || window.isDestroyed()) return
  window.setBounds({ x: bounds.x + bounds.width - width - 20, y: bounds.y + bounds.height - height - 20, width, height })
  if (!overlayToastReady) pendingOverlayToasts.push(notification)
  else window.webContents.send('app:main-error-notification', notification)
  window.showInactive()
  if (overlayToastTimer) clearTimeout(overlayToastTimer)
  overlayToastTimer = setTimeout(() => {
    if (overlayToastWindow && !overlayToastWindow.isDestroyed()) overlayToastWindow.hide()
    pendingOverlayToasts.length = 0
    overlayToastTimer = null
  }, 13000)
}

// Must run before the app is ready: privileged schemes are frozen afterwards.
registerMeetingAudioScheme()

const isDevLaunch = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL
if (isDevLaunch) {
  // Chromium locks userData before the first window opens.
  const devProfile = join(app.getPath('appData'), 'Nola Translator Dev')
  mkdirSync(devProfile, { recursive: true })
  app.setPath('userData', devProfile)
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  if (isDevLaunch) {
    console.error('[nola dev] The Electron profile is in use. Close the previous Nola dev instance (including its tray icon) and retry npm run dev.')
    app.exit(1)
  } else {
    app.quit()
  }
} else {
  const appId = app.isPackaged ? 'com.nola-translator.app' : 'com.nola-translator.app.dev'
  app.setAppUserModelId(appId)
  // Give the taskbar group a product icon even when the executable is electron.exe.
  app.on('browser-window-created', (_event, window) => {
    if (process.platform !== 'win32') return
    window.setAppDetails({
      appId,
      appIconPath: resolveWindowIconPath(__dirname),
      relaunchCommand: app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${app.getAppPath()}"`,
      relaunchDisplayName: 'Nola Translator',
    })
  })

  app.on('second-instance', () => {
    if (migrationWindow && !migrationWindow.isDestroyed()) { migrationWindow.focus(); return }
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })

  void app.whenReady().then(async () => {
    const trustedContents = (contents: Electron.WebContents | null): boolean => {
      if (!contents || contents.isDestroyed()) return false
      const owner = BrowserWindow.fromWebContents(contents)
      return !!owner && !owner.isDestroyed() && isTrustedRendererUrl(contents.getURL(), __dirname)
    }
    configureIpcSenderValidation(event => {
      if (!trustedContents(event.sender) || event.senderFrame !== event.sender.mainFrame
        || !isTrustedRendererUrl(event.senderFrame.url, __dirname)) throw new Error('Access denied')
    })
    app.on('web-contents-created', (_event, contents) => {
      contents.on('will-navigate', (event, target) => {
        if (!isTrustedRendererUrl(target, __dirname)) event.preventDefault()
      })
      contents.on('will-redirect', (event, target) => {
        if (!isTrustedRendererUrl(target, __dirname)) event.preventDefault()
      })
    })
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(isAllowedRendererPermission(permission,
        trustedContents(contents) && details.isMainFrame && isTrustedRendererUrl(details.requestingUrl, __dirname),
        'mediaTypes' in details ? details.mediaTypes : []))
    })
    session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
      isAllowedRendererPermission(permission,
        trustedContents(contents) && details.isMainFrame && !!details.requestingUrl && isTrustedRendererUrl(details.requestingUrl, __dirname),
        details.mediaType ? [details.mediaType] : []))
    await initializeSessionLog(join(app.getPath('userData'), 'logs'), {
      version: app.getVersion(), electron: process.versions.electron, node: process.versions.node,
      platform: process.platform, architecture: process.arch, systemVersion: process.getSystemVersion(), packaged: app.isPackaged,
    })
    captureMainConsole()
    app.on('web-contents-created', (_event, contents) => {
      contents.on('did-finish-load', () => logDiagnostic('ui.window.loaded', { windowId: contents.id }))
      contents.on('destroyed', () => logDiagnostic('ui.window.closed'))
      contents.on('console-message', details => {
        if (details.level !== 'error' && details.level !== 'warning') return
        logDiagnostic(`renderer.console.${details.level}`, { level: details.level, message: details.message, messageBytes: Buffer.byteLength(details.message), source: details.sourceId, line: details.lineNumber })
      })
      contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
        if (isMainFrame) logDiagnostic('renderer.load-failed', { code, description })
      })
    })
    app.on('child-process-gone', (_event, details) => logDiagnostic('app.child-process-gone', details))
    app.on('render-process-gone', (_event, contents, details) => logDiagnostic('app.renderer-gone', { id: contents.id, ...details }))
    if (process.platform === 'darwin') {
      ipcMain.on('platform:macos-major', event => { event.returnValue = Number(process.getSystemVersion().split('.')[0]) })
    }
    ipcMain.on('diagnostics:ui-activity', (event, activity: unknown) => {
      if (!BrowserWindow.fromWebContents(event.sender) || !activity || typeof activity !== 'object') return
      const item = activity as Record<string, unknown>
      if (item.type !== 'navigation' && item.type !== 'interaction') return
      logDiagnostic(`ui.${item.type}`, { windowId: event.sender.id,
        route: typeof item.route === 'string' ? item.route.slice(0, 120) : '',
        element: typeof item.element === 'string' ? item.element.slice(0, 64) : item.element })
    })
    app.on('will-quit', () => { logActivityTotals(); logDiagnostic('app.quit') })
    const healthTimer = setInterval(() => logDiagnostic('app.health', {
      uptimeSeconds: Math.round(process.uptime()), memory: process.memoryUsage(), cpu: process.getCPUUsage(),
      engineState: engine?.currentState ?? 'not-created', windows: BrowserWindow.getAllWindows().length,
    }), 30_000)
    healthTimer.unref()
    app.once('will-quit', () => clearInterval(healthTimer))
    // Application data and Chromium state use separate roots.
    let dataRoot = resolveDataRoot()
    const hasExistingData = Boolean(readDataRootPointer() || readPendingDataMigration())
      || [dataRoot, legacyDefaultDataRoot()].some(root =>
        root !== null && dataRootEntries(root).some(name => name !== 'logs' && name !== 'cache'))
    for (const root of new Set([dataRoot, legacyDefaultDataRoot(), readPendingDataMigration()?.from])) {
      if (root) await recoverLegacyCacheJournal(root)
    }
    logDiagnostic('app.data-root', { dataRoot })
    // A data-root change runs here, before any store is constructed: this is the one moment the
    // tree has no open handles — the meeting store has not mapped an audio file and
    // `credentials.json` is untouched. A marker names the move; it never carries data itself.
    //
    // Nothing in this step may abort startup. A rejection here would abort the `whenReady`
    // chain before `createMainWindow`, and an app that never opens is a far worse outcome than
    // a data root that did not finish moving.
    //
    // Both sides come out of `normalize` in `data-root.ts`; this only folds case and a trailing
    // separator, so the same folder written two ways cannot look like a move onto itself.
    // Restore data from the affected fixed-location release to the actual installation's Data/.
    // A pending migration must survive retries; user-selected destinations remain authoritative.
    try {
      const legacyRoot = legacyDefaultDataRoot()
      const currentRoot = defaultDataRoot()
      const legacyEntries = legacyRoot === null ? [] : dataRootEntries(legacyRoot)
      const rootIsDefault = readDataRootPointer() === null && sameDirectory(dataRoot, currentRoot)
      const previousMigration = readPendingDataMigration()
      // Retire an interrupted automatic move in the opposite direction from the affected release.
      if (rootIsDefault && previousMigration && sameDirectory(previousMigration.from, currentRoot)) clearPendingDataMigration()
      if (legacyRoot !== null && legacyEntries.length > 0 && rootIsDefault && readPendingDataMigration() === null) {
        writePendingDataMigration(legacyRoot, [])
      }
    } catch (error) {
      console.error('the data root of an older install could not be inspected; the app starts on the current data root', error)
    }
    const pending = readPendingDataMigration()
    if (pending && sameDirectory(pending.from, dataRoot)) {
      // Logged, marker untouched: it is the record of the user's choice, and clearing it here would
      // silently drop a folder the settings page is still showing as the pending destination.
      console.warn('the pending data migration source is already the current data root; nothing to move', dataRoot)
    } else if (pending) {
      let copyCommitted = pending.copied
      /*
       * Measure the target drive first and cancel the whole move when it does not fit. A
       * half-finished copy is the worst state: part of the old root is gone, part of the new one
       * is in place, and the marker still stands, so every later launch retries from the middle.
       * Cancelling is a clean no-op — the app falls back to the old root, intact, and the user
       * re-picks after freeing space. Planning is read-only, so the extra pass is cheap.
       */
      try {
        await showDataMigrationWindow()
        // A failed automatic restoration keeps the old data usable and retries on next launch.
        const legacyRoot = legacyDefaultDataRoot()
        const carryOver = legacyRoot !== null && sameDirectory(pending.from, legacyRoot)
          && sameDirectory(dataRoot, defaultDataRoot())
        const plan = await planDataRootMigration(pending.from, dataRoot, pending.extra)
        const required = pending.copied ? 0 : plan.requiredBytes ?? 0
        const available = freeBytesForDirectory(dataRoot)
        if (available !== undefined && required > available) {
          // Cancelling only has to land the next launch on the directory that still holds the
          // data, so the pointer may only be deleted when the app would resolve back to the old
          // root by itself. A root the pointer used to point at has to be written back instead,
          // or the next launch resolves to an empty directory and the data is orphaned.
          //
          if (carryOver) {
            dataRoot = pending.from
            console.error(
              `the carry-over of the data from ${pending.from} was cancelled: `
              + `${Math.round(required / 1_048_576)} MB are needed on the new drive but only `
              + `${Math.round(available / 1_048_576)} MB are free. The app stays on ${dataRoot} and retries next launch.`,
            )
          } else {
            if (sameDirectory(fallbackDataRoot(), pending.from)) clearDataRootPointer()
            else writeDataRootPointer(pending.from)
            clearPendingDataMigration()
            console.error(
              `the data migration was cancelled: ${Math.round(required / 1_048_576)} MB are needed on the new drive but only `
              + `${Math.round(available / 1_048_576)} MB are free. The app stays on ${pending.from}.`,
            )
          }
        } else {
          // The startup dialog remains visible while models and runtimes move.
          console.log('moving app data to the chosen data root before the window opens', pending.from, '->', dataRoot)
          let report = pending.copied ? null : await migrateDataRoot(pending.from, dataRoot, pending.extra, false, false, publishMigrationProgress)
          const copyCompleted = pending.copied || report?.failed.length === 0
          if (copyCompleted) {
            // Persist this BEFORE deleting anything. A cleanup retry must not restore stale settings
            // or models over files the user has since changed at the destination.
            writePendingDataMigration(pending.from, pending.extra, true)
            copyCommitted = true
            report = await migrateDataRoot(pending.from, dataRoot, pending.extra, true, true, publishMigrationProgress)
          }
          if (!report) throw new Error('Data migration produced no result')
          const bytes = report.requiredBytes ?? 0
          console.log('data root migration finished', {
            copied: report.copied.length, skipped: report.skipped.length,
            failed: report.failed.length, removed: report.removed.length,
            bytes, megabytes: Math.round(bytes / 1_048_576),
          })
          // The marker is cleared only when nothing failed. A cleared marker is what strands a
          // failed entry at the old root for good, whereas leaving it costs one more launch's
          // idempotent pass.
          if (report.failed.length === 0) clearPendingDataMigration()
          else {
            // Copy failures retain the entire source. Removal failures already have a full copy.
            if (carryOver && !copyCompleted) dataRoot = pending.from
            console.error('the data root migration left entries at the old root; it will be retried on the next launch', report.failed)
          }
        }
      } catch (error) {
        if (!copyCommitted && sameDirectory(pending.from, legacyDefaultDataRoot() ?? '')) dataRoot = pending.from
        console.error('the data root migration could not run; the app starts on the current data root', error)
      } finally {
        if (migrationWindow && !migrationWindow.isDestroyed()) migrationWindow.destroy()
        migrationWindow = null
      }
    }
    setSessionDataRoot(dataRoot)
    logDiagnostic('app.data-root.ready', { dataRoot })
    const settings = new SettingsStore(join(dataRoot, 'settings.json'))
    let initialSettings = await settings.load()
    if (!hasExistingData && initialSettings.onboardingStatus === undefined) {
      try {
        initialSettings = await settings.update({ onboardingStatus: 'pending' })
      } catch (error) {
        console.warn('Could not initialize first-run onboarding', error)
      }
    }
    await registerDesktopAppearance(() => settings.current(), () => browserConnection?.publishAppearance())
    relocateSessionLogs(join(dataRoot, 'logs'), initialSettings.storagePolicy.logLaunches)
    app.on('browser-window-created', (_event, window) => {
      const updateTitle = () => { if (!window.isDestroyed()) window.setTitle(windowTitleForUrl(window.webContents.getURL(), resolveUiLanguage(settings.current().uiLanguage, app.getLocale()))) }
      window.webContents.on('page-title-updated', event => { event.preventDefault(); updateTitle() })
      window.webContents.on('did-finish-load', updateTitle)
    })
    const activeModelRoot = initialSettings.modelStoragePath || dataRoot
    const legacyCacheRoot = legacyDefaultDataRoot()
    if (!sameDirectory(activeModelRoot, dataRoot)) await recoverLegacyCacheJournal(activeModelRoot)
    for (const root of new Set([dataRoot, activeModelRoot, legacyCacheRoot])) {
      if (!root) continue
      await cleanupStorageCaches(root, {
        preserveManagedCache: sameDirectory(root, dataRoot) || sameDirectory(root, activeModelRoot),
        preserveDotCache: !app.isPackaged && sameDirectory(normalize(root), normalize(app.getAppPath())),
      }).catch(error => console.warn('storage cache preparation failed', error))
    }
    await pruneManagedCache(dataRoot, activeModelRoot, initialSettings.storagePolicy)
      .catch(error => console.warn('storage cache retention failed', error))
    const meetings = new MeetingStore(join(dataRoot, 'meetings'))
    const encryption = process.platform === 'linux' ? {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend() !== 'basic_text',
      encryptString: (value: string) => safeStorage.encryptString(value),
      decryptString: (value: Buffer) => safeStorage.decryptString(value),
    } : safeStorage
    const credentials = new SecureCredentialStore(join(dataRoot, 'credentials.json'), encryption)
    const chatGptPlan = new ChatGptPlan(new SecureCredentialStore(join(dataRoot, 'chatgpt-plan.json'), encryption), url => shell.openExternal(url))
    const nolaAccount = new NolaAccount(
      new SecureCredentialStore(join(app.getPath('userData'), 'nola-account.json'), encryption),
      url => shell.openExternal(url),
      snapshot => {
        if (mainWindow) sendToRenderer(mainWindow, 'nola-account:changed', snapshot)
      },
    )
    const chatGptPlanPresence = async (provider: CredentialProvider) => {
      const source = settings.current().modelWorkspace?.connections.find(source =>
        source.service === CHATGPT_PLAN_SERVICE && customCredentialSlot(source.id) === provider)
      if (source) return chatGptPlan.handle({ action: 'status', sourceId: source.id })
        .then(result => result.account?.authorized === true, () => false)
    }
    for (const provider of ['google', 'fallback-google', 'microsoft']) {
      await credentials.remove(provider).catch(error => console.error('[credentials] obsolete translator key removal failed', error))
    }
    // A read-only data root must not take the window down with it; the store degrades to empty.
    await meetings.initialize(join(dataRoot, 'history.jsonl')).catch((error) =>
      console.error('meeting storage is unavailable', error),
    )
    handleMeetingAudio(meetings)
    const resourceEnvironment = modelStorageEnvironment(dataRoot, initialSettings.modelStoragePath)
    const pythonBaseDirectory = app.isPackaged ? join(process.resourcesPath, 'engine')
      : join(app.getAppPath(), 'engine', 'dist', 'NolaPythonEngine')
    const llamaExecutable = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
    const devLlamaDirectory = app.isPackaged ? undefined
      : join(app.getAppPath(), 'vendor', existsSync(join(app.getAppPath(), 'vendor', 'llama', llamaExecutable)) ? 'llama'
        : existsSync(join(app.getAppPath(), 'vendor', 'llama-vulkan', llamaExecutable)) ? 'llama-vulkan' : 'llama-cpu')
    const runtimes = new RuntimeManager(join(initialSettings.modelStoragePath || dataRoot, 'runtimes'),
      app.isPackaged ? join(process.resourcesPath, 'runtime-catalog.json') : join(app.getAppPath(), 'build', 'runtime-catalog.json'),
      app.isPackaged ? join(process.resourcesPath, 'runtime', 'extract-runtime.ps1') : join(app.getAppPath(), 'scripts', 'extract-runtime.ps1'),
      { baseDirectory: pythonBaseDirectory, recipesPath: app.isPackaged ? join(process.resourcesPath, 'runtime-recipes.json')
        : join(app.getAppPath(), 'build', 'runtime-recipes.json'),
      localLlamaDirectory: devLlamaDirectory,
      bundledMigrationDirectory: app.isPackaged ? join(process.resourcesPath, '..') + '.nola-runtime-migration' : undefined,
      network: () => settings.current().network })
    let launchCompute = { ...initialSettings.compute }
    let currentDirectories = ''
    // The runtime init body is deferred into a microtask so it never blocks window creation;
    // only calls that need the environment wait on it.
    const runtimeInitialization = Promise.resolve().then(async () => {
      await runtimes.initialize()
      // TMP, TEMP and TMPDIR are all pinned inside the configured model-storage root, so
      // creating it here is what makes a disconnected custom drive fail loudly here instead of
      // letting the engine fall back to the system temp directory.
      await mkdir(resourceEnvironment.TMP, { recursive: true }).catch((error) => console.error('model storage is unavailable', error))
      try { currentDirectories = JSON.stringify(runtimes.selectedDirectories(launchCompute)) } catch { /* Settings remain accessible for repair. */ }
    }).catch(error => {
      logDiagnostic('runtime.initialize.failed', { error })
      throw error
    })
    const whenRuntimeReady = async (): Promise<void> => {
      await runtimeInitialization
      if (quitting) throw new Error('应用正在退出')
    }
    // Start after runtime selection so workers inherit the active model and runtime paths.
    backendInitialization = (async () => {
      await runtimeInitialization
      if (quitting) return
      backend = new BackendSupervisor({
        spec: () => {
          const directories = runtimes.selectedDirectories(settings.current().compute)
          const spec = backendLaunchSpec({
            isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath,
            managedEngineDirectory: directories.engine, managedCrispDirectory: directories.crisp, managedOnnxDirectory: directories.onnx,
          })
          return { ...spec, env: { ...spec.env, NOLA_TRANSLATOR_LLAMA_DIR: directories.llama ?? '' } }
        },
        env: { ...resourceEnvironment,
          NOLA_TTS_DATA_ROOT: dataRoot,
          NOLA_TEXT_PROCESSING_PATH: join(dataRoot, 'text-processing.json'),
          NOLA_COMIC_DIR: join(dataRoot, 'comics'),
        },
        journalDir: join(dataRoot, 'session-journal'),
      })
      backend.on('exit', info => logDiagnostic('backend.exit', info))
      try {
        const frame = await backend.start()
        logDiagnostic('backend.started', { address: frame.address })
      } catch (error) {
        logDiagnostic('backend.start.failed', { error })
      }
    })().catch(error => logDiagnostic('backend.init.failed', { error }))
    let backendRestart: Promise<void> | undefined
    let backendCompute: { key: string; task: Promise<void> } | undefined
    const ensureRealtimeBackend = async (): Promise<void> => {
      await backendInitialization
      if (!backend || quitting) return
      if (!backend.ready) {
        backendRestart ??= backend.start().then(
          () => undefined,
          error => { logDiagnostic('backend.restart.failed', { error }); throw error },
        ).finally(() => { backendRestart = undefined })
        await backendRestart
      }
      if (!backend.ready) return
      const host = backend
      const body = JSON.stringify(settings.current().compute)
      const key = `${host.instanceId}:${body}`
      if (backendCompute?.key !== key) {
        const task = (backendCompute?.task.catch(() => undefined) ?? Promise.resolve()).then(async () => {
          const response = await fetch(new URL('/api/v2/gateway/compute', host.baseUrl), {
            method: 'PUT', headers: { ...host.authorizationHeader(), 'Content-Type': 'application/json' },
            body, signal: AbortSignal.timeout(10000),
          })
          if (!response.ok) throw new Error('realtimeBackendUnavailable')
        }).catch(error => {
          if (backendCompute?.task === task) backendCompute = undefined
          throw error
        })
        backendCompute = { key, task }
      }
      await backendCompute.task
    }
    engine = new EngineProcess({
      resolveLaunchSpec: () => {
        const compute = launchCompute
        const { engine: engineDirectory, llama: llamaDirectory, crisp: crispDirectory, onnx: onnxDirectory } = runtimes.selectedDirectories(compute)
        return {
          ...createEngineLaunchSpec({ isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath,
            managedEngineDirectory: engineDirectory, managedCrispDirectory: crispDirectory, managedOnnxDirectory: onnxDirectory }),
          env: { ...resourceEnvironment,
            NOLA_TRANSLATOR_LLAMA_DIR: llamaDirectory ?? '',
            // The main logger receives structured pipeline diagnostics on stderr, keeping one
            // ordered trace without giving multiple processes ownership of file rotation.
            NOLA_TRANSLATOR_RUN_LOG_STDERR: '1',
            NOLA_TRANSLATOR_RECOGNITION_MODEL_ID: (settings.current().recognition.provider ?? 'local') === 'local' ? settings.current().recognition.modelId : '',
          },
        }
      },
      ...createEngineLaunchSpec({
        isPackaged: app.isPackaged,
        appPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
      }),
      env: {
        ...resourceEnvironment,
        NOLA_TRANSLATOR_LLAMA_DIR: '',
        NOLA_TRANSLATOR_RUN_LOG_STDERR: '1',
      },
    })
    let sessionActive = false
    engine.on('protocolError', (error: unknown) => console.error('engine protocol failed', error))
    engine.on('state', state => logDiagnostic('engine.state', { state }))
    engine.on('crash', error => { logDiagnostic('engine.crash', error) })
    let componentInstalling = false
    let sessionStarting = false
    let preparation: Promise<void> | null = null
    const prepareEnvironment = (forStart = false, session?: SessionConfig, cancelled: () => boolean = () => false): Promise<void> => {
      const checkCancelled = () => { if (quitting || cancelled()) throw new Error('sessionStartCancelled') }
      try { checkCancelled() } catch (error) { return Promise.reject(error) }
      if (componentInstalling) return Promise.reject(new Error('resourceBusy'))
      // The catalog classifies a cause by its spelling, so this refusal has to name itself the
      // way the catalog spells it. A Chinese sentence normalises to nothing and reads as an
      // unknown failure instead of the session conflict it is.
      if (sessionActive || (sessionStarting && !forStart)) return Promise.reject(new Error('sessionAlreadyRunning'))
      if (preparation) return preparation.catch(() => undefined).then(() => prepareEnvironment(forStart, session, cancelled))
      const compute = { ...(session?.compute ?? settings.current().compute) }
      preparation = (async () => {
        const startedAt = performance.now()
        await whenRuntimeReady()
        checkCancelled()
        const translationSettings = settings.current().translation
        const localRecognition = (session?.recognitionProvider ?? settings.current().recognition.provider ?? 'local') === 'local'
        const provider = session ? session.translationProvider ?? 'local' : translationSettings.provider
        const modelId = session?.translationModelId ?? translationSettings.localModelId
        const usesLocalTranslation = session
          ? session.targetLanguages.length > 0 && (provider === 'local' || session.fallbackTranslationProvider === 'local')
          : translationSettings.targetLanguage !== NO_TRANSLATION_LANGUAGE && (provider === 'local' || translationSettings.fallback.provider === 'local')
        let translation: TranslationRuntimeKind | 'none' = usesLocalTranslation ? 'llama' : 'none'
        if (localRecognition || usesLocalTranslation) {
          if (engine!.currentState !== 'ready') await engine!.start()
          const resources = await engine!.request({ protocolVersion: 1, type: 'listResources', requestId: `prepare-${randomUUID()}` }, 'resources')
          const recognitionId = session?.recognitionModelId ?? settings.current().recognition.modelId
          const recognitionModel = resources.resources.find(r => r.resourceId === recognitionId)
          const translationModel = resources.resources.find(r => r.resourceId === modelId)
          const recognitionLoader = recognitionModel ? modelEngines(recognitionModel)[0] : undefined
          const translationLoader = translationModel ? modelEngines(translationModel)[0] : undefined
          if (usesLocalTranslation && translationLoader) translation = translationRuntimeKind(translationLoader)
          if (localRecognition && recognitionLoader && recognitionLoader !== 'onnx') compute.recognitionEngine = recognitionLoader
          if (usesLocalTranslation && (translationLoader === 'pytorch' || translationLoader === 'llama' || translationLoader === 'crisp' || translationLoader === 'onnx')) compute.translationEngine = translationLoader
          if (session) {
            if (localRecognition && (!recognitionModel || !supportsSelectedEngine(recognitionModel, compute, recognitionId))) {
              throw new Error('invalidConfiguration: recognition model does not match the selected engine')
            }
            if (usesLocalTranslation && (!translationModel || !supportsSelectedEngine(translationModel, compute, modelId))) {
              throw new Error('invalidConfiguration: translation model does not match the selected engine')
            }
          }
        }
        await runtimes.prepare(compute, translation, localRecognition)
        checkCancelled()
        const next = JSON.stringify(runtimes.selectedDirectories(compute))
        launchCompute = compute
        if (next !== currentDirectories) {
          await engine!.stop()
          checkCancelled()
          await engine!.start()
          checkCancelled()
          currentDirectories = next
        } else if (engine!.currentState !== 'ready') await engine!.start()
        if (session && (localRecognition || translation !== 'none')) {
          const response = await engine!.request({ protocolVersion: 1, type: 'listComputeDevices', requestId: `resolve-${randomUUID()}` }, 'computeDevices', 30_000)
          const hardware = (await runtimes.snapshot()).hardware
          session.compute = { ...compute,
            recognitionDevice: localRecognition && compute.recognitionEngine !== 'crisp' ? resolveDeviceIntent(compute.recognitionDevice, hardware, response.devices, compute.recognitionEngine === 'llama' ? 'llama' : 'torch')
              : compute.recognitionDevice === 'cpu' ? 'cpu' : 'auto',
            translationDevice: translation === 'none' ? 'auto'
              : translation === 'crisp' ? compute.translationDevice === 'cpu' ? 'cpu' : 'auto'
                : translation === 'onnx' ? compute.translationDevice
                : resolveDeviceIntent(compute.translationDevice, hardware, response.devices, translation),
          }
        } else if (session) {
          session.compute = { ...compute, recognitionDevice: 'auto', translationDevice: 'auto' }
        }
        logDiagnostic('runtime.prepare.complete', { durationMs: Math.round(performance.now() - startedAt), translation })
      })().finally(() => { preparation = null })
      return preparation
    }
    const assertRuntimeIdle = () => {
      if (componentInstalling) throw new Error('runtimeInstallInProgress')
      const owner = activity.snapshot().owner
      if (owner) throw new Error(`FEATURE_CONFLICT:${owner}`)
      if (sessionActive || sessionStarting) throw new Error('sessionAlreadyRunning')
    }
    disposeRuntimeIpc = registerRuntimeIpc(runtimes, () => mainWindow, async components => {
      assertRuntimeIdle()
      componentInstalling = true
      try {
        await backend?.stop()
        currentDirectories = JSON.stringify(await recheckRuntimeEnvironment(runtimes, engine!, components))
      } finally { componentInstalling = false }
    },
      assertRuntimeIdle, whenRuntimeReady, async (id, repair) => {
        componentInstalling = true
        try {
          await Promise.all([engine!.stop(), backend?.stop()])
          await runtimes.install(id, repair)
        } finally {
          currentDirectories = JSON.stringify(runtimes.selectedDirectories())
          try { await engine!.start() }
          catch (error) { console.error('engine restart after component install failed', error) }
          finally { componentInstalling = false }
        }
      }, async kind => {
        componentInstalling = true
        try {
          await Promise.all([engine!.stop(), backend?.stop()])
          await runtimes.uninstall(kind)
        } finally {
          currentDirectories = JSON.stringify(runtimes.selectedDirectories())
          try { await engine!.start() }
          catch (error) { console.error('engine restart after component uninstall failed', error) }
          finally { componentInstalling = false }
        }
      })
    const getOverlayWindow = (create = false): BrowserWindow | null => {
      if (!overlayWindow || overlayWindow.isDestroyed()) {
        if (!create) return null
        createOverlayWindow(settings.current().theme, settings.current().overlay)
      }
      return overlayWindow
    }
    const isOverlayVisible = (): boolean => !!overlayWindow && !overlayWindow.isDestroyed() && (overlayWindow.isVisible() || overlayWindow.isMinimized())
    const createSessionEngine = () => new EngineProcess(createEngineLaunchSpec({
      isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath,
    }))
    const desktopEngine = createSessionEngine()
    const browserEngine = createSessionEngine()
    const performanceMonitor = new PerformanceMonitorWindow(__dirname, () => !!backend?.ready)
    ipcMain.handle('model-gateway:performance-snapshot', event => {
      const signal = performanceMonitor.snapshotSignal(event)
      if (!backend?.ready) throw new Error('Gateway performance data unavailable')
      return gatewayPerformanceSnapshot(backend, signal)
    })
    loggedHandle('model-gateway:open-performance-monitor', async event => {
      assertFeatureSender(event, true)
      if (!backend?.ready) await ensureRealtimeBackend()
      return performanceMonitor.open(settings.current().theme)
    })
    let playbackEndpoint: { token: string; target: Electron.WebContents; client: BackendSession; ready: (result: true | 'audioRouteConflict' | 'audioPlaybackUnavailable') => void } | undefined
    loggedHandle('realtime:playback-ready', (event, token: unknown, result: unknown) => {
      const endpoint = playbackEndpoint
      if (endpoint && event.sender === endpoint.target && token === endpoint.token) {
        endpoint.ready(result === true || result === 'audioRouteConflict' ? result : 'audioPlaybackUnavailable')
      }
    })
    loggedHandle('realtime:playback-ack', (event, token: unknown, ack: unknown) => {
      const endpoint = playbackEndpoint
      if (!endpoint || event.sender !== endpoint.target || token !== endpoint.token) return
      endpoint.client.acknowledge(ack as Parameters<BackendSession['acknowledge']>[0])
    })
    loggedHandle('realtime:playback-device-lost', (event, token: unknown) => {
      const endpoint = playbackEndpoint
      if (!endpoint || event.sender !== endpoint.target || token !== endpoint.token) return
      desktopEngine.emit('event', { protocolVersion: 1, type: 'error', requestId: 'realtime-playback-device-lost', code: 'audioPlaybackUnavailable', recoverable: true })
      return endpoint.client.disableAudio()
    })
    const readMtCredential = (slot: CredentialProvider) => credentials.get(slot)
    const openPlanTranslation: OpenPlanTranslation = async profile => {
      const currentGateway = gateway
      if (!currentGateway) throw new Error('realtimeBackendUnavailable')
      const relay = await llmTranslationRelay.register(() => currentGateway.acquireLanguageModel(`custom:${profile.id}`, false, 'translation'))
      return { options: { endpoint: relay.endpoint, apiKey: relay.apiKey, model: profile.model,
        apiFormat: 'chat-completions', contextWindow: profile.contextWindow, maxOutputTokens: profile.maxOutputTokens }, release: relay.release }
    }
    const prepareRealtimeCredentials = async (config: SessionConfig, current: AppSettings,
      translationReleases: Array<() => void>, s2sModel?: string, allowSpeechSwitch = true) => {
      if (!s2sModel) {
        const requireModel = (kind: 'asr' | 'mt' | 'tts', binding?: string) => {
          if (!binding) throw new Error('invalidConfiguration')
          if (!bindingIsLocal(binding)) return
          if (!gateway) throw new Error('gatewayNotReady')
          gateway.requireLocalBinding(kind, binding, current)
        }
        requireModel('asr', config.recognitionBinding)
        if (config.targetLanguages.length && config.outputMode !== 'source') requireModel('mt', config.translationBinding)
        if (config.outputMode === 'speech') requireModel('tts', normalizeModelBinding('tts', config.speechModelId))
      }
      const resolved: BackendSessionConfig = { ...config }
      if (!s2sModel && config.outputMode === 'speech' && ttsRuntime) {
        const rawBinding = config.speechModelId || current.synthesis.modelId
        const binding = rawBinding.startsWith('cloud:') || rawBinding.startsWith('resource:') ? rawBinding : `resource:${rawBinding}`
        resolved.speechSnapshot = await ttsRuntime.orchestrator.resolve({ schemaVersion: 1, requestId: randomUUID(),
          modelBinding: binding, voiceRef: config.speechVoiceRef ?? (config.speechVoice
            ? migrateLegacyVoice(config.speechVoice, binding).voiceRef : synthesisVoiceRef(current)),
          text: ' ', targetLanguage: config.speechTargetLanguage ?? config.targetLanguages[0] ?? current.translation.targetLanguage }, 'realtime')
        if (binding.startsWith('cloud:') && resolved.speechSnapshot.providerId !== 'mimo') resolved.speechRelay = await ttsRuntime.realtimeRelay(resolved.speechSnapshot, allowSpeechSwitch ? config.targetLanguages : undefined)
      }
      if (s2sModel) {
        const slot = directSpeechSlot(s2sModel)
        if (slot) {
          const apiKey = await credentials.get(slot)
          if (!apiKey) throw new Error('S2S_CONFIGURATION_MISSING')
          resolved.recognitionOptions = { model: s2sModel, apiKey }
          return resolved
        }
        const apiKey = await credentials.get('aliyun-asr')
        if (!aliyunConnectionReady(current, !!apiKey.trim())) throw new Error('S2S_CONFIGURATION_MISSING')
        const recognition = recognitionFieldsOf({ ...current.recognition, provider: 'aliyun' }).recognitionOptions
        resolved.recognitionOptions = { ...recognition, model: s2sModel, apiKey }
        return resolved
      }
      const recognition = config.recognitionProvider
      if (recognition === 'aliyun' || recognition === 'minimax') {
        const options = recognitionFieldsOf({ ...current.recognition, provider: recognition }).recognitionOptions
        resolved.recognitionOptions = { ...options, apiKey: await credentials.get(`${recognition}-asr`) }
      }
      const provider = config.translationProvider ?? 'local'
      if (config.targetLanguages.length && config.outputMode !== 'source' && provider === 'cloud' && config.translationBinding?.startsWith('mt-custom:')) {
        const translation = await prepareCloudMtConnection(current, config.translationBinding, readMtCredential, openPlanTranslation)
        if (translation) {
          resolved.translationOptions = translation.options
          if (translation.release) translationReleases.push(translation.release)
        }
      }
      if (provider === 'google' || provider === 'microsoft' || provider === 'mymemory') {
        resolved.translationOptions = translationOptionsFor(current.translation, provider)
      }
      const backup = config.outputMode !== 'source' && config.targetLanguages.length && config.translationBinding
        ? await gatewayMtBackup(current, config.translationBinding, readMtCredential, openPlanTranslation, gateway?.readyMtBackup) : undefined
      if (backup) {
        if (backup.release) translationReleases.push(backup.release)
        resolved.fallbackTranslationProvider = backup.provider
        resolved.fallbackTranslationOptions = backup.options
        if (backup.provider === 'local') resolved.fallbackTranslationModelId = backup.binding.slice('resource:'.length)
      } else if (current.modelGateway.mtFallbackModel || config.translationBinding === followGatewayBinding(current, 'mt')) {
        delete resolved.fallbackTranslationProvider
        delete resolved.fallbackTranslationOptions
      } else {
        const fallback = fallbackTranslationFieldsOf(current.translation)
        resolved.fallbackTranslationProvider = fallback.fallbackTranslationProvider
        resolved.fallbackTranslationOptions = fallback.fallbackTranslationOptions
        if (resolved.fallbackTranslationProvider === 'cloud') {
          const apiKey = await credentials.get('fallback-cloud')
          if (apiKey) resolved.fallbackTranslationOptions = { ...resolved.fallbackTranslationOptions, apiKey }
          else if (resolved.fallbackTranslationOptions?.apiFormat === 'anthropic') delete resolved.fallbackTranslationProvider
        }
      }
      return resolved
    }
    const nativeRealtimeModel = (config: SessionConfig, current: AppSettings) =>
      config.translationProvider === 'recognition' && config.recognitionProvider === 'aliyun' && config.targetLanguages.length
        ? REALTIME_S2S_MODELS.find(model => model === current.recognition.aliyunModel) : undefined
    let glossaryRevision = 0
    async function syncRealtimeGlossary(host: BackendSupervisor, document: Awaited<ReturnType<GlossaryStore['snapshot']>>) {
      // Allocate before awaiting snapshots so late responses cannot supersede newer scopes.
      const revision = ++glossaryRevision
      const rules = await wordRules.snapshot()
      const meeting = activity.has('meeting')
      const context = meeting && meetingMode.snapshot().surface === 'game'
        ? { scenario: 'game' as const, projectId: (await gameTranslation?.snapshot())?.activeGameId }
        : { scenario: meeting ? 'meeting' as const : 'realtime' as const }
      const original = realtimeGlossarySnapshot(document, context)
      const response = await fetch(new URL('/api/v2/realtime/glossary', host.baseUrl), {
        method: 'PUT', headers: { ...host.authorizationHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, libraries: [...original.libraries, ...realtimeWordRulesSnapshot(rules, context)] }), signal: AbortSignal.timeout(10000),
      }).catch((cause: unknown) => { throw new Error('realtimeGlossarySyncFailed', { cause }) })
      if (!response.ok) throw new Error('realtimeGlossarySyncFailed')

    }
    let workspaceTargets: string[] = []
    const sessions: SessionController = new SessionController({
      engine: desktopEngine, meetings, activity, useGateway: true,
      getSettings: () => settings.current(), getCredential: provider => credentials.get(provider),
      prepare: async () => { throw new Error('realtimeBackendUnavailable') }, whenReady: whenRuntimeReady,
      startingChanged: starting => { sessionStarting = starting },
      hideOverlay: () => { if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.hide() },
      isOverlayVisible,
      prepareBackend: async (config, current) => {
        if (activity.has('meeting')) throw new Error('FEATURE_CONFLICT:meeting')
        if (componentInstalling) throw new Error('runtimeInstallInProgress')
        const speech = config.outputMode === 'speech'
        if (speech && config.audioSource.kind === 'systemOutput') throw new Error('systemAudioSpeechUnavailable')
        const s2sModel = config.outputMode === 'source' ? undefined
          : (config.s2sModel === undefined ? defaultDesktopS2s(current) : config.s2sModel) ?? nativeRealtimeModel(config, current)
        const translationReleases: Array<() => void> = []
        const releaseTranslation = () => { for (const release of translationReleases.splice(0)) release() }
        const directConfig = s2sModel ? await prepareRealtimeCredentials(config, current, translationReleases, s2sModel) : undefined
        await ensureRealtimeBackend()
        if (!backend?.ready) throw new Error('realtimeBackendUnavailable')
        const target = mainWindow?.webContents
        if (speech && (!target || target.isDestroyed())) return
        const token = randomUUID()
        let speechRelayToken: string | undefined
        let configured = false
        const send = (channel: string, value?: unknown) => {
          if (target && !target.isDestroyed()) target.send(channel, token, value)
        }
        const resetPlayback = () => {
          if (playbackEndpoint?.token === token) {
            playbackEndpoint.ready('audioPlaybackUnavailable')
            playbackEndpoint = undefined
          }
          target?.removeListener('destroyed', playbackLost)
          if (configured) {
            configured = false
            send('realtime:playback-close')
          }
        }
        const playbackLost = () => {
          if (playbackEndpoint?.token !== token) return
          resetPlayback()
          void client.stop().catch(() => sessions.releaseOnLoss(true))
        }
        const client = new BackendSession(backend, {
          onEvent: event => {
            desktopEngine.emit('event', event)
            if (event.type === 'sessionStopped') resetPlayback()
          },
          preparePlayback: inputCable => new Promise<void>((resolve, reject) => {
            if (!target || target.isDestroyed()) { reject(new Error('audioPlaybackUnavailable')); return }
            const timeout = setTimeout(() => ready('audioPlaybackUnavailable'), 5_000)
            const ready: NonNullable<typeof playbackEndpoint>['ready'] = result => {
              clearTimeout(timeout)
              if (result === true) resolve()
              else reject(new Error(result))
            }
            try {
              configured = true
              playbackEndpoint = { token, target, client, ready }
              target.once('destroyed', playbackLost)
              send('realtime:playback-configure', { device: config.speechOutputDeviceId, inputCable })
            } catch {
              ready('audioPlaybackUnavailable')
            }
          }).catch(error => { resetPlayback(); throw error }),
          onChunk: chunk => send('realtime:playback-chunk', chunk),
          onFence: generation => {
            send('realtime:playback-fence', generation)
          },
          onClose: () => { resetPlayback(); releaseTranslation(); if (speechRelayToken) ttsRuntime?.relay.release(speechRelayToken) },
          onLoss: () => { resetPlayback(); releaseTranslation(); if (speechRelayToken) ttsRuntime?.relay.release(speechRelayToken); sessions.releaseOnLoss(true) },
        })
        try {
          const resolved = directConfig ?? await prepareRealtimeCredentials(config, current, translationReleases)
          speechRelayToken = resolved.speechRelay?.token
          const speechModel = config.speechModelId?.replace(/^resource:/, '') || current.synthesis.modelId
          const mapped = mapSessionConfig(resolved, {
            ...current, synthesis: { ...current.synthesis,
              modelId: speechModel,
              voice: config.speechVoice ?? current.synthesis.voice },
          }, await client.models(), {
            output: config.outputMode, outputDeviceId: config.speechOutputDeviceId,
            s2sModel,
            ...(speech && !s2sModel && speechModel.startsWith(MIMO_TTS_BINDING) && isModelEnabled(current, 'tts', speechModel)
              ? { ttsApiKey: await credentials.get('mimo-tts') } : {}),
          })
          if (!mapped) throw new Error('invalidConfiguration')
          if (!s2sModel && config.targetLanguages.length && config.outputMode !== 'source') await syncRealtimeGlossary(backend, await glossary.snapshot())
          workspaceTargets = config.outputMode === 'source' ? ['source'] : [...config.targetLanguages]
          return { client, mapped }
        } catch (error) {
          client.close()
          throw error
        }
      },
    })
    const browserSessions: SessionController = new SessionController({ engine: browserEngine, meetings: null, activity, useGateway: true,
      getSettings: () => settings.current(), getCredential: provider => credentials.get(provider),
      prepare: async () => { throw new Error('realtimeBackendUnavailable') }, whenReady: whenRuntimeReady,
      startingChanged: () => {}, hideOverlay: () => {},
      prepareBackend: async (config, current) => {
        if (activity.has('meeting')) throw new Error('FEATURE_CONFLICT:meeting')
        if (componentInstalling) throw new Error('runtimeInstallInProgress')
        await ensureRealtimeBackend()
        if (!backend?.ready) throw new Error('realtimeBackendUnavailable')
        const translationReleases: Array<() => void> = []
        const releaseTranslation = () => { for (const release of translationReleases.splice(0)) release() }
        const client = new BackendSession(backend, {
          onEvent: event => browserEngine.emit('event', event),
          onClose: releaseTranslation,
          onLoss: () => { releaseTranslation(); browserSessions.releaseOnLoss(true) },
        })
        try {
          const s2sModel = config.s2sModel ?? nativeRealtimeModel(config, current)
          const resolved = await prepareRealtimeCredentials(config, current, translationReleases, s2sModel)
          const mapped = mapBrowserSessionConfig(resolved, current, await client.models(), { s2sModel })
          if (!mapped) throw new Error('invalidConfiguration')
          return { client, mapped }
        } catch (error) {
          client.close()
          throw error
        }
      },
    })
    browserEngine.on('event', event => browserSessions.handleEvent(event))
    browserEngine.on('state', state => { if (state === 'failed' || state === 'recovering') browserSessions.releaseOnLoss() })
    const obs = new ObsCaptionsServer(join(app.getPath('userData'), 'obs-source.json'), () => wordRules.snapshot())
    ipcMain.handle('document:print-text', (event, raw: unknown) => {
      assertFeatureSender(event, true)
      return printDocumentText(raw)
    })
    const sharing = new CaptionSharingServer(() => wordRules.snapshot(), id =>
      sessions.getBackendSession(id)?.captureClockMs, () => {
        tray?.refresh()
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('share:changed')
      })
    ipcMain.handle('share:command', (event, raw: unknown) => {
      assertFeatureSender(event, true)
      if (raw && typeof raw === 'object' && 'action' in raw && raw.action === 'start') {
        const state = sharing.snapshot()
        if (!state.session) throw new Error('SHARE_UNAVAILABLE')
        if (state.scene === 'workspace') sessions.assertOwner(state.session, 'desktop')
        else if (state.scene === 'meeting' && meetingMode.snapshot().meetingId !== state.session) throw new Error('SHARE_UNAVAILABLE')
      }
      return sharing.command(raw)
    })
    powerMonitor.on('suspend', () => sharing.stop())
    powerMonitor.on('lock-screen', () => sharing.stop())
    app.on('render-process-gone', (_event, contents) => {
      if (contents === mainWindow?.webContents) sharing.stop()
    })
    app.on('browser-window-created', (_event, window) => {
      window.on('hide', () => { if (mainWindow === window && !tray) sharing.stop() })
      window.on('close', () => { if (mainWindow === window && !tray) sharing.stop() })
      window.on('closed', () => { if (!mainWindow || mainWindow === window) sharing.stop() })
    })
    app.once('will-quit', () => sharing.stop())
    ipcMain.handle('obs:configure', (event, raw: unknown) => {
      assertFeatureSender(event, true)
      return obs.configure(raw)
    })
    app.once('will-quit', () => obs.stop())
    const meetingMode = new MeetingMode(activity, async (mode, surface) => {
      const offline = surface === 'meeting' && mode.offline
      const speech = surface === 'game' || mode.speechEnabled !== false
      if (sessions.busy || browserSessions.busy || componentInstalling) throw new MeetingModeError({ key: 'meeting.busy' })
      const audioIssue = meetingAudioIssue(mode, surface)
      if (audioIssue) throw new MeetingModeError({ key: audioIssue })
      const sendSource = surface === 'game' ? mode.uplinkSourceLanguage ?? mode.localLanguage : mode.localLanguage
      const receiveSource = surface === 'game' ? mode.downlinkSourceLanguage ?? mode.remoteLanguage : mode.remoteLanguage
      if ((mode.uplinkEnabled && sendSource === mode.remoteLanguage) || (mode.downlinkEnabled && receiveSource === mode.localLanguage)) {
        throw new MeetingModeError({ key: 'meeting.differentLanguagesRequired' })
      }
      const current = settings.current()
      const s2sModel = mode.pipeline === 's2s' || mode.pipeline === 'auto' && defaultRealtimeS2s(current)
        ? current.realtime?.s2sModel ?? REALTIME_S2S_MODELS[0] : undefined
      const extras = surface === 'game' || s2sModel ? [] : [...new Set(mode.extraTargets)]
        .filter(code => code !== mode.localLanguage && code !== mode.remoteLanguage)
      const speechTargets = [
        ...(speech && mode.uplinkEnabled ? [mode.remoteLanguage] : []),
        ...(speech && surface === 'meeting' && mode.downlinkEnabled ? [mode.localLanguage] : []),
      ]
      if (s2sModel && !speechTargets.every(code => ALIYUN_S2S_SPEECH_LANGUAGES.includes(code))) {
        throw new MeetingModeError({ key: 'session.speechLanguageUnavailable' })
      }
      if (s2sModel && !aliyunConnectionReady(current, await credentials.has('aliyun-asr'))) {
        throw new MeetingModeError({ key: 'meeting.s2sCredentials' })
      }
      const s2sSources = s2sModel ? remoteSourceLanguages({ ...current.recognition, provider: 'aliyun', aliyunModel: s2sModel }) : undefined
      const sourceOf = (code: string) => s2sSources && !s2sSources.includes(code) ? 'auto' : code
      try { await ensureRealtimeBackend() }
      catch (error) {
        logDiagnostic('meeting.backend.prepare.failed', { error })
        throw new MeetingModeError({ key: 'meeting.serviceStartFailed' })
      }
      if (!backend?.ready) throw new MeetingModeError({ key: 'meeting.serviceStartFailed' })
      const client = new BackendSession(backend, { onEvent: () => {} })
      const speechRelayTokens: string[] = []
      const translationReleases: Array<() => void> = []
      const releaseProviders = () => {
        for (const token of speechRelayTokens.splice(0)) ttsRuntime?.relay.release(token)
        for (const release of translationReleases.splice(0)) release()
      }
      try {
        const enabled = await client.models()
        if (s2sModel && !enabled.has(s2sModel)) throw new MeetingModeError({ key: 'meeting.s2sModelUnavailable' })
        const speechModel = followGatewayBinding(current, 'tts')
        const synthesis = { ...current.synthesis, modelId: speechModel.replace(/^resource:/, '') }
        const ttsApiKey = speechTargets.length > 0 && !s2sModel && synthesis.modelId.startsWith(MIMO_TTS_BINDING) ? await credentials.get('mimo-tts') : undefined
        const config = resolveSessionModelBindings({
          ...recognitionFieldsOf(current.recognition), ...fallbackTranslationFieldsOf(current.translation),
          audioSource: mode.uplinkEnabled || offline ? { kind: 'microphone', deviceId: mode.microphoneId }
            : { kind: 'processAudio', deviceId: mode.applicationId },
          sourceLanguage: sourceOf(mode.uplinkEnabled ? sendSource : receiveSource),
          targetLanguages: [mode.uplinkEnabled ? mode.remoteLanguage : mode.localLanguage, ...extras], recognitionMode: 'realtime', compute: current.compute,
          recognitionModelId: current.recognition.modelId, recognitionBinding: followGatewayBinding(current, 'asr'),
          translationBinding: followGatewayBinding(current, 'mt'),
          translationProvider: current.translation.provider, translationModelId: current.translation.localModelId,
        })
        const mapDirection = async (direction: SessionConfig, voiceRef: SessionConfig['speechVoiceRef'], captionsOnly = false) => {
          if (captionsOnly) {
            const prepared = await prepareRealtimeCredentials({ ...direction, outputMode: 'translation' }, current, translationReleases, s2sModel)
            return mapSessionConfig(prepared, current, enabled, { output: 'translation', s2sModel })
          }
          const prepared = await prepareRealtimeCredentials({ ...direction, outputMode: 'speech', speechModelId: speechModel,
            speechVoiceRef: voiceRef ?? mode.voiceRef }, current, translationReleases, s2sModel, false)
          if (prepared.speechRelay) speechRelayTokens.push(prepared.speechRelay.token)
          return mapSessionConfig(prepared, { ...current, synthesis }, enabled, { output: 'speech', s2sModel, ttsApiKey })
        }
        const uplink = mode.uplinkEnabled ? await mapDirection(config, mode.uplinkVoiceRef, !speech) : undefined
        const downlink = mode.downlinkEnabled ? await mapDirection({ ...config, audioSource: offline ? config.audioSource : { kind: 'processAudio', deviceId: mode.applicationId },
          sourceLanguage: sourceOf(receiveSource), targetLanguages: [mode.localLanguage, ...extras] }, mode.downlinkVoiceRef, !speech || surface === 'game') : undefined
        if (mode.uplinkEnabled && !uplink || mode.downlinkEnabled && !downlink) throw new MeetingModeError({ key: 'meeting.modelConfiguration' })
        if (downlink?.config.input.capture_backend === 'windows_process_include') await client.preflightProcess(downlink.config.input.process_selection_id!)
        if (!s2sModel) await syncRealtimeGlossary(backend, await glossary.snapshot())
        if (speechRelayTokens.length > 1 && ttsRuntime) {
          const combined = await ttsRuntime.relay.combine(speechRelayTokens)
          speechRelayTokens.splice(0, speechRelayTokens.length, combined.token)
          for (const direction of [uplink, downlink]) if (direction) Object.assign(direction.headers,
            { 'x-nola-tts-relay-url': combined.url, 'x-nola-tts-relay-token': combined.token })
        }
        return { backend, uplink, downlink, releaseTts: releaseProviders }
      } catch (error) { releaseProviders(); throw error } finally { client.close() }
    }, (snapshot, targets) => {
      obs.meeting(snapshot)
      sharing.meeting(snapshot, targets)
      for (const window of [mainWindow, overlayWindow]) {
        if (window && !window.isDestroyed()) window.webContents.send('meeting-mode:changed', snapshot)
      }
    }, meetings)
    let inputPreview: { id: string; abort: AbortController; done: Promise<void> } | undefined
    loggedHandle('audio:preview-input', (event, value: unknown, previewId: unknown) => {
      assertFeatureSender(event, true)
      const source = audioSourceSchema.parse(value)
      if (source.kind === 'browserTab') throw new Error('invalidConfiguration')
      const id = z.uuid().parse(previewId)
      if (inputPreview || componentInstalling || sessions.busy || browserSessions.busy || activity.has('meeting')) throw new Error('sessionAlreadyRunning')
      const abort = new AbortController()
      const stop = () => abort.abort()
      const lease = activity.acquire('interpretation', async () => { stop(); await inputPreview?.done.catch(() => undefined) })
      const sender = event.sender
      sender.once('destroyed', stop)
      sender.once('render-process-gone', stop)
      const onNavigation = (details: Electron.WebContentsDidStartNavigationEventParams) => {
        if (details.isMainFrame && !details.isSameDocument) stop()
      }
      sender.on('did-start-navigation', onNavigation)
      const done = (async () => {
        await ensureRealtimeBackend()
        if (abort.signal.aborted) return
        if (!backend?.ready) throw new Error('realtimeBackendUnavailable')
        const response = await fetch(new URL('/api/v2/audio/input-levels', backend.baseUrl), {
          method: 'POST', headers: { ...backend.authorizationHeader(), 'content-type': 'application/json' },
          body: JSON.stringify(source.kind === 'processAudio'
            ? { kind: 'process_audio', capture_backend: 'windows_process_include', process_selection_id: source.deviceId.slice('process:'.length) }
            : { kind: source.kind === 'microphone' ? 'microphone' : source.kind === 'virtualInput' ? 'virtual_input' : 'system_audio',
              capture_backend: source.kind === 'virtualInput' ? 'virtual_input' : 'device', ...('deviceId' in source ? { device_id: source.deviceId } : {}) }),
          signal: abort.signal,
        })
        if (!response.ok || !response.body) throw new Error('audioDeviceUnavailable')
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        let pending = ''
        try {
          while (!abort.signal.aborted) {
            const chunk = await reader.read()
            if (chunk.done) throw new Error('audioDeviceDisconnected')
            const lines = (pending + chunk.value).split('\n')
            pending = lines.pop() ?? ''
            for (const line of lines) {
              if (!/^\d{1,3}$/.test(line) || Number(line) > 100) throw new Error('audioDeviceUnavailable')
              if (!sender.isDestroyed()) sender.send('audio:input-level', id, Number(line))
            }
          }
        } finally { await reader.cancel().catch(() => undefined) }
      })().catch(error => { if (!abort.signal.aborted) throw error }).finally(() => {
        sender.removeListener('destroyed', stop)
        sender.removeListener('render-process-gone', stop)
        sender.removeListener('did-start-navigation', onNavigation)
        inputPreview = undefined
        lease.release()
      })
      inputPreview = { id, abort, done }
      return done
    })
    loggedHandle('audio:stop-input-preview', async (event, previewId: unknown) => {
      assertFeatureSender(event, true)
      if (!inputPreview || inputPreview.id !== z.uuid().parse(previewId)) return
      inputPreview.abort.abort()
      await inputPreview.done.catch(() => undefined)
    })
    loggedHandle('meeting-mode:snapshot', event => { assertFeatureSender(event); return meetingMode.snapshot() })
    loggedHandle('meeting-mode:start', (event, value: unknown, surface: unknown) => {
      assertFeatureSender(event, true)
      const target = z.enum(['meeting', 'game']).default('meeting').parse(surface)
      return meetingMode.start(meetingModeSettingsSchema.parse(value), target)
    })
    loggedHandle('meeting-mode:update', (event, value: unknown, surface: unknown, id: unknown) => {
      assertFeatureSender(event, true)
      return meetingMode.update(meetingModeSettingsSchema.parse(value), z.enum(['game', 'meeting']).parse(surface), z.uuid().parse(id))
    })
    loggedHandle('meeting-mode:stop', (event, id: unknown) => {
      assertFeatureSender(event)
      return meetingMode.stop(z.uuid().optional().parse(id))
    })
    loggedHandle('meeting-mode:set-paused', (event, value: unknown, id: unknown) => {
      assertFeatureSender(event)
      return meetingMode.setPaused(z.boolean().parse(value), z.uuid().optional().parse(id))
    })
    stopSessions = async () => {
      inputPreview?.abort.abort()
      await Promise.all([sessions.stopCurrent(), browserSessions.stopCurrent(), meetingMode.stop()])
      await Promise.all([desktopEngine.stop(), browserEngine.stop()])
    }
    const offline = new OfflineManager({
      python: createEngineLaunchSpec({ isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath }).command,
      modelRoot: resourceEnvironment.NOLA_TRANSLATOR_MODEL_DIR,
      runtimeRoot: runtimes.directory,
      appVersion: app.getVersion(), runtimes,
      network: () => settings.current().network,
      diagnostic: logDiagnostic,
      models: (request, signal, progress) => {
        const directories = runtimes.selectedDirectories(settings.current().compute)
        const spec = createEngineLaunchSpec({
          isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath,
          managedEngineDirectory: directories.engine, managedCrispDirectory: directories.crisp, managedOnnxDirectory: directories.onnx,
          module: 'nola_translator_engine.offline_models',
        })
        return runOfflineModelWorker({ ...spec, env: { ...resourceEnvironment,
          NOLA_TRANSLATOR_LLAMA_DIR: directories.llama ?? '',
        } }, request, signal, progress)
      },
      reserve: () => {
        if (activity.snapshot().owner || sessions.busy || componentInstalling || preparation) throw new Error('sessionAlreadyRunning')
        componentInstalling = true
        return async () => {
          try {
            await runtimes.recheck()
            currentDirectories = JSON.stringify(runtimes.selectedDirectories(launchCompute))
            if (!quitting) await engine!.start()
          } finally { componentInstalling = false }
        }
      },
      beforeInstall: async () => {
        if (engine!.currentState === 'ready') {
          const resources = await engine!.request({ protocolVersion: 1, type: 'listResources', requestId: `offline-check-${randomUUID()}` }, 'resources')
          if (resources.resources.some(resource => resource.state === 'running' || resource.state === 'paused' || resource.state === 'cancelling')) throw new Error('resourceBusy')
        }
        await engine!.stop()
      },
    })
    disposeOfflineIpc = registerOfflineIpc(offline, () => mainWindow, whenRuntimeReady)
    screenOcr = new BackendScreenOcr({
      backend: () => backend ?? undefined, ensureBackend: ensureRealtimeBackend, settings: () => settings.current(),
      changed: resource => {
        for (const window of BrowserWindow.getAllWindows()) sendToRenderer(window, 'engine:event', {
          protocolVersion: 1, type: 'resourceChanged', requestId: randomUUID(), resource,
        })
      },
    })
    disposeIpc = registerEngineIpc(
      engine,
      getOverlayWindow,
      (provider) => credentials.get(provider),
      meetings,
      () => settings.current(),
      config => prepareEnvironment(true, config),
      starting => { sessionStarting = starting },
      whenRuntimeReady,
      () => { sessionActive = false },
      sessions,
      config => browserConnection!.prepareCaptionService(config),
      resourceId => sessions.usesBackendResource(resourceId) || browserSessions.usesBackendResource(resourceId)
        || meetingMode.usesResource(resourceId) || (gateway?.resourceInUse(resourceId) ?? false),
      async () => {
        await ensureRealtimeBackend()
        if (!backend?.ready) return []
        const response = await fetch(new URL('/api/v2/audio/processes', backend.baseUrl), {
          headers: backend.authorizationHeader(), signal: AbortSignal.timeout(5_000),
        })
        if (!response.ok) return []
        const { processes } = z.object({ processes: z.array(z.object({ name: z.string(), pid: z.number().int().positive(), selection_id: z.string().nullable() })) }).parse(await response.json())
        return processes.flatMap(item => item.selection_id ? [{
          name: `${item.name} (${item.pid})`, deviceId: `process:${item.selection_id}`, kind: 'processAudio' as const, isDefault: false,
        }] : [])
      },
      async (resourceId, action, source) => {
        if (resourceId === 'python-opencv' && action === 'remove') {
          const ocr = gateway?.snapshot().services.ocr?.model
          if (activity.has('screen-translation') || activity.has('comic-translation')
            || (ocr?.startsWith('resource:') && gateway?.resourceInUse(ocr.slice(9)))) {
            throw new Error('resourceInUse')
          }
        }
        if (!isManagedComicVisualResource(resourceId)) return undefined
        if (!screenOcr) throw new Error('backendUnavailable')
        const status = action === 'install' || action === 'resume' ? await screenOcr.install(resourceId, source)
          : action === 'remove' ? await screenOcr.remove(resourceId) : await screenOcr.cancel(resourceId)
        const resource = status.resource
        if (!resource) throw new Error('resourceUnavailable')
        return resource
      },
    )
    const browserMtBinding = () => browserTextModel(settings.current(), gateway?.snapshot())
    const browserMtUnavailable = () => {
      const current = settings.current()
      return needsPreloadedModel(current.modelGateway, followGatewayBinding(current, 'mt')) && !gateway?.isRunning
        ? 'gatewayNotRunning' as const : 'browserTextModelUnavailable' as const
    }
    browserConnection = new BrowserConnection({ receiveSubtitles: draft => {
      if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoadingMainFrame()) throw new Error('browserConnectionUnavailable')
      showMainWindow()
      mainWindow.webContents.send('browser:subtitles', draft)
    }, engine: browserEngine, sessions: browserSessions, activity, useGateway: true, getSystemTextScale,
      inferCapability: async (request, signal) => {
        if (!gateway) throw new Error('realtimeBackendUnavailable')
        if (request.type === 'generate') {
          const lease = await gateway.acquireLanguageModel(request.model)
          let failure: unknown
          try {
            const text = await generateGatewayText(lease, { model: lease.model('auto'), messages: request.messages,
              abortSignal: AbortSignal.any([signal, lease.signal]), maxOutputTokens: lease.profile.maxOutputTokens })
            return { text }
          } catch (error) { failure = error; throw error }
          finally { lease.release(failure) }
        }
        const kind = request.type === 'transcribe' ? 'asr' : 'tts'
        const model = request.model ?? followGatewayBinding(settings.current(), kind)
        if (!model) throw new Error('modelUnavailable')
        return gateway.infer({ id: randomUUID(), kind, model,
          ...(request.type === 'transcribe' ? { audio: request.audio, source: request.sourceLanguage ?? 'auto' }
            : request.type === 'synthesize' ? { text: request.text, voice: request.voice } : {}) }, signal, request.type === 'voices')
      },
      openAsrStream: async (request, signal, emit) => {
        await ensureRealtimeBackend()
        if (!backend?.ready) throw new Error('realtimeBackendUnavailable')
        const current = settings.current()
        const binding = request.model ?? followGatewayBinding(current, 'asr')
        if (!binding || !isModelEnabled(current, 'asr', binding)) throw new Error('modelDisabled')
        if (bindingIsLocal(binding)) {
          if (!gateway) throw new Error('gatewayNotReady')
          gateway.requireLocalBinding('asr', binding, current)
        }
        const provider = backendCloudAsr(binding)
        const recognition = recognitionFieldsOf({ ...current.recognition, ...(provider ? { provider } : {}) }).recognitionOptions
        const stream = await openBackendAsrStream(backend, binding, signal, emit,
          provider ? backendAsrHeaders({ ...recognition, apiKey: await credentials.get(`${provider}-asr`) }) : {})
        try { await stream.request({ op: 'session.open', session: request.id, language: request.sourceLanguage ?? 'auto', silenceMs: 800, manual: false, maxSegmentMs: 10000 }) }
        catch (error) { stream.close(); throw error }
        return stream
      },
      textTranslationAvailable: () => browserMtBinding() ? true : browserMtUnavailable(),
      textTranslationConcurrency: () => gatewayConcurrency(browserMtBinding(), settings.current().modelGateway.concurrency?.mt),
      textTranslationIsLocal: () => bindingIsLocal(browserMtBinding() ?? ''),
      translateText: async ({ text, sourceLanguage, targetLanguage, glossary }, signal) => {
        const model = browserMtBinding()
        if (!model || !gateway) throw new Error(browserMtUnavailable())
        return (await gateway.infer({ kind: 'mt', id: randomUUID(), model, text, source: sourceLanguage, target: targetLanguage, glossary }, signal)).text
      },
      prepareCascade: async config => {
        const catalog = (await gateway?.snapshotWithCatalog())?.availableModels
        const asr = catalog?.asr?.some(item => item.binding === config.recognitionBinding)
        const mt = !config.targetLanguages.length || catalog?.mt?.some(item => item.binding === config.translationBinding)
        return asr && mt ? { state: 'ready' } : { state: 'failed', code: 'modelUnavailable' }
      },
      prepareS2s: async model => {
        const current = settings.current()
        if (!aliyunConnectionReady(current, await credentials.has('aliyun-asr'))) return { state: 'failed', code: 's2sConfigurationMissing' }
        if (current.translation.targetLanguage === NO_TRANSLATION_LANGUAGE) return { state: 'failed', code: 'invalidConfiguration' }
        await ensureRealtimeBackend()
        if (!backend?.ready) return { state: 'failed', code: 'realtimeBackendUnavailable' }
        const client = new BackendSession(backend, { onEvent: () => {} })
        try { return (await client.models()).has(model) ? { state: 'ready' } : { state: 'failed', code: 'modelUnavailable' } }
        finally { client.close() }
      }, integrations: new BrowserIntegrations({ localAppData: process.env.LOCALAPPDATA ?? app.getPath('userData'), userData: app.getPath('userData') }), getSettings: () => settings.current(), setEnabled: async enabled => {
      const saved = await settings.update({ browserConnection: { enabled } })
      for (const window of BrowserWindow.getAllWindows()) sendToRenderer(window, 'settings:changed', saved)
    } })
    void browserConnection.initialize(initialSettings.browserConnection.enabled).catch(error => console.error('browser connection initialization failed', error))
    closeBehavior = () => settings.current().closeBehavior
    // These handlers must be registered before the first window exists: the renderer asks for
    // both snapshots as soon as it mounts, and an invoke that wins the race against late
    // registration is rejected by Electron with "No handler registered".
    const directLaunch = async (model: string, options: { requiresImages?: boolean } = {}) => {
        await whenRuntimeReady()
        const compute = { ...settings.current().compute }
        if (model.startsWith('resource:')) {
          if (componentInstalling) throw new Error('Runtime installation is in progress')
          if (engine!.currentState !== 'ready') await engine!.start()
          const inventory = await engine!.request({ protocolVersion: 1, type: 'listResources', requestId: randomUUID() }, 'resources')
          const resourceId = model.slice(9)
          const resource = inventory.resources.find(item => item.resourceId === resourceId)
          if (!resource) throw new Error('Selected model is not installed')
          const modelWeightBytes: Record<string, number> = {
            'index-translate-2b-q4-k-m': 1_312_164_352,
            'index-translate-9b-q4-k-m': 5_780_090_304,
            'index-translate-35b-a3b-q4-k-m': 21_713_462_400,
          }
          const legacyVisionModel = INDEX_TRANSLATE_MODEL_IDS.includes(resourceId as typeof INDEX_TRANSLATE_MODEL_IDS[number]) &&
            !resource.installed && (modelWeightBytes[resourceId] ?? Number.MAX_SAFE_INTEGER) <= resource.installedBytes
          if (legacyVisionModel && options.requiresImages) {
            if (resource.state === 'idle') {
              await engine!.request({ protocolVersion: 1, type: 'manageResource', requestId: randomUUID(), resourceId,
                action: 'install', network: await resolveModelNetwork(settings.current().network) }, 'resourceActionResult')
            }
            if (resource.state === 'failed') throw new Error('NOLA_IMAGE_PROJECTOR_DOWNLOAD_FAILED')
            throw new Error('NOLA_IMAGE_PROJECTOR_DOWNLOAD_STARTED')
          }
          if (!resource.installed && !legacyVisionModel) throw new Error('Selected model is not installed')
          const loader = modelEngines(resource)[0]
          if (resource.kind === 'translationModel' && (loader === 'pytorch' || loader === 'llama' || loader === 'crisp' || loader === 'onnx')) compute.translationEngine = loader
          else if (loader && loader !== 'onnx') compute.recognitionEngine = loader
        }
        const directories = runtimes.selectedDirectories(compute)
        return { ...createEngineLaunchSpec({ isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath,
          managedEngineDirectory: directories.engine, managedCrispDirectory: directories.crisp, managedOnnxDirectory: directories.onnx, module: 'nola_translator_engine.local_call' }),
          env: { ...resourceEnvironment, NOLA_TRANSLATOR_LLAMA_DIR: directories.llama ?? '', NOLA_TRANSLATOR_RUN_LOG_STDERR: '1' } }
    }
    let gatewayLease: FeatureLease | null = null
    let gatewayStarting: Promise<unknown> | null = null
    const stopGateway = async () => {
      const current = settings.current()
      const keepOnDemand = current.modelGateway.loadMode !== 'direct'
      if (!keepOnDemand) {
        if (needsPreloadedModel(current.modelGateway, screenTranslationModel(screenConfigSchema.parse({}), current))) {
          await gameTranslation?.stop()
          await gameUnity?.stop()
        }
        await screenTranslation?.stop()
        if (browserSessions.usesLocalModels) await browserConnection?.stopCaptionService()
        await Promise.all([sessions, browserSessions].filter(controller => controller.usesLocalModels).map(controller => controller.stopCurrent()))
      }
      const pending = gatewayStarting
      await gateway!.stop(keepOnDemand)
      if (pending) await pending.catch(() => undefined)
      gatewayLease?.release()
      gatewayLease = null
    }
    ttsRuntime = await createTtsRuntime(dataRoot, {
      inventory: async binding => {
        await ensureRealtimeBackend()
        if (!backend?.ready) throw new Error('voiceInventoryUnavailable')
        const result = await inferBackendModel(backend, { id: randomUUID(), kind: 'tts', model: binding }, AbortSignal.timeout(120_000), { inspect: true })
        return result?.voiceInventory ?? result?.voices?.map(id => ({ id, name: id })) ?? []
      },
      settings: () => settings.current(), credential: provider => credentials.get(provider),
      resources: async () => {
        await whenRuntimeReady()
        if (engine!.currentState !== 'ready') await engine!.start()
        return (await engine!.request({ protocolVersion: 1, type: 'listResources', requestId: randomUUID() }, 'resources')).resources
      },
    })
    gateway = new ModelGateway({
      hasCredential: provider => credentials.has(provider),
      tts: ttsRuntime.orchestrator,
      ocr: screenOcr,
      configureBackendLoading: async (mode, models, signal) => {
        if (!models.length && !backend?.ready) return
        await ensureRealtimeBackend()
        if (!backend?.ready) throw new Error('realtimeBackendUnavailable')
        await backendGatewayControl(backend, 'loading-policy', { mode, models }, signal)
      },
      loadBackend: async (kind, binding, signal) => {
        await ensureRealtimeBackend()
        if (!backend?.ready) throw new Error('realtimeBackendUnavailable')
        await backendGatewayControl(backend, 'load', { kind, model: binding.slice(9) }, signal)
      },
      backendInstances: async () => backend?.ready ? backendGatewayInstances(backend, AbortSignal.timeout(2000)) : [],
      openBackendAsr: async (binding, signal, emit) => {
        await ensureRealtimeBackend()
        if (!backend?.ready) return
        const provider = backendCloudAsr(binding)
        const options = provider ? recognitionFieldsOf({ ...settings.current().recognition, provider }).recognitionOptions : undefined
        const headers = provider ? backendAsrHeaders({ ...options, apiKey: await credentials.get(`${provider}-asr`) }) : {}
        return openBackendAsrStream(backend, binding, signal, emit, headers)
      },
      inferBackend: async (request, signal, options) => {
        await ensureRealtimeBackend()
        const mimo = request.kind === 'tts' && request.model === MIMO_TTS_BINDING
        const asr = request.kind === 'asr' ? backendCloudAsr(request.model) : undefined
        const current = settings.current()
        if (backend?.ready) {
          if (asr) {
            const recognition = recognitionFieldsOf({ ...current.recognition, provider: asr }).recognitionOptions
            return inferBackendModel(backend, request, signal, options, undefined, undefined,
              backendAsrHeaders({ ...recognition, apiKey: await credentials.get(`${asr}-asr`) }))
          }
          if (request.kind === 'mt') return inferBackendMt(backend, request, signal, options, current, readMtCredential, openPlanTranslation, gateway?.readyMtBackup)
          return inferBackendModel(backend, request, signal, options, mimo ? await credentials.get('mimo-tts') : undefined)
        }
      },
      createLanguageModel: (services, binding, signal) => createGatewayLanguageModel({
        ...services,
        getChatGptPlanToken: sourceId => {
          if (!settings.current().modelWorkspace?.connections.some(source => source.id === sourceId && source.service === CHATGPT_PLAN_SERVICE)) {
            throw new Error('CHATGPT_SIGN_IN_REQUIRED')
          }
          return chatGptPlan.accessToken(sourceId)
        },
        openLocalLanguageModel: async (resourceId, localSignal, contextWindow) => {
          await ensureRealtimeBackend()
          const concurrency = gatewayConcurrency(`resource:${resourceId}`, settings.current().modelGateway.concurrency?.llm)
          if (!backend?.ready) throw new Error('realtimeBackendUnavailable')
          const connection = await openBackendLanguageModel(backend, resourceId, localSignal, concurrency, contextWindow)
          if (!connection) throw new Error('modelUnavailable')
          return connection
        },
      }, binding, signal),
      getSettings: () => settings.current(), directLaunch,
      listResources: async () => {
        await whenRuntimeReady()
        if (engine!.currentState !== 'ready') await engine!.start()
        return (await engine!.request({ protocolVersion: 1, type: 'listResources', requestId: randomUUID() }, 'resources')).resources
      },
      getCredential: provider => credentials.get(provider),
      getKey: () => credentials.get('model-gateway'), setKey: value => credentials.set('model-gateway', value),
      chatGptPlanPresence,
      onChanged: snapshot => {
        for (const window of BrowserWindow.getAllWindows()) sendToRenderer(window, 'model-gateway:changed', snapshot)
        if (snapshot.state === 'failed' || snapshot.state === 'stopped') { gatewayLease?.release(); gatewayLease = null }
      },
    })
    registerVoiceLibraryIpc(ttsRuntime, { handle: loggedHandle,
      authorize: event => assertFeatureSender(event, true), infer: (request, signal) => gateway!.infer(request, signal) })
    loggedHandle('cloud-model:chatgpt-plan', (event, raw: unknown) => {
      assertFeatureSender(event, true)
      return chatGptPlan.handle(chatGptPlanRequest.parse(raw))
    })
    loggedHandle('nola-account:command', (event, action: unknown) => {
      assertFeatureSender(event, true)
      return nolaAccount.command(nolaAccountAction.parse(action))
    })
    loggedHandle('nola-account:subscriber-avatars', (event, input: unknown) => {
      assertFeatureSender(event, true)
      return nolaAccount.listSubscriberAvatars(input)
    })
    loggedHandle('nola-account:feedback-upload', (event, input: unknown) => {
      assertFeatureSender(event, true)
      return nolaAccount.uploadFeedbackMedia(input)
    })
    loggedHandle('nola-account:feedback-submit', (event, input: unknown) => {
      assertFeatureSender(event, true)
      return nolaAccount.submitFeedback(input)
    })
    loggedHandle('nola-account:feedback-mentions', (event, input: unknown) => {
      assertFeatureSender(event, true)
      return nolaAccount.searchFeedbackMentions(input)
    })
    loggedHandle('app:is-mainland-china', event => {
      assertFeatureSender(event, true)
      return isMainlandChina()
    })
    loggedHandle('cloud-model:list', async (event, raw: unknown) => {
      assertFeatureSender(event, true)
      const request = cloudModelListRequestSchema.parse(raw)
      const current = settings.current()
      const savedEndpoint = current.modelWorkspace?.connections.find(source => source.id === request.sourceId && source.capability === 'LLM')?.endpoint
        || customModelsOf(current.translation).find(model => customCredentialSlot(model.id, current.modelWorkspace) === customCredentialSlot(request.sourceId))?.endpoint
      const key = request.key.trim() || (savedEndpoint && URL.canParse(savedEndpoint) && URL.canParse(request.endpoint)
        && new URL(savedEndpoint).origin === new URL(request.endpoint).origin
        ? await credentials.get(customCredentialSlot(request.sourceId)) : '')
      return fetchCloudChatModels(request, key, AbortSignal.timeout(15_000))
    })
    loggedHandle('cloud-model:probe', async (event, raw: unknown) => {
      assertFeatureSender(event, true)
      const request = cloudModelProbeRequestSchema.parse(raw)
      const { capability, binding } = request
      const signal = AbortSignal.timeout(25_000)
      if (capability === 'LLM' && /^custom:[a-zA-Z0-9_-]{1,64}$/.test(binding)) {
        await probeCloudLanguageModel(binding, settings.current(), provider => credentials.get(provider),
          (model, probe) => gateway!.acquireLanguageModel(model, probe), signal)
        return {}
      }
      const directSlot = directSpeechSlot(binding)
      if (capability === 'S2S' && (directSlot || REALTIME_S2S_MODELS.some(model => model === binding))) {
        const key = (await credentials.get(directSlot ?? 'aliyun-asr')).trim()
        if (!key) throw cloudModelError('CLOUD_MODEL_KEY_REQUIRED')
        if (!directSlot && !settings.current().recognition.aliyunWorkspaceId) throw cloudModelError('CLOUD_MODEL_WORKSPACE_REQUIRED')
        await ensureRealtimeBackend()
        if (!backend?.ready) throw new Error('realtimeBackendUnavailable')
        await probeBackendS2s(backend, binding, settings.current().recognition, key, signal)
        return {}
      }
      const speech = astrBotSpeechPresetForBinding(binding)
      if (capability === 'ASR' && request.audio && (backendCloudAsr(binding) || speech?.capability === 'ASR')) {
        const provider = backendCloudAsr(binding)
        if (provider && !(await credentials.get(`${provider}-asr`)).trim()) throw cloudModelError('CLOUD_MODEL_KEY_REQUIRED')
        if (provider === 'aliyun' && !settings.current().recognition.aliyunWorkspaceId) throw cloudModelError('CLOUD_MODEL_WORKSPACE_REQUIRED')
        await gateway!.infer({ id: randomUUID(), kind: 'asr', model: binding, audio: request.audio, source: 'auto' }, signal, false, true)
        return {}
      }
      if (capability === 'MT' && binding.startsWith('cloud:') && backendCloudMt(binding)) {
        const result = await gateway!.infer({ id: randomUUID(), kind: 'mt', model: binding, text: 'Hello.', source: 'en', target: 'zh' }, signal, false, true)
        if (!result.text.trim()) throw cloudModelError('CLOUD_MODEL_NO_TRANSLATION')
        return {}
      }
      if (capability === 'TTS' && request.text && speech?.capability === 'TTS') {
        if (binding === MIMO_TTS_BINDING && !(await credentials.get('mimo-tts')).trim()) throw cloudModelError('CLOUD_MODEL_KEY_REQUIRED')
        const voice = request.voice?.trim()
        let result
        try {
          result = await gateway!.infer({ id: randomUUID(), kind: 'tts', model: binding, text: request.text, voice,
            voiceRef: request.voiceRef, target: request.targetLanguage ?? settings.current().translation.targetLanguage }, signal, false, true)
        } catch (error) {
          throw cloudModelProbeError(error, signal)
        }
        if (!result.audio?.startsWith('data:audio/')) throw cloudModelError('CLOUD_MODEL_NO_AUDIO')
        return { audio: result.audio }
      }
      throw new Error('Cloud model is not configured')
    })
    loggedHandle('feature-activity:snapshot', event => { assertFeatureSender(event); return activity.snapshot() })
    loggedHandle('feature-activity:stop', event => { assertFeatureSender(event); return activity.stop() })
    loggedHandle('model-gateway:status', async () => {
      const snapshot = await gateway!.snapshotWithCatalog()
      const supervisor = backend
      if (!supervisor?.ready) return snapshot
      const requests = await Promise.allSettled(['capabilities', 'instances'].map(async route => {
        const response = await fetch(new URL(`/api/v2/gateway/${route}`, supervisor.baseUrl), {
          headers: supervisor.authorizationHeader(), signal: AbortSignal.timeout(2000),
        })
        if (!response.ok) throw new Error('Realtime gateway unavailable')
        return response.json()
      }))
      const [models, instances] = requests
      if (models.status !== 'fulfilled' || instances.status !== 'fulfilled') return snapshot
      return { ...snapshot, realtime: { models: models.value.models, instances: instances.value.instances } }
    })
    loggedHandle('model-gateway:start', async event => {
      assertFeatureSender(event, true)
      if (activity.has('model-gateway') && gateway!.snapshot().state === 'running') return gateway!.snapshot()
      const lease = activity.acquire('model-gateway', stopGateway)
      gatewayLease = lease
      const task = gateway!.start()
      gatewayStarting = task
      try { const snapshot = await task; lease.running(); return snapshot }
      catch (error) { lease.release(); throw error }
      finally { if (gatewayStarting === task) gatewayStarting = null }
    })
    loggedHandle('model-gateway:stop', async event => { assertFeatureSender(event, true); await stopGateway(); return gateway!.snapshot() })
    loggedHandle('model-gateway:reveal-key', event => { assertFeatureSender(event, true); return gateway!.revealKey() })
    loggedHandle('model-gateway:rotate-key', event => { assertFeatureSender(event, true); return gateway!.rotateKey() })
    const wordRules = new WordRulesStore(join(dataRoot, 'word-rules.json'), event => {
      for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('word-rules:changed', event)
      void screenTranslation?.refreshWordRules().catch(error => console.error('[screen.words]', error))
      void gameTranslation?.refreshWordRules().catch(error => console.error('[game.words]', error))
    })
    const textProcessing = new TextProcessing(join(dataRoot, 'text-processing.json'), async () => {
      await ensureRealtimeBackend()
      return backend?.ready ? backend : null
    }, () => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('text-processing:changed', textProcessing.snapshot())
      }
      void screenTranslation?.refreshGlossary().catch(error => console.error('[screen.text-processing]', error))
      void gameTranslation?.refreshGlossary().catch(error => console.error('[game.text-processing]', error))
    }, issue => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      if (mainWindow.isVisible() && !mainWindow.isMinimized()) mainWindow.webContents.send('text-processing:error', issue)
      else {
        const language = resolveUiLanguage(settings.current().uiLanguage, app.getLocale())
        showOverlayToast({ message: desktopText(language, `suite.${textProcessingErrorKey(issue.reason)}`) }, overlayWindow ?? mainWindow)
      }
    }, async library => {
      const current = await glossary.snapshot()
      const document = await glossary.command({
        operationId: randomUUID(), expectedRevision: current.revision, command: { action: 'mergeLibrary', library },
      })
      if (backend?.ready && (sessions.busy || activity.has('meeting'))) {
        void syncRealtimeGlossary(backend, document).catch(() => textProcessing.report({ feature: 'glossary', reason: 'backend' }))
      }
    })
    const processingNoticeTimer = setInterval(() => {
      if (backend?.ready && (activity.has('interpretation') || activity.has('meeting'))) {
        void textProcessing.receiveRealtimeIssues(backend).catch(() => {})
      }
    }, 1000)
    processingNoticeTimer.unref()
    app.once('will-quit', () => clearInterval(processingNoticeTimer))
    loggedHandle('text-processing:snapshot', async event => {
      if (gameTranslation?.ownsOverlay(event.sender.id)) {
        if (event.senderFrame !== event.sender.mainFrame || !isTrustedRendererUrl(event.sender.getURL(), __dirname)) throw new Error('Access denied')
      } else assertFeatureSender(event)
      await textProcessing.readReady()
      return textProcessing.snapshot()
    })
    loggedHandle('text-processing:save', (event, request: { key: string; value: unknown }) => {
      assertFeatureSender(event, true)
      return textProcessing.save(request.key, request.value)
    })
    loggedHandle('text-processing:preview', (event, request: { text: string; overrides?: Record<string, unknown> }) => {
      assertFeatureSender(event, true)
      return textProcessing.preview(request.text, request.overrides)
    })
    loggedHandle('word-rules:snapshot', event => {
      if (gameTranslation?.ownsOverlay(event.sender.id)) {
        if (event.senderFrame !== event.sender.mainFrame || !isTrustedRendererUrl(event.sender.getURL(), __dirname)) throw new Error('Access denied')
      } else assertFeatureSender(event)
      return wordRules.snapshot()
    })
    loggedHandle('word-rules:command', async (event, raw: unknown) => {
      assertFeatureSender(event, true)
      const document = await wordRules.command(wordRuleMutationSchema.parse(raw))
      if (backend?.ready && ['interpretation', 'meeting', 'browser-captions'].some(owner => activity.has(owner as 'interpretation' | 'meeting' | 'browser-captions'))) {
        try { await syncRealtimeGlossary(backend, await glossary.snapshot()) }
        catch { throw new Error('wordRulesSavedSyncFailed') }
      }
      return document
    })
    loggedHandle('word-rules:test', async (event, raw: unknown) => {
      assertFeatureSender(event, true)
      return resolveWordRules(await wordRules.snapshot(), wordRuleTestSchema.parse(raw))
    })
    const glossary = new GlossaryStore(join(dataRoot, 'glossary.json'), event => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('glossary:changed', event)
      void screenTranslation?.refreshGlossary().catch(error => console.error('[screen.glossary]', error))
      void gameTranslation?.refreshGlossary().catch(error => console.error('[game.glossary]', error))
    })
    loggedHandle('glossary:snapshot', event => { assertFeatureSender(event, true); return glossary.snapshot() })
    loggedHandle('glossary:command', async (event, request: unknown) => {
      assertFeatureSender(event, true)
      const mutation = glossaryMutationSchema.parse(request)
      const document = await glossary.command(mutation)
      if (backend?.ready && (sessions.busy || activity.has('meeting'))) {
        try { await syncRealtimeGlossary(backend, document) }
        catch { throw new Error('realtimeGlossarySavedSyncFailed') }
      }
      return document
    })
    loggedHandle('glossary:test', async (event, request: unknown) => {
      assertFeatureSender(event, true)
      return resolveGlossaryTerms(await glossary.snapshot(), glossaryTestSchema.parse(request))
    })
    const comicModelConfigSignature = () => {
      const { translation, compute, modelWorkspace } = settings.current()
      const cloudModels = modelWorkspace?.connections.filter(connection => connection.capability === 'LLM')
      return createHash('sha256').update(JSON.stringify({ translation, compute, cloudModels, localChat: modelWorkspace?.localChat })).digest('hex')
    }
    comicTranslation = new ComicTranslation({
      activity, modelConfigSignature: comicModelConfigSignature,
      mainDir: __dirname, getMainWindow: () => mainWindow,
      backend: async () => { await ensureRealtimeBackend(); if (!backend?.ready) throw new Error('backendUnavailable'); return backend },
      glossary: () => glossary.snapshot('enabled'), wordRules: () => wordRules.snapshot(),
      textProcessingDocument: () => textProcessing.snapshot(),
      translate: (input, signal) => translateComicPage({ gateway: gateway!, modelConfigSignature: comicModelConfigSignature, glossary: () => glossary.snapshot('enabled'), wordRules: () => wordRules.snapshot(), textProcessing }, input, signal),
      publish: event => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('comic:changed', event) },
    })
    let lastScreenStatus = ''
    screenTranslation = new ScreenTranslation({
      textProcessing,
      wordRules: () => wordRules.snapshot(),
      glossary: () => glossary.snapshot('enabled'),
      mainDir: __dirname, configPath: join(dataRoot, 'screen-translation.json'),
      gatewaySnapshot: () => gateway!.snapshot(),
      refreshModels: () => gateway!.snapshotWithCatalog(),
      getMainWindow: () => mainWindow,
      prepareOcr: async language => gateway!.acquireOcr(language), inferOcr: (request, signal) => gateway!.inferOcr(request, signal),
      captureScreen: (request, signal) => screenOcr!.capture(request, signal),
      releaseScreenCapture: sessionId => screenOcr!.releaseCapture(sessionId),
      settings: () => settings.current(), inferModel: (request, signal) => gateway!.infer(request, signal), activity,
      publish: snapshot => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('screen:changed', snapshot)
        if (lastScreenStatus !== snapshot.status) { lastScreenStatus = snapshot.status; tray?.refresh() }
      },
    })
    gameTranslation = new GameTranslation({
      textProcessing,
      wordRules: () => wordRules.snapshot(),
      records: meetings,
      mainDir: __dirname,
      hookRoot: join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build'), 'game-hook'),
      configPath: join(dataRoot, 'game-translation.json'), screen: screenTranslation,
      settings: () => settings.current(), gatewaySnapshot: () => gateway!.snapshotWithCatalog(),
      inferModel: (request, signal) => gateway!.infer(request, signal),
      glossary: () => glossary.snapshot('enabled'), getMainWindow: () => mainWindow, activity,
      publish: snapshot => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('game:changed', snapshot) },
    })
    gameUnity = new GameUnity({
      bundleRoot: join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build'), 'game-unity'),
      activity,
      translate: (text, from, to, signal) => gameTranslation!.inferUnityText(text, from, to, signal),
      checkModel: () => gameTranslation!.checkTranslationModel(),
      publish: snapshot => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('game:unity-changed', snapshot) },
    })
    loggedHandle('game:snapshot', event => {
      if (gameTranslation?.ownsOverlay(event.sender.id)) {
        if (event.senderFrame !== event.sender.mainFrame || !isTrustedRendererUrl(event.sender.getURL(), __dirname)) throw new Error('Access denied')
      } else assertFeatureSender(event, true)
      return gameTranslation!.snapshot()
    })
    loggedHandle('game:sources', event => { assertFeatureSender(event, true); return gameTranslation!.sources(true) })
    loggedHandle('game:command', (event, command: unknown) => { assertFeatureSender(event, true); return gameTranslation!.command(command) })
    loggedHandle('game:choose-unity-directory', async event => {
      assertFeatureSender(event, true)
      const owner = BrowserWindow.fromWebContents(event.sender)
      if (!owner) throw new Error('Access denied')
      const result = await dialog.showOpenDialog(owner, { properties: ['openDirectory', 'dontAddToRecent'] })
      return result.canceled ? null : result.filePaths[0] ?? null
    })
    loggedHandle('game:inspect-unity-directory', async (event, path: unknown) => {
      assertFeatureSender(event, true)
      const inspection = await inspectUnityDirectory(unityPathSchema.parse(path))
      return inspection.status === 'unrecognized'
        ? { ...inspection, failure: diagnoseGameFailure({ source: 'unity', operation: 'inspectDirectory' }, inspection.reason) }
        : inspection
    })
    loggedHandle('game:unity-snapshot', (event, path: unknown) => {
      assertFeatureSender(event, true)
      return gameUnity!.snapshot(unityPathSchema.parse(path))
    })
    loggedHandle('game:unity-prepare', (event, path: unknown) => {
      assertFeatureSender(event, true)
      return gameUnity!.prepare(unityPathSchema.parse(path))
    })
    loggedHandle('game:unity-restore', (event, path: unknown) => {
      assertFeatureSender(event, true)
      return gameUnity!.restore(unityPathSchema.parse(path))
    })
    loggedHandle('game:unity-connect', (event, options: unknown) => {
      assertFeatureSender(event, true)
      return gameUnity!.connect(unityConnectionSchema.parse(options))
    })
    loggedHandle('game:unity-control', (event, command: unknown) => {
      assertFeatureSender(event, true)
      return gameUnity!.control(unityControlSchema.parse(command))
    })
    // Warm the home feed without blocking startup. The home page handles errors and retries.
    void listRecentReleases().catch(() => {})
    createMainWindow(initialSettings)
    desktopData = new DesktopDataManager(dataRoot, encryption, app.getVersion(), () => activeModelRoot)
    flushDesktopData = async () => { await Promise.all([settings.flush(), credentials.flush(), glossary.flush(), wordRules.flush(), textProcessing.flush(), meetings.flush()]) }
    disposeDesktopDataIpc = registerDesktopDataIpc(desktopData, {
      getWindow: () => mainWindow,
      busy: () => quitting || activity.snapshot().owner !== null || !!gameTranslation?.busy || componentInstalling || readPendingDataMigration() !== null,
      clearCache: () => clearIdleCache(dataRoot, activeModelRoot),
      selectRoot: writeDataRootPointer,
    })
    disposeAppIpc = registerAppIpc({
      meetingModel: binding => gateway!.acquireLanguageModel(binding),
      isDevelopmentBuild: !app.isPackaged,
      settings,
      initialSettings,
      beforeSettingsChange: async patch => {
        gateway?.assertSettingsChange(patch)
        const appearance = patch.appearance
        if (!appearance) return
        const wantsCustomization =
          (appearance.themeId !== undefined && appearance.themeId !== DEFAULT_APPEARANCE.themeId) ||
          Object.values(appearance.palette ?? {}).some(color => color != null) ||
          Object.values(appearance.typography ?? {}).some(style =>
            (style?.font !== undefined && style.font !== 'system') || style?.size != null) ||
          (appearance.importedThemes?.length ?? 0) > 0 ||
          appearance.customTheme != null
        if (wantsCustomization && !await nolaAccount.hasAppearanceAccess(true)) {
          throw new Error('NOLA_PLUS_REQUIRED')
        }
      },
      settingsChanged: async patch => {
        browserConnection?.publishAppearance()
        tray?.refresh()
        if (patch && Object.keys(patch).every(key => key === 'theme' || key === 'appearance' || key === 'onboardingStatus')) return
        if (!gateway) return
        if (gateway.snapshot().state === 'running') await gateway.reconfigure()
        const snapshot = await gateway.snapshotWithCatalog()
        for (const window of BrowserWindow.getAllWindows()) sendToRenderer(window, 'model-gateway:changed', snapshot)
      },
      meetings,
      audioProtocol: `${MEETING_AUDIO_SCHEME}://`,
      credentials,
      chatGptPlanPresence,
      engine,
      getOverlayWindow,
      isScreenToolbar: sender => screenTranslation?.ownsToolbar(sender) === true,
      getMainWindow: () => mainWindow,
      showOverlayToast,
      dismissOverlayToast: source => {
        if (source !== overlayToastWindow) return
        if (overlayToastTimer) clearTimeout(overlayToastTimer)
        overlayToastTimer = null
        pendingOverlayToasts.length = 0
        if (!source.isDestroyed()) source.hide()
      },
      triggerOverlayToastAction: (source, actionId) => {
        if (source !== overlayToastWindow || actionId !== 'retry-session') return
        if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send('app:overlay-toast-action', actionId)
      },
    })
    desktopEngine.on('event', (event) => {
      if (event.type === 'liveInput') sharing.syncClock(event.sessionId)
      if (event.type === 'caption' && !sessions.isBrowserEvent(event)) {
        obs.workspace(event.sessionId, event.segment)
        if (sessions.activeSessionId === event.sessionId) sharing.caption(event.sessionId, event.segment)
      }
      if (event.type === 'sessionStarted' && !sessions.isBrowserEvent(event)) sharing.begin('workspace', event.sessionId, workspaceTargets)
      if (event.type === 'sessionStopped' || event.type === 'status' && ['stopping', 'idle'].includes(event.code)) sharing.finish('workspace')
      if (event.type === 'status' && ['paused', 'listening'].includes(event.code)) sharing.pause('workspace', event.code === 'paused')
      if (event.type === 'sessionStopped' || event.type === 'sessionStarted' ||
        (event.type === 'status' && ['paused', 'stopping', 'idle'].includes(event.code))) obs.workspace()
      if (event.type === 'sessionStarted') {
        sessionActive = true
      }
      if (event.type === 'sessionStopped') {
        sessionActive = false
        ttsRuntime?.sessionVoices.close(event.sessionId)
      }
      if (event.type === 'caption' && event.segment.isFinal && !sessions.isBrowserEvent(event)) {
        void meetings.append(event.sessionId, event.segment).catch((error) =>
          console.error('meeting transcript write failed', error),
        )
      }
    })
    // A stopped engine owns no session, so the flag has to clear with it. Without this a
    // session that failed to stop leaves the flag set, and every later start is refused.
    desktopEngine.on('state', state => {
      if (state === 'failed' || state === 'recovering' || state === 'stopped') {
        obs.workspace()
        sharing.finish('workspace')
        sessionActive = false
      }
    })
    const workbench = registerWorkbench(() => mainWindow, __dirname, {
      videoRoot: dataRoot,
      videoVoice: request => ttsRuntime!.orchestrator.resolve(request),
      videoActivity: () => ['interpretation', 'meeting', 'game-translation', 'browser-captions'].some(owner => activity.snapshot().activities?.some(item => item.owner === owner)),
      videoGlossary: () => glossary.snapshot('enabled'),
      videoPrepare: textProcessing.prepare.bind(textProcessing),
      videoProcessing: async () => textProcessing.snapshot(),
      videoWordRules: async () => {
        const rules = await wordRules.snapshot()
        return textProcessing.snapshot().values['scene:video'] === false ? { ...rules, maskEnabled: false } : rules
      },
      videoSpeaker: () => createEngineLaunchSpec({
        isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath,
        managedOnnxDirectory: runtimes.selectedDirectories(settings.current().compute).onnx,
        managedEngineDirectory: runtimes.selectedDirectories(settings.current().compute).engine,
        module: 'nola_translator_engine.recognition.speaker',
      }),
      comicReader: comicTranslation,

      supportsComicImages: profileId => settings.current().translation.customModels?.some(profile => profile.id === profileId && profile.images === true) === true,
      getSettings: () => settings.current(), getCredential: provider => credentials.get(provider),
      workspace: new AgentWorkspace(join(dataRoot, 'local-call')),
      listDirectModels: async () => {
        const [snapshot, speech] = await Promise.all([gateway!.snapshotWithCatalog(), gateway!.batchSpeechModels()])
        const available = new Map([...Object.values(snapshot.availableModels ?? {}).flat(), ...speech]
          .map(model => [model.binding, { model: model.binding, name: model.name, kind: model.kind }]))
        return [...available.values()]
      },
      inferModel: async (request, signal, inspect) => {
        const scenario = request.scenario ?? 'tool'
        const prepared = request.kind === 'mt' && !request.image && request.text && !inspect
          ? await textProcessing.prepare(scenario, { model: request.model, text: request.text, source: request.source, target: request.target }, signal)
          : undefined
        if (prepared?.skip) return { text: prepared.text }
        if (prepared) request = { ...request, text: prepared.text }
        const protectedText = request.kind === 'mt' && request.text && !inspect && prepared?.protect !== false
          ? protectTranslation(await wordRules.snapshot(), request.text, request.source ?? 'auto', { scenario })
          : undefined
        if (request.kind === 'mt' && !request.image && request.glossary === undefined) {
          const library = await glossary.snapshot('enabled')
          const { terms } = resolveGlossaryTerms(library, {
            text: protectedText?.matchText ?? request.text ?? '', targetLanguage: request.target ?? 'zh',
            context: { scenario }, selection: { mode: prepared?.glossary === false ? 'off' : 'auto' },
          })
          request = { ...request, glossary: terms }
        }
        if (protectedText) {
          const result = await gateway!.infer({ ...request, text: protectedText.text }, signal, inspect)
          const output = protectedText.restore(result.text ?? '')
          return { ...result, text: prepared ? await prepared.finish(output) : output }
        }
        const result = await gateway!.infer(request, signal, inspect)
        return prepared ? { ...result, text: await prepared.finish(result.text) } : result
      },
      acquireLanguageModel: binding => gateway!.acquireLanguageModel(binding),
      releaseDirectModel: async () => {},
    }, activity)
    stopWorkbench = () => workbench.stop()
    requestQuit = () => {
      if (activity.snapshot().owner) { showMainWindow(); mainWindow?.webContents.send('app:quit-requested') }
      else app.quit()
    }
    loggedHandle('app:request-quit', event => { assertFeatureSender(event); requestQuit() })
    loggedHandle('app:confirm-quit', event => {
      assertFeatureSender(event, true)
      if (mainWindow && event.sender === mainWindow.webContents) app.quit()
    })
    tray = new NolaTray({ getSettings: () => settings.current(), getActivity: () => activity.snapshot(), show: showMainWindow, stop: () => activity.stop(), quit: () => requestQuit(),
      sharing: { active: () => sharing.active, stop: () => sharing.stop() },
      screenTranslation: {
        status: () => screenTranslation?.snapshot().status ?? 'ready',
        open: () => { showMainWindow(); mainWindow?.webContents.send('app:main-page-requested', '#/screen-translation') },
        pause: async () => { await screenTranslation?.pause() },
        resume: async () => { await screenTranslation?.resume() },
        stop: async () => { await screenTranslation?.stop() },
      },
    })
    await tray.initialize()
    void whenRuntimeReady().then(() => engine!.start()).catch((error) => {
      if (!quitting) console.error('engine environment initialization/start failed', error)
    })

    screen.on('display-metrics-changed', () => {
      if (!overlayWindow) return
      const display = screen.getDisplayMatching(overlayWindow.getBounds())
      overlayWindow.setBounds(computeOverlayBounds(settings.current().overlay.mode, display.workArea, overlayWindow.getBounds()))
    })

    app.on('activate', () => {
      if (!mainWindow || mainWindow.isDestroyed()) createMainWindow(settings.current())
      showMainWindow()
    })
  }).catch(error => { console.error('application startup failed', error); app.quit() })
}

app.on('window-all-closed', () => { if (quitting && !desktopData?.pending) app.quit() })
app.on('before-quit', (event) => {
  if (!quitting && comicTranslation && !comicQuitFlushed) {
    event.preventDefault()
    if (!comicQuitPending) {
      comicQuitPending = true
      void comicTranslation.flushRenderer().then(() => { comicQuitFlushed = true; app.quit() })
        .catch(error => { showMainWindow(); console.error('[comic.save]', error instanceof Error ? error.message : 'failed') })
        .finally(() => { comicQuitPending = false })
    }
    return
  }
  if (quitting && desktopData?.pending) { event.preventDefault(); return }
  if (quitting || !engine) return
  event.preventDefault()
  quitting = true
  disposeIpc?.()
  ipcMain.removeHandler('realtime:playback-ack')
  ipcMain.removeHandler('realtime:playback-ready')
  ipcMain.removeHandler('realtime:playback-device-lost')
  disposeAppIpc?.()
  disposeDesktopDataIpc?.()
  disposeRuntimeIpc?.()
  tray?.dispose()
  void Promise.allSettled([gameTranslation?.dispose(), gameUnity?.stop(), screenTranslation?.dispose(), comicTranslation?.dispose(), stopWorkbench?.(), stopSessions?.(), browserConnection?.dispose(), disposeOfflineIpc?.()])
    .then(results => {
      if (desktopData?.pending && results.some(result => result.status === 'rejected')) throw new Error('DATA_WRITERS_NOT_CLOSED')
    })
    .then(() => desktopData?.pending ? drainLoggedIpc() : undefined)
    .then(() => gateway?.dispose())
    .then(async () => { await llmTranslationRelay.close(); await ttsRuntime?.relay.close(); ttsRuntime?.sessionVoices.clear(); ttsRuntime?.library.close() })
    .finally(() => screenOcr?.dispose())
    .finally(async () => { await backendInitialization?.catch(() => {}); await backend?.stop() })
    .finally(() => engine!.stop())
    .finally(() => releaseVirtualCable().catch(error => logDiagnostic('audio.virtualCable.cleanup', { error })))
    .then(async () => { await flushDesktopData?.(); await desktopData?.execute() })
    .catch(async (error) => { console.error('engine shutdown failed', error); await desktopData?.failPending() })
    .finally(() => app.quit())
    .catch((error) => console.error('application quit failed', error))
})
