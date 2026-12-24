import '../bridge/index'
import { publishCaptions } from '../bridge/broadcast'
import { bootAssistantForMain } from '../bridge/ipc'
import { MeetingSubtitles, WorkspaceSubtitles, useLiveSubtitles } from './features/settings/word-rules/useSubtitleSegments'
import { ModelCapabilityNotices } from './features/models/ModelCapabilityNotices'
import { ModelDownloadNotice } from './features/models/ModelDownloadNotice'
import { OfflineFailureNotice } from './features/offline/OfflineFailureNotice'
import './index.css'
import './theme/desktop-material'
import { lazy, StrictMode, Suspense, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { showToast, ToastProvider } from './components/ui/toast'
import type { ToastPayload } from './components/ui/toast'
import { dismissNotice, notifyError } from './components/primitives/notify'
import { createIpcBridge, isIpcBridgeAvailable } from './bridge/ipc/ipcBridge'
import { I18nProvider, useI18n } from './i18n'
import type { TranslationKey } from './i18n'
import { ErrorBoundary } from './components/primitives'
import { PageLoading } from './components/primitives/PageLoading'
import { useRoute } from './routes'
import { actions, disposeStores, initStores, isEngineConnected, stores, useStore } from './store'
import type { SettingsCommand } from './store/settingsStore'
import { OverlayRoot } from './features/overlay/OverlayRoot'
import { OverlayMenuRoot } from './features/overlay/OverlayMenuRoot'
import { RuntimeOperationNotice } from './features/settings/RuntimeOperationNotice'
import { isSettingsErrorClaimed } from './features/settings/settingsErrorChannel'
import { SETTINGS_WRITE_FAILURE_KEYS, settingsWriteFailure } from './features/settings/settingsWriteError'
import { flushPendingSettings } from './store/settingsStore'
import { flushDocumentSession, prepareDocumentStorage } from './features/document/document-session'
import { StartupFailureNotice } from './features/settings/StartupFailureNotice'
import { AppUpdateNotice } from './features/settings/AppUpdateNotice'
import { DataMigrationDialog } from './features/settings/DataMigrationDialog'
import { initTextProcessing } from './features/settings/text-processing/text-processing-preview'

/*
 * 桥接的唯一挂载点。
 *
 * 整个应用里只有这一段知道"背后是 IPC 桥接而不是 mock" —— 原型那版在这里挂
 * `createDemoBridge()`，现在换成 `createIpcBridge()`，组件一个字都没改。
 * 组件永远不 import `bridge/ipc/*`，只 import `@/bridge` 与 `@/store`。
 *
 * "背后到底有没有引擎"这个判断也只在这里做一次（`isIpcBridgeAvailable()`），结果同时喂给
 * `initStores`（决定要不要发首屏拉取）和下面的连接错误 Toast。分两处判断过一次，迟早会有一次忘了同步：
 * 一边开始拉数据、另一边安静如常，比一直坏着更难查。
 */

/** `?overlay=1` 走悬浮字幕的独立文档分叉，对齐主仓旧 `main.tsx` 的做法。 */
const isOverlayDocument = new URLSearchParams(window.location.search).get('overlay') === '1'
const isOverlayMenuDocument = new URLSearchParams(window.location.search).get('overlayMenu') === '1'
const isOverlayToastDocument = new URLSearchParams(window.location.search).get('overlayToast') === '1'
const isMigrationDocument = new URLSearchParams(window.location.search).get('migration') === '1'
const ApplicationShell = lazy(() => import('./application').then(module => ({ default: module.ApplicationShell })))
if (isOverlayToastDocument) document.documentElement.dataset.overlayToast = 'true'
const bridge = createIpcBridge()
const onOverlayToastEmpty = isOverlayToastDocument ? () => bridge.app.dismissOverlayToast?.() : undefined
// Migration owns the data files before stores or engine IPC can safely start.
if (!isMigrationDocument && !isOverlayToastDocument) initStores(bridge, { engineConnected: isIpcBridgeAvailable(), backgroundChecks: !isOverlayDocument, overlayMenu: isOverlayMenuDocument, offline: !isOverlayDocument })
if (!isMigrationDocument && !isOverlayToastDocument && !isOverlayDocument && !isOverlayMenuDocument) initTextProcessing()
void bootAssistantForMain({
  persist: actions.settings.updateSettings,
  prepareVoiceHandoff: async () => (await import('./features/workbench/voice-handoff')).openVoiceThread,
}).catch(console.error)

function OverlayToastWindow() {
  useEffect(() => bridge.events.onMainErrorNotification?.(notification => {
    const type = notification.type ?? 'error'
    const action = notification.actionLabel && (notification.actionPage || notification.actionId)
      ? { children: notification.actionLabel, onClick: () => {
          if (notification.actionPage) void bridge.app.openMainPage?.(notification.actionPage).catch(error => console.error('[overlay-toast.action]', error))
          else if (notification.actionId === 'runtime-engine') void bridge.runtimes.openSettings('engine').catch(error => console.error('[overlay-toast.action]', error))
          else if (notification.actionId === 'runtime-llama') void bridge.runtimes.openSettings('llama').catch(error => console.error('[overlay-toast.action]', error))
          else if (notification.actionId) bridge.app.triggerOverlayToastAction?.(notification.actionId)
        } }
      : undefined
    const toast: ToastPayload = notification.description
      ? action
        ? { type, title: notification.message, description: notification.description, actionProps: action, duration: notification.duration }
        : { type, title: notification.message, description: notification.description, duration: notification.duration }
      : action
        ? { type, description: notification.message, actionProps: action, duration: notification.duration }
        : { type, description: notification.message, duration: notification.duration }
    showToast(toast)
  }), [])
  return null
}

function MigrationWindow() {
  const [percent, setPercent] = useState(0)
  useEffect(() => bridge.events.onDataMigrationProgress?.(value => {
    if (Number.isFinite(value)) setPercent(Math.max(0, Math.min(100, value)))
  }), [])
  return <DataMigrationDialog isOpen percent={percent} />
}

/**
 * 浮窗点「字幕外观」→ 主窗跳到对应设置页。
 *
 * 链路是三跳：浮窗调 `openAppearance('appearance')` → 主进程 `app:open-appearance` →
 * 主进程再 `app:appearance-requested` 推给**所有**渲染进程 → 主窗这份订阅收到并改 hash。
 *
 * 载荷要带目标 hash 而不只是路由 id：四个页面里 `appearance` 与 `translation` 都落在
 * `settings` 路由上，只给 id 分不出该开哪个 tab（这正是原型 `OVERLAY_PAGE_TO_ROUTE` 抄错的地方）。
 *
 * **只在主窗订阅**：浮窗自己没有 hash 路由，收到也是空转。
 */
function useOverlayNavigation(): void {
  const { navigate } = useRoute()
  useEffect(() => {
    if (isOverlayDocument) return
    const stopOverlay = bridge.events.onOverlayRequest((_route, path) => navigate(path))
    const stopMain = bridge.events.onMainPageRequested?.(navigate)
    return () => { stopOverlay(); stopMain?.() }
  }, [navigate])
}

/** Reports a missing desktop bridge once without duplicating the failure inside the page layout. */
function EngineDisconnectedNotice() {
  const { t } = useI18n()
  useEffect(() => {
    if (isEngineConnected()) return
    notifyError(t('errors.engineNotConnected'), {
      description: t('errors.engineNotConnectedDescription'),
      action: { label: t('common.retry'), onPress: () => window.location.reload() },
    })
  }, [t])
  return null
}

/**
 * The copy a failed command gets. Every command names its own action, so a failure to
 * open the log folder is never announced as a change that was not saved.
 */
function settingsFailureMessageKey(operation: SettingsCommand | null, error: string): TranslationKey {
  switch (operation) {
    case 'update':
      // Map the stored system error to a stable user-facing reason.
      return SETTINGS_WRITE_FAILURE_KEYS[settingsWriteFailure(error)]
    case 'storage': return 'settings.storageRefreshFailed'
    case 'chooseStorage': return 'errors.settingsStoragePickFailed'
    case 'restartStorage': return 'errors.settingsStorageRestartFailed'
    case 'stopCaption': return 'errors.settingsCaptionStopFailed'
    case 'openLogs': return 'settings.openLogsFailed'
    case 'captionService': return 'errors.captionServiceToggleFailed'
    case 'prewarm': return 'videoCaptions.serviceFailed'
    case 'load': return 'settings.loadFailed'
    default: return 'errors.settingsSaveFailed'
  }
}

function SettingsErrorNotice() {
  const { t } = useI18n()
  /** The command failure this notice has already reported. */
  const handledFailure = useRef<string | null>(null)
  /** The load failure this notice has already reported. */
  const handledLoad = useRef<string | null>(null)
  /** The notice carrying the load failure, taken off the screen once the settings arrive. */
  const loadNoticeId = useRef<string | null>(null)
  const reportTimer = useRef<number | null>(null)
  useEffect(() => {
    const notify = (): void => {
      const state = stores.settings.getState()
      /*
       * The settings never arrived. This is reported wherever the user is: the settings
       * page shows a neutral state with a retry, and the notice says the same thing in
       * every other place, where nothing would say that the app is running on defaults
       * the engine never confirmed.
       */
      if (state.loadError) {
        if (handledLoad.current !== state.loadError) {
          handledLoad.current = state.loadError
          // A retry that fails again replaces the notice instead of stacking a second one.
          if (loadNoticeId.current !== null) dismissNotice(loadNoticeId.current)
          loadNoticeId.current = notifyError(t('settings.loadFailed'), {
            cause: state.loadError,
            description: t('settings.loadFailedDescription'),
            action: { label: t('common.retry'), onPress: () => {
              handledLoad.current = null
              if (loadNoticeId.current !== null) dismissNotice(loadNoticeId.current)
              loadNoticeId.current = null
              void actions.settings.loadSettings().catch(() => undefined)
            } },
          })
        }
      } else handledLoad.current = null
      if (state.settings && loadNoticeId.current !== null) {
        // The settings arrived, so remove the notice about a failure that no longer holds.
        dismissNotice(loadNoticeId.current)
        loadNoticeId.current = null
      }
      const failure = state.error
      if (!failure) { handledFailure.current = null; return }
      const operation = state.errorOperation
      const key = `${operation ?? ''}\u0000${failure}`
      if (handledFailure.current === key) return
      handledFailure.current = key
      /*
       * A settings feature that reports the failure on its own channel claims it right
       * after the call it made resolves. Reporting one task later gives that claim the
       * chance to land, so the user reads the message that names their action instead
       * of this generic one as well.
       */
      if (reportTimer.current !== null) window.clearTimeout(reportTimer.current)
      reportTimer.current = window.setTimeout(() => {
        reportTimer.current = null
        if (isSettingsErrorClaimed(failure, operation)) return
      notifyError(t(settingsFailureMessageKey(operation, failure)), { cause: failure })
      }, 0)
    }
    notify()
    const unsubscribe = stores.settings.subscribe(notify)
    return () => {
      unsubscribe()
      if (reportTimer.current !== null) window.clearTimeout(reportTimer.current)
    }
  }, [t])
  return null
}

/** 侧边栏导航 + 路由联动 */
function Shell() {
  useOverlayNavigation()
  const { route } = useRoute()

  return (
    <ApplicationShell>
      {!isEngineConnected() && route !== 'onboarding' && <EngineDisconnectedNotice />}
      <SettingsErrorNotice />
    </ApplicationShell>
  )
}

/**
 * 启动画面的退场。
 *
 * 退场时机会写在 index.html 那段 <style> 里（进场 240ms / 退场 120ms），
 * 这里只负责加标记和移除节点，120ms 必须与 CSS 对齐，不要单方面改。
 *
 * 为什么用 useEffect 而不是 render 里直接调：useEffect 在 React commit 之后、
 * 浏览器绘制之后才跑。render 阶段调会让 splash 在 React 的第一帧之前就消失，
 * 用户看到"Logo 闪一下 → 白底 → 应用"，比不做启动画面更糟。
 */
const SPLASH_EXIT_MS = 120

function dismissSplash() {
  const splash = document.getElementById('splash')
  // 字幕文档里它被 CSS 隐藏（html.is-overlay），getElementById 仍会命中，
  // 移除掉是干净的收尾，不会报错。
  if (!splash) return
  splash.setAttribute('data-exit', '')
  window.setTimeout(() => splash.remove(), SPLASH_EXIT_MS)
}

/** Release the splash after the component check and base engine settle; settings remain available on failure. */
function useSplashUntilEngineSettles(settled: boolean): void {
  useEffect(() => {
    if (settled) dismissSplash()
  }, [settled])
}

function LiveSubtitles({ children }: { children: React.ReactNode }) {
  const segments = useStore(stores.session, state => state.segments)
  const interim = useStore(stores.session, state => state.interim)
  const sessionId = useStore(stores.session, state => state.sessionId)
  const language = useStore(stores.session, state => state.liveConfig?.sourceLanguage)
  const fallback = useStore(stores.settings, state => state.settings?.recognition.sourceLanguage)
  const meeting = useStore(stores.session, state => state.meeting?.surface === 'game' ? undefined : state.meeting)
  const { workspace, conference } = useLiveSubtitles(segments, interim, language ?? fallback, meeting?.segments)
  useEffect(() => {
    publishCaptions(sessionId, workspace.interim ? [...workspace.segments, workspace.interim] : workspace.segments)
  }, [sessionId, workspace])
  useEffect(() => { publishCaptions(meeting?.meetingId, conference) }, [meeting?.meetingId, conference])
  return <WorkspaceSubtitles.Provider value={workspace}>
    <MeetingSubtitles.Provider value={conference}>{children}</MeetingSubtitles.Provider>
  </WorkspaceSubtitles.Provider>
}

function Root() {
  const { route } = useRoute()
  const engineStatus = useStore(stores.session, state => state.engineStatus)
  const [startupTimedOut, setStartupTimedOut] = useState(false)
  const engineSettled = engineStatus === 'ready' || engineStatus === 'failed'
  const startupFailed = route !== 'onboarding' && (engineStatus === 'failed' || (startupTimedOut && engineStatus !== 'ready'))
  useEffect(() => {
    if (engineSettled || isOverlayDocument || !isIpcBridgeAvailable()) return
    const timer = window.setTimeout(() => setStartupTimedOut(true), 45_000)
    return () => window.clearTimeout(timer)
  }, [engineSettled])
  useSplashUntilEngineSettles(route === 'onboarding' || !isIpcBridgeAvailable() || engineSettled || startupTimedOut)
  useEffect(() => {
    if (isOverlayDocument || isMigrationDocument || isOverlayToastDocument || !isIpcBridgeAvailable()) return
    void prepareDocumentStorage().catch(console.error)
    const unregisterSettings = bridge.comic?.onFlushRequested?.(flushPendingSettings)
    const unregisterDocuments = bridge.comic?.onFlushRequested?.(flushDocumentSession)
    return () => { unregisterSettings?.(); unregisterDocuments?.() }
  }, [])
  useEffect(() => {
    const teardown = () => {
      void disposeStores()
    }
    window.addEventListener('beforeunload', teardown)
    return () => window.removeEventListener('beforeunload', teardown)
  }, [])

  if (isOverlayDocument) {
    if (isOverlayMenuDocument) return <ErrorBoundary><OverlayMenuRoot /></ErrorBoundary>
    return (
      <ErrorBoundary>
        <OverlayRoot />
      </ErrorBoundary>
    )
  }

  return (
    <ErrorBoundary fullWindow>
      <LiveSubtitles><Suspense fallback={<PageLoading fullWindow />}><Shell /></Suspense></LiveSubtitles>
      <ModelDownloadNotice />
      <OfflineFailureNotice />
      <ModelCapabilityNotices />
      <RuntimeOperationNotice />
      <AppUpdateNotice isAppReady={!isIpcBridgeAvailable() || engineSettled || startupTimedOut} />
      {startupFailed && <StartupFailureNotice timedOut={engineStatus !== 'failed'} />}
    </ErrorBoundary>
  )
}

/*
 * 首次挂载用 `flushSync` 同步出第一帧。
 *
 * 不加它的时候，concurrent React 会把初次渲染排到调度器任务里，**排在 `load` 事件之后**
 * （实测：load 在 677ms，首帧 commit 在 load 之后 310~344ms）。主进程是
 * `ready-to-show` → `show()`，而 `ready-to-show` 跟的是首帧绘制，于是窗口亮起来的瞬间
 * 摆着的必然是启动画面，之后还要再等 430ms（310ms 渲染 + 120ms 退场）应用才顶上来。
 *
 * 启动画面的职责是"盖住文档画完到应用画完之间那段空窗"，越过 `load` 继续挂着就越过了职责：
 * 那一刻文档已经画完了。同步渲染不引入额外工作，只是把这 310ms 从 load 之后挪到之前 ——
 * 没有输入需要响应、整棵树只渲染一次、这段时间里用户看到的仍然是启动画面。
 */
if (window.nolaTranslator?.runtimeTarget?.startsWith('darwin-')) document.documentElement.dataset.platform = 'darwin'

const rendererRoot = createRoot(document.getElementById('root')!)
import.meta.hot?.dispose(() => rendererRoot.unmount())
flushSync(() => {
  rendererRoot.render(
    <StrictMode>
      <I18nProvider readSettings={!isMigrationDocument}>
        {isMigrationDocument ? <MigrationWindow /> : <><ToastProvider onEmpty={onOverlayToastEmpty} />{isOverlayToastDocument ? <OverlayToastWindow /> : <Root />}</>}
      </I18nProvider>
    </StrictMode>
  )
})
