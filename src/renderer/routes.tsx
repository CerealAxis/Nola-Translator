/**
 * 手写 hash 路由。约 80 行，不引 react-router。
 *
 * 为什么不引：主仓是 `loadFile` 加载单页，hash 路由连服务端重写都不需要；六条路由、
 * 没有嵌套、没有参数解析库，react-router 的代价（体积、Provider、类型体操）换不回任何东西。
 *
 * 路由表（与 `bridge` 的 `RouteId` 对齐）：
 *   #/                home
 *   #/workspace       workspace
 *   #/workbench       workbench
 *   #/records         records
 *   #/records/:id     record
 *   #/models          models
 *   #/settings/:tab   settings
 *
 */

import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { voicePages, voicePath, type VoicePage } from './features/voice-assistant/pages'
import { changeRoute } from './route-motion'
import { settingsStore } from './store/settingsStore'
import { ErrorBoundary } from '@/components/primitives/ErrorBoundary'
import { PageLoading } from '@/components/primitives/PageLoading'
import { ModelWorkspaceSkeleton } from './features/models/preview/ModelWorkspaceSkeleton'
import type { RouteId } from '@/bridge'

export type SettingsTab = 'general' | 'interface' | 'translation' | 'text-processing' | 'prompts' | 'audio' | 'appearance' | 'browser' | 'shortcuts' | 'engine' | 'storage' | 'help' | 'developer'

export type TextProcessingLibrary = 'glossary' | 'preserve-words' | 'subtitle-words'
export const modelCategories = ['MT', 'ASR', 'TTS', 'S2S', 'LLM', 'OCR', 'detect', 'inpaint'] as const
export type ModelManagementView = typeof modelCategories[number]

const ALL_SETTINGS_TABS: readonly SettingsTab[] = [
  'general', 'interface', 'translation', 'text-processing', 'prompts', 'audio', 'appearance', 'browser', 'shortcuts', 'engine', 'storage', 'help', 'developer',
]

/**
 * The developer tab has nothing to offer a user of a release build, so it is filtered out of the
 * exported list entirely. `import.meta.env.DEV` is written as a bare literal because Vite can only
 * statically replace that form: with the flag folded in at build time the whole branch tree-shakes
 * away instead of shipping a runtime check to users.
 */
export const SETTINGS_TABS: readonly SettingsTab[] = import.meta.env.DEV
  ? ALL_SETTINGS_TABS
  : ALL_SETTINGS_TABS.filter((tab) => tab !== 'developer')

/** 未在表内的 tab 一律回落到 general，不进 404：设置页是横向切换，不该有"页面不存在"。 */
export const DEFAULT_SETTINGS_TAB: SettingsTab = 'general'

export interface Route {
  route: RouteId
  /** 仅 `settings` 有。 */
  tab?: SettingsTab
  /** Only `models` has this optional view. */
  modelManagementView?: ModelManagementView
  gatewayRequests?: true
  voicePage?: VoicePage
  /** 仅 `record` 有，是 meetingId。 */
  id?: string
  projectId?: string
  gameId?: string
  gameOffline?: true
  gameLibrary?: boolean
  pageId?: string
  reader?: boolean
  glossaryLibraryId?: string
  textProcessingLibrary?: TextProcessingLibrary
  textProcessingSection?: 'optimization' | 'recognition' | 'hotwords'
  textProcessingFeature?: string
  textProcessingTableId?: string
  /** 规范化后的 hash，例如 `#/settings/audio`。用作过渡动画的 key。 */
  path: string
}

// -- 解析 ---------------------------------------------------------------------

export function settingsPath(tab: SettingsTab | TextProcessingLibrary): string {
  return `#/settings/${tab}`
}

export function recordPath(id: string): string {
  return `#/records/${encodeURIComponent(id)}`
}

export const MEETING_READER_PATH = '#/meeting/live'
export const WORKSPACE_START_PATH = '#/workspace/start'
export const ONBOARDING_PATH = '#/onboarding'

export function modelManagementPath(view?: ModelManagementView): string {
  return !view ? '#/models' : `#/models/${view}`
}

export function pathOf(route: RouteId, options?: { tab?: SettingsTab | TextProcessingLibrary; id?: string }): string {
  switch (route) {
    case 'onboarding':
      return ONBOARDING_PATH
    case 'home':
      return '#/'
    case 'workspace':
      return '#/workspace'
    case 'workbench':
      return '#/workbench'
    case 'overlay':
      return '#/overlay'
    case 'voice-input':
    case 'voice-assistant':
      return voicePath(route, voicePages[route][0])
    case 'meeting':
      return '#/meeting'
    case 'video-translation':
      return '#/video-translation'
    case 'recording-translation':
      return '#/recording-translation'
    case 'document-translation':
      return '#/document-translation'
    case 'screen-translation':
      return '#/screen-translation'
    case 'game-translation':
      return '#/game-translation'
    case 'game-translation-demo':
      return '#/game'
    case 'comic-translation':
      return options?.id ? `#/comic-translation/${encodeURIComponent(options.id)}` : '#/comic-translation'
    case 'voices':
      return '#/voices'
    case 'model-gateway':
      return '#/model-gateway'
    case 'records':
      return '#/records'
    case 'record':
      return options?.id ? recordPath(options.id) : '#/records'
    case 'models':
      return modelManagementPath()
    case 'downloads':
      return '#/downloads'
    case 'settings':
      return options?.tab ? settingsPath(options.tab) : `#/settings/${DEFAULT_SETTINGS_TAB}`
  }
}

/**
 * 每个路由的上一级，`null` 表示"没有上一级，返回键不该出现"。
 *
 * 写成完整的 `Record` 而不是 `Partial`：新增路由时会被强制在这张表里表态，
 * 不会又漏一个"进得去出不来"的页面。应用里没有侧边导航，标题栏的返回键是唯一的退路，
 * 这张表就是那张退路的地图。
 *
 * 二级页面（记录详情、工作台、记录列表、模型、设置）一律走确定路径而不是浏览器历史：
 * 单页应用可以被深链直接打开，此时历史里没有上一条，`history.back()` 要么没反应，
 * 要么把窗口带出应用。
 */
const PARENT_ROUTES: Record<RouteId, RouteId | null> = {
  onboarding: 'home',
  voices: 'home',
  home: null,
  workspace: 'home',
  workbench: 'home',
  overlay: 'home',
  'voice-input': 'home',
  'voice-assistant': 'home',
  meeting: 'home',
  'video-translation': 'home',
  'recording-translation': 'home',
  'document-translation': 'home',
  'screen-translation': 'home',
  'game-translation': 'home',
  'game-translation-demo': 'home',
  'comic-translation': 'home',
  'model-gateway': 'home',
  records: 'home',
  record: 'records',
  models: 'home',
  downloads: 'home',
  settings: 'home',
}

/** 当前路由的上一级路径；没有上一级时返回 null（调用方据此决定画不画返回键）。 */
export function parentPathOf(route: RouteId): string | null {
  const parent = PARENT_ROUTES[route]
  return parent ? pathOf(parent) : null
}

function normalizeTab(raw: string | undefined): SettingsTab {
  return SETTINGS_TABS.find((tab) => tab === raw) ?? DEFAULT_SETTINGS_TAB
}

export function parseRoute(hash: string): Route {
  // 去掉前导 `#`，再丢掉 query 与 hash 尾巴。桌面应用的路由没有查询串，但手输 URL 可能有。
  const withoutHash = hash.startsWith('#') ? hash.slice(1) : hash
  const [pathname] = withoutHash.split(/[?#]/)
  const segments = pathname.split('/').filter((segment) => segment.length > 0)

  if (segments.length === 0) return { route: 'home', path: '#/' }

  switch (segments[0]) {
    case 'onboarding':
      return { route: 'onboarding', path: ONBOARDING_PATH }
    case 'workspace':
      return { route: 'workspace', path: segments[1] === 'start' ? WORKSPACE_START_PATH : '#/workspace' }
    case 'workbench':
      return { route: 'workbench', path: '#/workbench' }
    case 'overlay':
      return { route: 'overlay', path: '#/overlay' }
    case 'video-captions':
      return { route: 'settings', tab: 'browser', path: settingsPath('browser') }
    case 'voice-input':
    case 'voice-assistant': {
      const route = segments[0]
      const pages = voicePages[route]
      const voicePage = pages.find(page => page === segments[1]) ?? pages[0]
      return { route, voicePage, path: voicePath(route, voicePage) }
    }
    case 'meeting':
      return segments[1] === 'live' ? { route: 'meeting', reader: true, path: MEETING_READER_PATH } : { route: 'meeting', path: '#/meeting' }
    case 'video-translation':
      return { route: 'video-translation', path: '#/video-translation' }
    case 'recording-translation':
      return { route: 'recording-translation', path: pathOf('recording-translation') }
    case 'document-translation':
      return { route: 'document-translation', path: '#/document-translation' }
    case 'screen-translation':
      return { route: 'screen-translation', path: '#/screen-translation' }
    case 'game-translation':
      if (segments[1] === 'offline') return { route: 'game-translation', gameOffline: true, path: '#/game-translation/offline' }
      return { route: 'game-translation', ...(segments[1] ? { gameId: safeDecode(segments[1]) } : {}),
        path: '#/game-translation' + (segments[1] ? `/${encodeURIComponent(safeDecode(segments[1]))}` : '') }
    case 'game': {
      const root = pathOf('game-translation-demo')
      if (segments[1] !== 'library') return { route: 'game-translation-demo', path: root }
      const gameId = segments[2] ? safeDecode(segments[2]) : undefined
      return { route: 'game-translation-demo', gameLibrary: true, gameId,
        path: root + '/library' + (gameId ? '/' + encodeURIComponent(gameId) : '') }
    }
    case 'comic-translation': {
      const reader = segments[2] === 'reader'
      const page = segments[reader ? 3 : 2]
      return { route: 'comic-translation', ...(segments[1] ? { projectId: safeDecode(segments[1]) } : {}),
        ...(reader && { reader: true }), ...(page && { pageId: safeDecode(page) }),
        path: '#/comic-translation' + segments.slice(1, reader ? 4 : 3).map(segment => `/${encodeURIComponent(safeDecode(segment))}`).join('') }
    }
    case 'model-gateway':
      return segments[1] === 'requests'
        ? { route: 'model-gateway', gatewayRequests: true, path: '#/model-gateway/requests' }
        : { route: 'model-gateway', path: '#/model-gateway' }
    case 'voices':
      return { route: 'voices', path: '#/voices' }
    case 'records': {
      const id = segments[1]
      if (id === undefined) return { route: 'records', path: '#/records' }
      const decoded = safeDecode(id)
      return { route: 'record', id: decoded, path: `#/records/${id}` }
    }
    case 'model-management':
    case 'models': {
      if (segments[1] === 'downloads') return { route: 'downloads', path: pathOf('downloads') }
      const view = modelCategories.find(id => id === segments[1])
      return { route: 'models', modelManagementView: view, path: modelManagementPath(view) }
    }
    case 'downloads':
      return { route: 'downloads', path: pathOf('downloads') }
    case 'settings': {
      const section = segments[1] === 'text-processing' ? segments[2] : segments[1]
      if (section === 'glossary' || section === 'preserve-words' || section === 'subtitle-words') {
        const id = segments[segments[1] === 'text-processing' ? 3 : 2]
        const glossaryLibraryId = id ? safeDecode(id) : undefined
        return {
          route: 'settings', tab: 'text-processing', textProcessingLibrary: section, glossaryLibraryId,
          path: `#/settings/text-processing/${section}${glossaryLibraryId ? `/${encodeURIComponent(glossaryLibraryId)}` : ''}`,
        }
      }
      const tab = normalizeTab(segments[1])
      if (tab === 'text-processing' && section === 'prompts') {
        return { route: 'settings', tab: 'prompts', path: settingsPath('prompts') }
      }
      if (tab === 'text-processing' && section === 'config' && segments[3]) {
        const textProcessingFeature = safeDecode(segments[3])
        const textProcessingTableId = segments[4] ? safeDecode(segments[4]) : undefined
        return {
          route: 'settings', tab, textProcessingFeature, textProcessingTableId,
          path: '#/settings/text-processing/config/' + segments.slice(3, 5)
            .map(segment => encodeURIComponent(safeDecode(segment))).join('/'),
        }
      }
      if (tab === 'text-processing' && (section === 'optimization' || section === 'recognition' || section === 'hotwords')) {
        return { route: 'settings', tab, textProcessingSection: section, path: '#/settings/text-processing/' + section }
      }
      return { route: 'settings', tab, path: `#/settings/${tab}` }
    }
    case 'home':
      return { route: 'home', path: '#/' }
    default:
      // 认不出来的路径回首页，不渲染"页面不存在"：这个应用里没有 404 这个概念。
      return { route: 'home', path: '#/' }
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    // 手输了非法的百分号编码，原样当 id 用比抛异常好。
    return value
  }
}

// -- 订阅 ---------------------------------------------------------------------

const listeners = new Set<() => void>()
let cachedHash: string | null = null
let cachedRoute: Route | null = null

function readHash(): string {
  return typeof window === 'undefined' ? '' : window.location.hash
}

/** 快照按 hash 缓存，保证同一帧内多次读拿到的是同一个对象引用。 */
function getSnapshot(): Route {
  const hash = readHash()
  if ((hash === cachedHash || listeners.size > 0) && cachedRoute !== null) return cachedRoute
  cachedHash = hash
  cachedRoute = parseRoute(hash)
  return cachedRoute
}

function notify(): void {
  const hash = readHash()
  if (hash === cachedHash) return
  const next = parseRoute(hash)
  const previous = cachedRoute ?? next
  changeRoute(previous, next, settingsStore.getState().settings?.appearance.pageTransition ?? 'fade', SETTINGS_TABS, () => {
    cachedHash = hash
    cachedRoute = next
    for (const listener of [...listeners]) listener()
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1 && typeof window !== 'undefined') {
    window.addEventListener('hashchange', notify)
    if (readHash() !== cachedHash) notify()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('hashchange', notify)
    }
  }
}

export interface UseRoute extends Route {
  /** 跳到某个路径，接受 `#/records/xxx` 或 `/records/xxx`。 */
  navigate: (path: string) => void
  /** 走浏览器历史。路由跳转都该用它，反馈才用 `navigate`。 */
  back: () => void
}

export function useRoute(): UseRoute {
  const route = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const navigate = useCallback((path: string) => {
    if (typeof window === 'undefined') return
    const target = path.startsWith('#') ? path : `#${path.startsWith('/') ? '' : '/'}${path}`
    if (window.location.hash === target) return
    window.location.hash = target
  }, [])

  const back = useCallback(() => {
    if (typeof window === 'undefined') return
    window.history.back()
  }, [])

  return useMemo(() => ({ ...route, navigate, back }), [route, navigate, back])
}

// -- 渲染 ---------------------------------------------------------------------

/** 路由 id 到页面标题。文案是页面自己的名字，不是"占位"两个字。 */
export const ROUTE_TITLES = {
  onboarding: 'onboarding.title',
  voices: 'tts.title',
  home: 'nav.home',
  workspace: 'nav.workspace',
  workbench: 'workbench.title',
  overlay: 'nav.workspace',
  'voice-input': 'workbench.voiceInput',
  'voice-assistant': 'nav.assistant',
  meeting: 'meeting.navTitle',
  'video-translation': 'suite.videoTitle',
  'recording-translation': 'recording.title',
  'document-translation': 'documents.title',
  'screen-translation': 'screen.navTitle',
  'game-translation': 'suite.gameTitle',
  'game-translation-demo': 'suite.gameTitle',
  'comic-translation': 'suite.comicTitle',
  'model-gateway': 'nav.modelGateway',
  records: 'nav.records',
  record: 'nav.records',
  models: 'nav.models',
  downloads: 'nav.downloads',
  settings: 'nav.settings',
} as const satisfies Record<RouteId, import('./i18n').TranslationKey>

export interface RoutesProps {
  /**
   * 页面映射。**允许缺 key**：feature 组件还没写完时缺一个页面不该让整窗崩掉，
   * 缺的那个位置渲染加载占位，feature 组件接上就自动消失。
   * 因此这里是 `Partial` 而不是完整 `Record`。
   */
  pages: Partial<Record<RouteId, () => ReactNode>>
}

export function Routes({ pages }: RoutesProps): ReactNode {
  const { route, path, modelManagementView } = useRoute()
  const render = pages[route]
  const loading = route === 'models' && modelManagementView ? <ModelWorkspaceSkeleton /> : <PageLoading />
  const content = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (route === 'settings' || route === 'model-gateway') return
    const scroller = content.current?.closest<HTMLElement>('.nola-main')
    if (scroller) scroller.scrollTop = 0
  }, [path, route])

  return (
    <div
      key={route === 'meeting' || route === 'models' || route === 'game-translation-demo' || route === 'model-gateway' ? route : path}
      ref={content}
      data-page={route}
      className="nola-route-content"
    >
      <ErrorBoundary resetKey={path}>
        <Suspense fallback={loading}>
          {render ? render() : loading}
        </Suspense>
      </ErrorBoundary>
    </div>
  )
}
