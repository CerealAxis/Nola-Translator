import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BrowserSubtitles } from './features/workspace/BrowserSubtitles'
import { StopSharing } from './features/workspace/ShareCaptions'
import { syncObs } from './features/workspace/ObsCaptions'
import { Button } from './components/ui/button'
import { AppShell } from './components/primitives/AppShell'
import { ErrorBoundary } from './components/primitives/ErrorBoundary'
import { PageLoading } from './components/primitives/PageLoading'
import { ArrowLeft, AudioLines, Mic, Languages, TextCursorInput, MessageCircleQuestion, Mic2, SlidersHorizontal, MousePointer2, MessageSquareText, SpellCheck, Download, LayoutDashboard, Settings, MessagesSquare, Network, Headphones, ScanText, Clapperboard, FileAudio, Files, FileText, BookOpen, Gamepad2, History } from 'lucide-react'
import { useI18n } from './i18n'
import { DEFAULT_SETTINGS_TAB, MEETING_READER_PATH, SETTINGS_TABS, ROUTE_TITLES, Routes, pathOf, settingsPath, useRoute } from './routes'
import { assistantLabels } from './features/voice-assistant/SettingsCopy'
import { voicePages, voicePath } from './features/voice-assistant/pages'
import { observeRouteSurface } from './route-motion'
import { HomePage } from './features/home'
import { ComicBooksLoading, ComicProjectLoading } from './features/comic/ComicLoading'
import { SETTINGS_NAVIGATION } from './features/settings/settingsNavigation'
import { FeedbackProvider } from './features/feedback/FeedbackProvider'
import { ScreenTranslationNotice } from './features/screen/ScreenTranslationNotice'
import { GameTranslationNotice } from './features/game/GameTranslationNotice'
import { MeetingTaskNotice } from './features/meeting/useMeetingErrorNotice'
import { GameUnityNotice } from './features/game/GameUnityNotice'
import { offlineText } from './features/game/offline-text'
import { getBridge, stores, useStore } from './store'
import { notifyError } from './components/primitives/notify'
import { clearDesktopAppearancePreview } from './theme/desktop-material'
import type { RoutesProps } from './routes'
import type { AppShellNavigationItem } from './components/primitives/AppShell'

const WorkbenchPage = lazy(() => import('./features/workbench/WorkbenchPage').then(module => ({ default: module.WorkbenchPage })))
const ModelGatewayPage = lazy(() => import('./features/model-gateway/ModelGatewayPage').then(module => ({ default: module.ModelGatewayPage })))
const OverlayPage = lazy(() => import('./features/overlay/OverlayPage').then(module => ({ default: module.OverlayPage })))
const WorkspacePage = lazy(() => import('./features/workspace/WorkspacePage').then(module => ({ default: module.WorkspacePage })))
const VoiceAssistantPage = lazy(() => import('./features/voice-assistant/SettingsPage'))
const MeetingModePage = lazy(() => import('./features/meeting/MeetingModePage').then(module => ({ default: module.MeetingModePage })))
const DocumentTranslationPage = lazy(() => import('./features/document/DocumentTranslationPage'))
const VideoTranslationPage = lazy(() => import('./features/video/VideoTranslationPage'))
const RecordingTranslationPage = lazy(() => import('./features/records/RecordingTranslationPage'))
const ScreenTranslationPage = lazy(() => import('./features/screen/ScreenTranslationPage').then(module => ({ default: module.ScreenTranslationPage })))
const ComicTranslationPage = lazy(() => import('./features/comic/ComicFrontendPage').then(module => ({ default: module.ComicFrontendPage })))
const GameTranslationPage = lazy(() => import('./features/game/GameTranslationPage').then(module => ({ default: module.GameTranslationPage })))
const GameTranslationDemoPage = lazy(() => import('./features/game/demo/GameTranslationDemoPage'))
const GameOfflinePage = lazy(() => import('./features/game/GameOfflinePage'))
const RecordsPage = lazy(() => import('./features/records').then(module => ({ default: module.RecordsPage })))
const RecordDetailPage = lazy(() => import('./features/records').then(module => ({ default: module.RecordDetailPage })))
const ModelsPage = lazy(() => import('./features/models/preview/ModelPreviewPage'))
const DownloadsPage = lazy(() => import('./features/models/DownloadsPage'))
const SettingsPage = lazy(() => import('./features/settings').then(module => ({ default: module.SettingsPage })))
const VoiceLibraryPage = lazy(() => import('./features/voices/VoiceLibraryPage').then(module => ({ default: module.VoiceLibraryPage })))
const OnboardingPage = lazy(() => import('./features/onboarding/OnboardingPage'))

/** Keep the Assistant-ui runtime outside the route element that is keyed by path. */
export function ApplicationShell({ children, pages = APPLICATION_PAGES }: { children?: ReactNode; pages?: RoutesProps['pages'] }) {
  const navigation = useApplicationNavigation()
  const currentRoute = useRoute()
  const { route, modelManagementView } = currentRoute
  const onboarding = route === 'onboarding'
  useLayoutEffect(() => {
    if (route === 'settings') return clearDesktopAppearancePreview
  }, [route])
  useEffect(() => {
    if (!onboarding) return observeRouteSurface(currentRoute, currentRoute.navigate)
  }, [currentRoute, onboarding])
  const { t } = useI18n()
  useEffect(() => getBridge()?.events.onEngineEvent(event => {
    if (event.type === 'transcriptSaveFailed') notifyError(t('errors.transcriptSaveFailed'))
  }), [t])
  useEffect(() => {
    void syncObs().catch(cause => console.warn('[obs.sync]', cause))
  }, [])
  const active = route === 'workbench'
  const [opened, setOpened] = useState(active)
  const [sidebar, setSidebar] = useState<HTMLDivElement | null>(null)
  const [heading, setHeading] = useState<HTMLDivElement | null>(null)
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  useEffect(() => { if (active) setOpened(true) }, [active])
  const title = route === 'settings' ? t(ROUTE_TITLES.settings) : navigation.find(item => item.active)?.label ?? t(ROUTE_TITLES[route])
  const parentPath = route === 'record' ? pathOf('records') : modelManagementView ? pathOf('models') : undefined
  const modelTitle = modelManagementView && t(`modelWorkspace.${modelManagementView}`)
  const shell = <AppShell navigation={navigation} title={title} className={onboarding ? 'hidden' : active ? 'nola-app-shell--workbench' : ''}
    sidebarContent={active ? <div ref={setSidebar} className="nola-workbench-sidebar-slot" /> : undefined}
    heading={active ? <div ref={setHeading} /> : parentPath ?
      <Button variant="bare" size="sm" className="nola-no-drag max-w-full" onClick={() => currentRoute.navigate(parentPath)}
        aria-label={modelTitle ? `${modelTitle} · ${t('suite.back')} ${t('nav.models')}` : undefined}>
        <ArrowLeft /><span className="truncate">{modelTitle ?? t('nav.records')}</span>
      </Button> : undefined}
    actions={<><StopSharing />{active && <div ref={setActions} className="nola-no-drag" />}</>}>
    <BrowserSubtitles />
    <ScreenTranslationNotice />
    <GameTranslationNotice onboarding={onboarding} />
    <MeetingTaskNotice />
    <GameUnityNotice />
    {children}
    {!active && !onboarding && <Routes pages={pages} />}
    {(active || opened) && <div className="nola-workbench-page" hidden={!active} data-page="workbench">
      <ErrorBoundary resetKey={active ? 'workbench' : undefined}><Suspense fallback={<PageLoading />}>
        <WorkbenchPage active={active} sidebar={sidebar} heading={heading} actions={actions}
          onBack={() => navigation.find(item => item.id === 'workbench-back')?.onPress?.()} />
      </Suspense></ErrorBoundary>
    </div>}
  </AppShell>
  return <>
    <FeedbackProvider>{shell}</FeedbackProvider>
    {onboarding && <ErrorBoundary resetKey={currentRoute.path} fullWindow><Suspense fallback={<PageLoading fullWindow />}>
      <OnboardingPage />
    </Suspense></ErrorBoundary>}
  </>
}

/** The documentation demo uses the same page registry as the desktop app. */
export const APPLICATION_PAGES = {
  voices: () => <VoiceLibraryPage />,
  home: () => <HomePage />,
  workspace: () => <WorkspacePage />,
  overlay: () => <OverlayPage />,
  'voice-input': () => <VoiceAssistantPage />,
  'voice-assistant': () => <VoiceAssistantPage />,
  meeting: () => <MeetingModePage />,
  'document-translation': () => <DocumentTranslationPage />,
  'video-translation': () => <VideoTranslationPage />,
  'recording-translation': () => <RecordingTranslationPage />,
  'screen-translation': () => <ScreenTranslationPage />,
  'comic-translation': () => <ComicRoutePage />,
  'game-translation': () => <GameRoutePage />,
  'game-translation-demo': () => <GameTranslationDemoPage />,
  'model-gateway': () => <ModelGatewayPage />,
  records: () => <RecordsPage />,
  record: () => <RecordDetailPage />,
  models: () => <ModelsPage />,
  downloads: () => <DownloadsPage />,
  settings: () => <SettingsPage />,
  workbench: () => null, // ApplicationShell owns the persistent instance.
} satisfies RoutesProps['pages']

function ComicRoutePage() {
  const { projectId, pageId, reader } = useRoute()
  return (
    <Suspense fallback={projectId ? <ComicProjectLoading comparison={!reader} /> : <ComicBooksLoading />}>
      <ComicTranslationPage projectId={projectId} pageId={pageId} reader={reader} />
    </Suspense>
  )
}

function GameRoutePage() {
  const { gameId, gameOffline } = useRoute()
  if (gameOffline) return <GameOfflinePage />
  return gameId ? <GameTranslationPage gameId={gameId} /> : <GameTranslationDemoPage />
}

export function useApplicationNavigation(): AppShellNavigationItem[] {
  const { t, language } = useI18n()
  const { route, path, tab, navigate } = useRoute()
  const meetingOpen = useStore(stores.session, ({ meeting }) => !!meeting && ['starting', 'running', 'stopping', 'unknown'].includes(meeting.state))
  const returnPath = useRef('#/')
  const workbenchReturnPath = useRef('#/')
  useLayoutEffect(() => {
    if (route === 'onboarding') return
    if (route !== 'settings') returnPath.current = path
    if (route !== 'settings' && route !== 'workbench') workbenchReturnPath.current = path
  }, [route, path])

  if (route === 'workbench') {
    return [{ id: 'workbench-back', label: t('suite.back'), icon: ArrowLeft, section: 'features', path: workbenchReturnPath.current,
      onPress: () => navigate(workbenchReturnPath.current) }]
  }

  if (route === 'settings') {
    return [
      { id: 'settings-back', label: t('suite.back'), icon: ArrowLeft, section: 'settings', path: returnPath.current,
        onPress: () => navigate(returnPath.current) },
      ...SETTINGS_TABS.map((item): AppShellNavigationItem => {
        const { label, icon } = SETTINGS_NAVIGATION[item]
        const path = settingsPath(item)
        return {
          id: item, section: 'settings', icon, path, label: t(label), active: item === (tab ?? DEFAULT_SETTINGS_TAB),
          hint: item === 'engine' ? t('compute.nextSession') : undefined,
          onPress: () => navigate(path),
        }
      }),
    ]
  }
  const labels = assistantLabels(language)
  const icons = { input: SlidersHorizontal, orb: Mic2, gestures: MousePointer2, polish: SpellCheck,
    translate: Languages, edit: TextCursorInput, ask: MessageCircleQuestion }
  const voiceMenu = (group: keyof typeof voicePages) => voicePages[group]
    .filter(page => page !== 'gestures' || window.nolaHost?.XDG_SESSION_TYPE !== 'wayland' && !window.nolaHost?.WAYLAND_DISPLAY)
    .map(page => ({
      id: page, label: page === 'input' ? t('workbench.voiceInput') : labels[page], icon: icons[page],
      active: path === voicePath(group, page), onPress: () => navigate(voicePath(group, page)),
    }))
  const assistantMenu: AppShellNavigationItem['submenu'] = [
    ...voiceMenu('voice-assistant'),
    { id: 'workbench', label: t('workbench.title'), icon: MessagesSquare, onPress: () => navigate(pathOf('workbench')) },
  ]
  const gameLabels = offlineText(language)
  const offlinePath = '#/game-translation/offline'
  const gameMenu: AppShellNavigationItem['submenu'] = [
    { id: 'game-live', icon: Gamepad2, label: gameLabels('live'),
      active: route === 'game-translation-demo' || route === 'game-translation' && path !== offlinePath,
      onPress: () => navigate(pathOf('game-translation')) },
    { id: 'game-offline', icon: FileText, label: gameLabels('offline'),
      active: path === offlinePath, onPress: () => navigate(offlinePath) },
  ]
  const fileMenu = ([
    ['video-translation', Clapperboard],
    ['recording-translation', FileAudio],
    ['document-translation', FileText],
    ['comic-translation', BookOpen],
  ] as const).map(([id, icon]) => ({
    id, icon, label: t(ROUTE_TITLES[id]), active: route === id, onPress: () => navigate(pathOf(id)),
  }))
  const entries = [
    ['overview', 'home', t('nav.home'), LayoutDashboard, '#/'],
    ['overview', 'models', t('nav.models'), Settings, pathOf('models')],
    ['overview', 'model-gateway', t('nav.modelGateway'), Network, '#/model-gateway'],
    ['overview', 'voices', t('tts.title'), AudioLines, '#/voices'],
    ['features', 'voice-input', t('workbench.voiceInput'), Mic, pathOf('voice-input'), voiceMenu('voice-input')],
    ['features', 'voice-assistant', t('nav.assistant'), MessageSquareText, pathOf('voice-assistant'), assistantMenu],
    ['features', 'workspace', t('nav.workspace'), AudioLines, pathOf('overlay')],
    ['features', 'meeting', t('meeting.navTitle'), Headphones, meetingOpen ? MEETING_READER_PATH : pathOf('meeting')],
    ['features', 'game-translation', t('suite.gameTitle'), Gamepad2, '#/game-translation', gameMenu],
    ['features', 'file-translation', t('nav.fileTranslation'), Files, pathOf('video-translation'), fileMenu],
    ['features', 'screen-translation', t('screen.navTitle'), ScanText, '#/screen-translation'],
    ['features', 'records', t('nav.records'), History, '#/records'],
  ] as const
  return [
    ...entries.map(([section, id, label, icon, path, submenu]) => ({
      section, id, label, icon, path, submenu,
      active: route === id || submenu?.some(item => item.active) || id === 'workspace' && route === 'overlay' || id === 'records' && route === 'record' || id === 'game-translation' && route === 'game-translation-demo',
      onPress: () => navigate(path),
    })),
    { section: 'features', id: 'browser', label: t(SETTINGS_NAVIGATION.browser.label), icon: SETTINGS_NAVIGATION.browser.icon, path: settingsPath('browser'),
      onPress: () => navigate(settingsPath('browser')) },
    { section: 'settings', id: 'settings', label: t('nav.settings'), icon: Settings, path: settingsPath(DEFAULT_SETTINGS_TAB),
      onPress: () => navigate(settingsPath(DEFAULT_SETTINGS_TAB)) },
    { section: 'settings', id: 'downloads', label: t('nav.downloads'), icon: Download, path: pathOf('downloads'),
      active: route === 'downloads', onPress: () => navigate(pathOf('downloads')) },
  ]
}
