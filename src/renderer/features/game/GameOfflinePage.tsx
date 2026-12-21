import { inferenceGateway } from '@/bridge/model-gateway'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type UIEvent } from 'react'
import { Check, Download, FileUp, FolderOpen, Gamepad2, Languages, Play, Search, Square, Upload, X } from 'lucide-react'
import { useI18n } from '@/i18n'
import { getBridge, stores, useStore } from '@/store'
import { useAvailableModels, usePendingModelOptions } from '@/available-models'
import { useScreenLanguageModels } from '@/model-options'
import { PageHeader } from '@/components/primitives'
import { ChoiceLabel } from '@/components/primitives/ChoiceField'
import { LanguageSelect } from '@/components/primitives/LanguageDirectionSelect'
import { dismissNotice, NOTIFY_DURATION, notifyError, notifyInfo, notifyLoading, notifySuccess, notifyUpdate, notifyWarning } from '@/components/primitives/notify'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState, NoMatches } from '@/components/ui/empty'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Progress } from '@/components/ui/progress'
import { LANGUAGE_CODES } from '../../../shared/languages'
import type { GameTranslationBridge, OfflineGameTarget } from '../../../shared/game-translation'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { bindingIsLocal, gatewayConcurrency } from '../../../shared/model-gateway'
import { translationLimits } from '../../../shared/compute'
import { translationEngine } from '../../../shared/model-engines'
import { gameBatchInput, parseGameBatch, repairGameLabel, translateGameText, validGameText } from '../../../shared/game-dictionary'
import { maskSubtitle, sceneWordRules } from '../../../shared/word-rules'
import { SettingSelect } from '../settings/SettingsControls'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useActiveRules } from '../settings/text-processing/text-processing-preview'
import { useWordRules } from '../settings/word-rules/useWordRules'
import { ModelAvailabilityLabel } from '../workspace/ModelAvailabilityLabel'
import '../video/video.css'
import { gameIssueKey } from './GameTranslationPage'
import { offlineText } from './offline-text'
import { GameOfflineRow, GameOfflineTable } from './GameOfflineEditor'
import { exceedsGameField, gameDraft, gameOutputs, readGame, restoreGameDraft, type GameProject } from './game-files'

const overscan = 5
const targetBatchSize = 64
const exportReadSize = 512
const publishInterval = 350
const scene = 'game:offline'
type Batch = NonNullable<Awaited<ReturnType<NonNullable<GameTranslationBridge['offline']>['startup']>>>
type FontSettings = NonNullable<GameProject['font']>
const defaultFont: FontSettings = { family: '', size: 100 }

function defaultBatchLimit(binding: string, contextSize: number, outputLimit?: number) {
  if (bindingIsLocal(binding)) {
    // Reserve 20% for prompts and glossary, then budget four tokens per source character across both sides.
    const estimate = Math.min(contextSize * 0.8 / 4, (outputLimit ?? Infinity) * 0.8)
    return Math.floor(estimate / 50) * 50
  }
  if (binding === 'cloud:index-translate' || binding === 'cloud:mymemory') return 900
  return 3000
}

const encodings = [
  ['utf-8', 'UTF-8'], ['shift_jis', 'Shift JIS (CP932)'], ['gbk', 'GBK (CP936)'],
  ['big5', 'Big5 (CP950)'], ['euc-kr', 'EUC-KR (CP949)'],
  ['windows-1252', 'Windows-1252'], ['windows-1251', 'Windows-1251'],
]
// Keep the current review across route changes without persisting game content on disk.
let session: GameProject | undefined
const targetCounts = new Map<string, number>()
type TargetUpdate = { scope: string } & ({ targets: OfflineGameTarget[] } | { count: number })
const targetListeners = new Set<(update: TargetUpdate) => void>()

function sameTargets(left: Map<number, string>, right: Map<number, string>) {
  return left.size === right.size && [...right].every(([index, value]) => left.get(index) === value)
}

function save(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export default function GameOfflinePage() {
  const { t, language } = useI18n()
  const l = offlineText(language)
  const offline = getBridge()?.gameTranslation?.offline
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const [project, setProject] = useState(session)
  const models = useAvailableModels().mt
  const pending = usePendingModelOptions().mt
  const [selection, setSelection] = useState(project?.model ?? '')
  const [target, setTarget] = useState(project?.target ?? settings.translation.targetLanguage)
  const [encoding, setEncoding] = useState(project?.encoding || 'auto')
  const [font, setFont] = useState(project?.font ?? defaultFont)
  const [directory, setDirectory] = useState<string>()
  const [batchLimits, setBatchLimits] = useState<Record<string, number>>({})
  const [launcher, setLauncher] = useState<string>()
  const [fonts, setFonts] = useState<string[]>([])
  const showFont = !!(project?.game?.customFont || project?.resources.some(resource => resource.systemFont))
  const [busy, setBusy] = useState<'choose' | 'read' | 'restore' | 'translate' | 'export' | 'save'>()
  const [dragging, setDragging] = useState(false)
  const opening = useRef(false)
  const [readPercent, setReadPercent] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [edit, setEdit] = useState<{ index: number; text: string }>()
  const [query, setQuery] = useState('')
  const [matchResult, setMatchResult] = useState<{ scope: string; query: string; indices: number[] }>()
  const [refreshSearch, setRefreshSearch] = useState(0)
  const [targetTotal, setTargetTotal] = useState(() => targetCounts.get(session?.target ?? '') ?? 0)
  const [display, setDisplay] = useState<{ scope: string; targets: Map<number, string> }>()
  const [scrollRow, setScrollRow] = useState(0)
  const [geometry, setGeometry] = useState({ rowHeight: 60, height: 320 })
  const jump = useRef<number | undefined>(undefined)
  const [manual, setManual] = useState(!!project?.model)
  const languages = useScreenLanguageModels({ source: 'auto', binding: manual ? selection : undefined, needsOcr: false })
  const { mtBinding: model, targetLanguages } = languages
  const batchModel = project?.model || model
  const resources = useStore(stores.models, state => state.resources)
  const defaultLimitFor = (binding: string) => {
    const resource = resources.find(item => 'resource:' + item.resourceId === binding)
    const limits = translationLimits(settings.compute, translationEngine(settings.compute, resource?.provider))
    return defaultBatchLimit(binding, limits.contextSize, limits.maxOutputTokens)
  }
  const batchLimitFor = (binding: string) => batchLimits[binding] ?? defaultLimitFor(binding)
  const recommendedLimit = defaultLimitFor(batchModel)
  const batchOptions = [...new Set([200, 400, 900, 1500, 3000, 5000, recommendedLimit, batchLimitFor(batchModel)])]
    .filter(limit => limit > 0).sort((a, b) => a - b)
  const { document: words } = useWordRules()
  const rules = useActiveRules(scene)
  const table = useRef<HTMLDivElement>(null)
  const search = query.trim().toLowerCase()
  const projectId = project?.game?.id
  const scope = projectId ? projectId + ':' + project?.target : ''
  const sourceRows = project?.rows
  const matches = search && matchResult?.scope === scope && matchResult.query === search ? matchResult.indices : undefined
  const rowCount = search ? matches?.length ?? 0 : sourceRows?.length ?? 0
  const { rowHeight, height } = geometry
  const visibleCount = Math.ceil(height / rowHeight) + 1
  // Scale only the scroll distance when a table exceeds the WebView's layout range.
  const scrollStep = Math.min(rowHeight, 2 ** 23 / Math.max(1, rowCount))
  const last = Math.max(0, rowCount - visibleCount)
  const first = Math.min(scrollRow, last)
  const start = first - Math.min(overscan, Math.floor(first * scrollStep / rowHeight))
  const end = first + Math.min(rowCount - first, visibleCount + overscan,
    visibleCount + Math.floor((last - first) * scrollStep / rowHeight))
  const before = first * scrollStep - (first - start) * rowHeight
  const after = (last - first) * scrollStep - Math.max(0, end - first - visibleCount) * rowHeight
  const visible = useMemo(() => matches?.slice(start, end) ??
    Array.from({ length: end - start }, (_, offset) => start + offset), [matches, start, end])
  const visibleTargets = display?.scope === scope ? display.targets : undefined

  useEffect(() => {
    if (!offline || !projectId || !search || !sourceRows) return
    let active = true
    const timer = window.setTimeout(() => {
      void offline.findTargets(projectId, target, search).then(indices => {
        if (!active) return
        const matchingTargets = new Set(indices)
        const results: number[] = []
        sourceRows.forEach((row, index) => {
          if (matchingTargets.has(index) || row.source.toLowerCase().includes(search)) results.push(index)
        })
        setMatchResult({ scope, query: search, indices: results })
      }).catch(cause => {
        if (active) notifyError(t('suite.actionFailed'), { cause })
      })
    }, 120)
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, scope, search, sourceRows, target, refreshSearch])

  useLayoutEffect(() => {
    const node = table.current
    if (!node) return
    const row = node.querySelector('[data-offline-row]')
    const measure = () => {
      const measured = row?.getBoundingClientRect().height
      const height = node.clientHeight
      setGeometry(previous => {
        const rowHeight = measured || previous.rowHeight
        return rowHeight === previous.rowHeight && height === previous.height ? previous : { rowHeight, height }
      })
      if (measured) setScrollRow(Math.max(0, Math.floor(node.scrollTop / scrollStep)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (row) observer.observe(row)
    return () => observer.disconnect()
  }, [projectId, visible[0], scrollStep])

  useLayoutEffect(() => {
    if (jump.current === undefined || !table.current || search) return
    table.current.scrollTop = Math.ceil(jump.current * scrollStep)
    setScrollRow(Math.floor(table.current.scrollTop / scrollStep))
    jump.current = undefined
  }, [edit, search, scrollStep])

  useLayoutEffect(() => {
    if (!offline || !projectId) return
    let active = true
    const indices = new Set(visible)
    const updates = new Map<number, string>()
    const onUpdate = (update: TargetUpdate) => {
      if (update.scope !== scope) return
      if ('count' in update) {
        setTargetTotal(update.count)
        setRefreshSearch(value => value + 1)
        return
      }
      const changed = update.targets.filter(([index]) => indices.has(index))
      if (!changed.length) return
      for (const [index, text] of changed) updates.set(index, text)
      setDisplay(previous => {
        if (!active) return previous
        const next = new Map(previous?.scope === scope ? previous.targets : undefined)
        for (const [index, text] of changed) next.set(index, text)
        return previous?.scope === scope && sameTargets(previous.targets, next) ? previous : { scope, targets: next }
      })
    }
    targetListeners.add(onUpdate)
    if (visible.length) void offline.readTargets(projectId, target, visible).then(entries => {
      if (!active) return
      const targets = new Map<number, string>(visible.map(index => [index, '']))
      for (const [index, text] of entries) targets.set(index, text)
      for (const [index, text] of updates) {
        targets.set(index, text)
      }
      setDisplay(previous => previous?.scope === scope && sameTargets(previous.targets, targets) ? previous : { scope, targets })
    }).catch(cause => {
      if (active) notifyError(t('suite.actionFailed'), { cause })
    })
    return () => {
      active = false
      targetListeners.delete(onUpdate)
    }
  }, [scope, target, projectId, visible])
  const job = useRef<AbortController | undefined>(undefined)
  const draft = useRef<HTMLInputElement>(null)
  useEffect(() => () => job.current?.abort(), [])
  useEffect(() => {
    if (!showFont) return
    let active = true
    getBridge()?.settings?.listInstalledFonts?.().then(names => {
      if (active) setFonts(names)
    }).catch(cause => {
      if (active) notifyError(t('settings.fontUnavailable'), { cause })
    })
    return () => { active = false }
  }, [showFont, t])
  useEffect(() => {
    if (!offline || session) return
    const timer = setTimeout(() => {
      void offline.startup().then(async request => {
        if (!request || session) return
        if (!LANGUAGE_CODES.includes(request.to)) throw new Error('invalidLanguage')
        setTarget(request.to)
        setManual(!!request.model)
        setSelection(request.model)
        await open(false, request)
      }).catch(cause => notifyError(t('suite.actionFailed'), { cause }))
    }, 0)
    return () => clearTimeout(timer)
  }, [])

  function update(next?: GameProject) {
    session = next
    setProject(next)
  }

  function resetList(value = '') {
    setQuery(value)
    setScrollRow(0)
    table.current?.scrollTo({ top: 0 })
  }

  function close() {
    const id = project?.game?.id
    if (id) void offline?.close(id).catch(cause => notifyError(t('suite.actionFailed'), { cause }))
    setFont(defaultFont)
    update()
    targetCounts.clear()
    setTargetTotal(0)
    resetList()
    setEdit(undefined)
    setConfirm(false)
  }

  function changeFont(next: FontSettings) {
    setFont(next)
    if (project) update({ ...project, font: next })
  }

  function pickModel(value: string, custom: boolean) {
    setManual(custom)
    setSelection(value)
    if (project) update({ ...project, model: custom ? value : '' })
    if (value && !bindingIsLocal(value)) notifyInfo(l('cloud'))
  }

  function changeTarget(to: string) {
    if (busy || to === target) return
    setTarget(to)
    if (!project) return
    setTargetTotal(targetCounts.get(to) ?? 0)
    update({ ...project, target: to })
  }

  function revealEdit(current: GameProject, index: number, text: string) {
    if (session?.game?.id !== current.game?.id || session?.target !== current.target) return
    jump.current = index
    setQuery('')
    setScrollRow(index)
    setEdit({ index, text })
  }

  function onTableScroll(event: UIEvent<HTMLDivElement>) {
    setScrollRow(Math.max(0, Math.floor(event.currentTarget.scrollTop / scrollStep)))
  }

  async function writeTargets(current: GameProject, targets: OfflineGameTarget[]) {
    if (!offline || !current.game) throw new Error('invalidGameSession')
    const count = await offline.writeTargets(current.game.id, current.target, targets)
    if (session?.game?.id === current.game.id) targetCounts.set(current.target, count)
    for (const listener of targetListeners) listener({ scope: current.game.id + ':' + current.target, targets })
    return count
  }

  async function withTargets(current: GameProject, signal?: AbortSignal): Promise<GameProject> {
    if (!offline || !current.game) throw new Error('invalidGameSession')
    const rows = current.rows.map(row => ({ ...row, target: '' }))
    for (let start = 0; start < rows.length; start += exportReadSize) {
      signal?.throwIfAborted()
      const indices = Array.from({ length: Math.min(exportReadSize, rows.length - start) }, (_, index) => start + index)
      for (const [index, target] of await offline.readTargets(current.game.id, current.target, indices)) {
        rows[index].target = target
      }
    }
    return { ...current, rows }
  }

  function finishEdit() {
    if (!edit) return
    document.getElementById('game-target-' + edit.index)?.focus({ preventScroll: true })
    setEdit(undefined)
  }

  async function saveEdit() {
    if (!project || !edit || busy) return
    const row = { ...project.rows[edit.index], target: edit.text.trim() ? edit.text : '' }
    if (exceedsGameField(row)) return notifyError(l('shorten'))
    if (row.target && !validGameText(row.source, row.target)) return notifyError(l('check'))
    setBusy('save')
    try {
      setTargetTotal(await writeTargets(project, [[edit.index, row.target]]))
      setRefreshSearch(value => value + 1)
      finishEdit()
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    } finally {
      setBusy(undefined)
    }
  }

  async function chooseOutput() {
    try {
      const path = await offline?.chooseOutput()
      if (path) setDirectory(path)
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    }
  }

  async function open(folder = false, request?: Batch, dropped?: DataTransferItem) {
    if (!offline || busy || opening.current || (dropped && !offline.openDropped)) return
    opening.current = true
    setBusy(request ? 'read' : 'choose')
    setReadPercent(0)
    const controller = job.current = new AbortController()
    let pendingGame: string | undefined
    try {
      const game = request?.game ?? (dropped ? await offline.openDropped?.(dropped) : await offline.choose(folder))
      if (!game) return
      pendingGame = game.id
      if (controller.signal.aborted) return
      setBusy('read')
      const inputs = game.files.map(({ path }) => ({
        name: path.split('/').at(-1) ?? path,
        webkitRelativePath: game.name + '/' + path,
        arrayBuffer: (signal?: AbortSignal) => offline.read(game.id, path, signal),
      }))
      const result = await readGame(inputs, 'auto', request?.to ?? target, controller.signal, setReadPercent,
        encoding === 'auto' ? undefined : encoding, game.runtime)
      result.game = { id: game.id, outputParent: game.outputParent, customFont: game.customFont, fontSize: game.fontSize }
      result.font = font
      result.encoding = encoding
      if (controller.signal.aborted) return
      if (!result.rows.length && !result.runtime) return notifyError(l('unsupported'), {
        description: result.unreadable ? l('packed') + ' · ' + result.unreadable : result.skipped ? l('skipped') + ' · ' + result.skipped : undefined,
      })
      const initial: OfflineGameTarget[] = []
      result.rows.forEach((row, index) => {
        if (row.target.trim()) initial.push([index, row.target])
      })
      for (let offset = 0; offset < initial.length; offset += targetBatchSize) {
        controller.signal.throwIfAborted()
        await offline.writeTargets(game.id, result.target, initial.slice(offset, offset + targetBatchSize))
      }
      controller.signal.throwIfAborted()
      targetCounts.clear()
      targetCounts.set(result.target, initial.length)
      setTargetTotal(initial.length)
      result.model = request?.model ?? (manual ? selection : '')
      setTarget(result.target)
      resetList()
      update(result)
      pendingGame = undefined
      if (result.unreadable || result.skipped) notifyWarning([
        result.unreadable && l('packed') + ' · ' + result.unreadable,
        result.skipped ? l('skipped') + ' · ' + result.skipped : '',
      ].filter(Boolean).join(' · '))
      if (result.capture && !result.rows.length) notifyInfo(l('captureHint'))
      if (request) {
        if (result.rows.length) await translate(result, request.only)
        if (!result.capture && !(targetCounts.get(result.target) ?? 0)) return
        if (await output(result) && request.play) {
          await offline.launch(game.id, result.engine.includes('EasyRPG') ? result.target : undefined)
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        const reason = cause instanceof Error ? cause.message : String(cause)
        if (/invalidExecutable|invalidGamePath/.test(reason)) notifyError(l('unsupported'))
        else notifyError(t('suite.actionFailed'), { cause })
      }
    } finally {
      if (pendingGame) {
        await offline.close(pendingGame).catch(cause => notifyError(t('suite.actionFailed'), { cause }))
        resetList()
        update()
      }
      opening.current = false
      setBusy(undefined)
    }
  }

  async function restore(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (!project || busy || !file) return
    const controller = job.current = new AbortController()
    setBusy('restore')
    try {
      const current = await withTargets(project, controller.signal)
      const rows = await restoreGameDraft(current, file)
      const changes: OfflineGameTarget[] = []
      rows.forEach((row, index) => {
        if (row.target !== current.rows[index].target) changes.push([index, row.target])
      })
      for (let offset = 0; offset < changes.length; offset += targetBatchSize) {
        controller.signal.throwIfAborted()
        await writeTargets(project, changes.slice(offset, offset + targetBatchSize))
      }
      resetList()
      setRefreshSearch(value => value + 1)
    } catch (cause) {
      if (!controller.signal.aborted) notifyError(l('mismatch'), { cause })
    } finally {
      setTargetTotal(targetCounts.get(project.target) ?? 0)
      setBusy(undefined)
    }
  }

  async function saveDraft(current: GameProject) {
    setBusy('save')
    try {
      const snapshot = await withTargets(current)
      save(new Blob([gameDraft(snapshot)], { type: 'application/json' }), current.name + '.nola.json')
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    } finally {
      setBusy(undefined)
    }
  }

  async function translate(project = session, only: string[] = [], single?: number) {
    if (!project?.game || !offline || busy) return
    const currentProject = project
    const activeModel = project.model || model
    const wordRules = sceneWordRules(words, rules)
    const api = inferenceGateway()
    if (!api?.infer) return void notifyError(t('workbench.runtimeUnavailable'))
    if (!activeModel) return void notifyError(t('gateway.modelNoneHint'))

    const controller = job.current = new AbortController()
    const { signal } = controller
    setBusy('translate')
    let translated: number[]
    try {
      translated = await offline.findTargets(project.game.id, project.target)
      signal.throwIfAborted()
    } catch (cause) {
      if (!signal.aborted) notifyError(t('suite.actionFailed'), { cause })
      setBusy(undefined)
      return
    }
    const done = new Set(translated)
    const queue: number[] = []
    if (single !== undefined) queue.push(single)
    else for (let index = 0; index < project.rows.length; index++) {
      if (done.has(index) || (only.length && !only.some(value => project.rows[index].source.includes(value)))) continue
      queue.push(index)
    }
    if (!queue.length) {
      setBusy(undefined)
      return
    }
    let completed = single === undefined && !only.length ? done.size : 0
    const total = completed + queue.length
    const parallel = Math.min(queue.length, gatewayConcurrency(activeModel, settings.modelGateway.concurrency?.mt))
    const cache = new Map<string, Promise<string>>()
    const activeRequests = new Set<string>()
    signal.addEventListener('abort', () => {
      const cancellations = Array.from(activeRequests, id => api.cancel?.(id))
      void Promise.all(cancellations).catch(cause => notifyError(t('notice.stop'), { cause }))
    }, { once: true })
    const modelName = models.find(item => item.binding === activeModel)?.name ?? activeModel
    const description = l('modelNotice').replace('{name}', () => modelName)
    const percent = () => Math.floor(completed * 100 / total)
    const progressTitle = (value: number) => t('documents.translating') + ' ' + value + '%'
    let lastPercent = percent()
    const notice = notifyLoading(progressTitle(lastPercent), { description })
    let firstRejected: number | undefined
    let consecutiveFailures = 0
    let stoppedForFailures = false
    let next = 0
    let count = done.size
    let pendingTargets: OfflineGameTarget[] = []
    let flushTimer: number | undefined
    let writes = Promise.resolve()
    let writeError: { cause: unknown } | undefined

    function flush() {
      window.clearTimeout(flushTimer)
      flushTimer = undefined
      if (!pendingTargets.length) return writes
      const batch = pendingTargets
      pendingTargets = []
      const progress = percent()
      writes = writes.then(async () => {
        if (writeError) return
        try {
          count = await writeTargets(currentProject, batch)
          if (progress !== lastPercent && !signal.aborted) {
            lastPercent = progress
            notifyUpdate(notice, progressTitle(progress), { variant: 'loading', description })
          }
        } catch (cause) {
          writeError = { cause }
          controller.abort()
        }
      })
      return writes
    }

    const requestText = async (input: string) => {
      signal.throwIfAborted()
      const id = crypto.randomUUID()
      activeRequests.add(id)
      try {
        const result = await api.infer!({
          id, kind: 'mt', model: activeModel, scenario: 'game', textScene: scene,
          taskMode: 'offline', maxConcurrency: parallel, text: input,
          source: project.source, target: project.target, skipUnsupportedGlossary: true,
        })
        return result.text
      } finally {
        activeRequests.delete(id)
      }
    }

    // Some display fonts swap upper and lower case to select small capitals.
    const normalizeInput = (index: number, text: string) =>
      project.rows[index].fixedBytes !== undefined && /^[a-z][A-Z]+(?: [a-z][A-Z]+)+$/.test(text)
        ? text.toLowerCase().replace(/\b[a-z]/g, char => char.toUpperCase()) : text
    const rowKey = (index: number) => {
      const row = project.rows[index]
      return JSON.stringify([row.fixedBytes, row.utf8Limit, row.source])
    }
    let characterLimit = batchLimitFor(activeModel)
    const worker = async () => {
      while (!signal.aborted && !stoppedForFailures && next < queue.length) {
        const start = next
        const inputs = new Set<string>()
        let length = 0
        const budget = characterLimit
        while (budget && next < queue.length) {
          const index = queue[next]
          const text = gameBatchInput(project.rows[index].source)
          if (!text && /\p{L}/u.test(project.rows[index].source)) break
          if (text && !cache.has(rowKey(index))) {
            const input = normalizeInput(index, text)
            if (!inputs.has(input)) {
              if (input.length > budget * 2) break
              const prefix = (inputs.size ? '\n' : '') + '[' + (inputs.size + 1) + '] '
              const size = prefix.length + Array.from(input).length
              if (length + size > budget) break
              inputs.add(input)
              length += size
            }
          }
          next++
        }
        if (next === start) next++
        const end = next
        const prefetched = new Map<string, string>()
        if (inputs.size > 1) {
          const texts = [...inputs]
          const prompt = texts.map((text, i) => '[' + (i + 1) + '] ' + text).join('\n')
          try {
            const result = parseGameBatch(texts, await requestText(prompt))
            if (result) texts.forEach((text, i) => prefetched.set(text, result[i]))
          } catch (cause) {
            if (signal.aborted || !/translationPromptEcho|translationFailed|translationOutputTooLong|Inference failed|too long|context (length|window)|output limit|上下文长度|输出上限/i.test(String(cause))) throw cause
          }
          if (!prefetched.size && characterLimit === budget) {
            characterLimit = length < 200 ? 0 : Math.floor(length / 2)
          }
        }
        for (let position = start; position < end && !stoppedForFailures; position++) {
          signal.throwIfAborted()
          const index = queue[position]
          const row = project.rows[index]
          const cacheKey = rowKey(index)
          const translation = cache.get(cacheKey) ?? translateGameText(row.source, async text => {
            signal.throwIfAborted()
            const input = normalizeInput(index, text)
            const translated = prefetched.get(input) ?? await requestText(input)
            const repaired = repairGameLabel(text, translated, project.target, row.utf8Limit)
            return maskSubtitle(wordRules, repaired, project.target, 'game')
          })
          cache.set(cacheKey, translation)
          let value: string
          try {
            value = await translation
          } catch (cause) {
            const message = cause instanceof Error ? cause.message : String(cause)
            if (signal.aborted || !/translationPromptEcho|translationFailed|PROVIDER_DISCONNECTED|Inference failed/i.test(message)
              || consecutiveFailures >= 2) throw cause
            value = ''
          }
          signal.throwIfAborted()
          if (!value.trim() || !validGameText(row.source, value) || exceedsGameField({ ...row, target: value })) {
            if (cache.get(cacheKey) === translation) cache.delete(cacheKey)
            firstRejected ??= index
            if (++consecutiveFailures >= 5) stoppedForFailures = true
            continue
          }
          consecutiveFailures = 0
          completed++
          pendingTargets.push([index, value])
          if (pendingTargets.length >= targetBatchSize) await flush()
          else flushTimer ??= window.setTimeout(() => { void flush() }, publishInterval)
        }
      }
    }

    try {
      const results = await Promise.allSettled(Array.from({ length: parallel }, () => worker().catch(cause => {
        if (signal.aborted) return
        controller.abort()
        throw cause
      })))
      await flush()
      if (writeError) {
        notifyError(t('suite.actionFailed'), { cause: writeError.cause })
        return
      }
      const failed = results.find(result => result.status === 'rejected')
      if (failed) {
        notifyError(t(gameIssueKey(failed.reason)), { cause: failed.reason })
        return
      }
      if (signal.aborted) return
      if (firstRejected !== undefined) {
        const index = firstRejected
        notifyWarning(l('review'), {
          action: { label: t('suite.edit'), onPress: () => {
            const current = session
            if (current?.game && current.resources === project.resources && current.target === project.target) {
              void offline.readTargets(current.game.id, current.target, [index]).then(entries => {
                revealEdit(current, index, entries[0]?.[1] ?? '')
              }).catch(cause => notifyError(t('suite.actionFailed'), { cause }))
            }
          } },
        })
      } else if (completed === total) {
        notifySuccess(l('translated'))
      }
    } catch (cause) {
      if (!signal.aborted) notifyError(t(gameIssueKey(cause)), { cause })
    } finally {
      dismissNotice(notice)
      if (session?.game?.id === project.game.id && session.target === project.target) {
        for (const listener of targetListeners) listener({ scope: project.game.id + ':' + project.target, count })
      }
      setBusy(undefined)
    }
  }

  async function output(project = session, captureOnly = false) {
    const id = project?.game?.id
    if (!project || !id || !offline || busy) return
    const controller = job.current = new AbortController()
    const { signal } = controller
    setBusy('export')
    const notice = notifyLoading(l('exporting'))
    try {
      project = await withTargets(project, signal)
      if (captureOnly) {
        const path = 'nola-' + project.runtime + '.json'
        project = { ...project, capture: true, resources: [], rows: project.rows.filter(row => row.path === path) }
      }
      signal.throwIfAborted()
      const invalid = project.rows.findIndex(row => row.target && (exceedsGameField(row) || !validGameText(row.source, row.target)))
      if (invalid >= 0) {
        const row = project.rows[invalid]
        const index = captureOnly && session ? session.rows.findIndex(item => item.path === row.path && item.source === row.source) : invalid
        if (index >= 0) revealEdit(project, index, row.target)
        return void notifyError(l(exceedsGameField(row) ? 'shorten' : 'check'))
      }
      const selectedFont = project.font ?? defaultFont
      const chinese = project.target.startsWith('zh') && project.rows.some(row => /\p{Script=Han}/u.test(row.target))
      const pack = project.rows.some(row => /\.pck$/i.test(row.path) && row.target.trim())
      const fallback = pack && (chinese || selectedFont.family)
        ? await offline.font(id, selectedFont.family || undefined, signal) : null
      const outputs = gameOutputs(project, fallback ?? undefined, signal)
      signal.throwIfAborted()
      const name = (launcher?.trim() || l('defaultLauncher')).replace(/\.exe$/i, '')
      await offline.begin(id, directory?.trim() ?? '', name + '.exe')
      let exportToken: string
      try {
        for await (const { path, content } of outputs) {
          signal.throwIfAborted()
          await offline.write(id, path, content, signal)
        }
        signal.throwIfAborted()
        exportToken = await offline.finish(id, {
          chinese, fontFamily: selectedFont.family, fontSize: selectedFont.size, language: project.target,
          encoding: project.encoding,
        })
      } catch (cause) {
        await offline.abort(id).catch(error => notifyError(t('suite.actionFailed'), { cause: error }))
        throw cause
      }
      if (!signal.aborted) {
        notifySuccess(project.capture ? l('captureHint') : l('exported'), {
          duration: NOTIFY_DURATION.warning,
          action: {
            label: l('openOutput'),
            onPress: () => void offline.openOutput(exportToken).catch(cause => notifyError(t('suite.actionFailed'), { cause })),
          },
        })
        return true
      }
    } catch (cause) {
      if (!signal.aborted) {
        const issue = cause instanceof Error ? cause.message : String(cause)
        notifyError(issue.includes('invalidGameLauncher') ? l('invalidLauncher')
          : issue.includes('invalidGameDirectory') ? l('invalidDirectory')
          : issue === 'controls' ? l('check') : issue === 'gameLanguageColumn' ? l('column')
          : issue === 'invalidGameFont' ? l('invalidFont') : issue === 'gameExportLaunchEntry' ? l('exportEntry')
            : t(gameIssueKey(cause)), { cause })
      }
    } finally {
      dismissNotice(notice)
      setBusy(undefined)
    }
  }

  const running = busy === 'translate'
  const complete = !!project && targetTotal === project.rows.length
  const locked = !!busy || !!edit
  const encodingOptions = [
    { value: 'auto', label: l('autoEncoding') },
    ...encodings.map(([value, label]) => ({ value, label })),
  ]
  const selectedFontValue = font.family ? 'system:' + font.family : 'default'
  const settingsCard = (
    <Card className="nola-section-card nola-settings-card">
      <CardContent className="nola-settings-content">
        <FieldGroup className="nola-settings-fields">
          <h4 className="nola-settings-heading">{t('session.processingGroup')}</h4>
          <Field className="nola-settings-field">
            <ModelAvailabilityLabel label={t('screen.targetLanguage')} hint={l('direction')} />
            <LanguageSelect
              value={target}
              codes={targetLanguages.length ? targetLanguages : LANGUAGE_CODES}
              label={t('screen.targetLanguage')}
              disabled={locked}
              onChange={changeTarget}
            />
          </Field>
          <Field className="nola-settings-field">
            <ModelAvailabilityLabel label={t('session.pipeline')} hint={l('pipeline')} />
            <SettingSelect
              id="game-offline-pipeline"
              ariaLabel={t('session.pipeline')}
              isDisabled={locked}
              value={manual ? 'cascade' : 'default'}
              options={[
                { value: 'default', label: t('session.followDefault') },
                { value: 'cascade', label: t('screen.cascade') },
              ]}
              onChange={value => {
                if (value === 'default') pickModel('', false)
                else pickModel(models.find(item => item.binding === model)?.binding ?? models[0]?.binding ?? '', true)
              }}
            />
          </Field>
          {manual && (
            <Field className="nola-settings-field">
              <ChoiceLabel id="game-offline-model" label={t('session.translationModel')} hint={t('gateway.mtHint')} />
              <SettingSelect
                id="game-offline-model"
                ariaLabel={t('session.translationModel')}
                isDisabled={locked}
                value={selection}
                options={[
                  ...(!selection ? [{ value: '', label: t('screen.select'), isDisabled: true }] : []),
                  ...models.map(item => ({ value: item.binding, label: item.name })),
                  ...pending,
                ]}
                onChange={value => pickModel(value, true)}
              />
            </Field>
          )}
          <Field className="nola-settings-field">
            <ChoiceLabel id="game-offline-encoding" label={l('encoding')} hint={l('encodingHint')} />
            {project ? (
              <Input id="game-offline-encoding" aria-label={l('encoding')} readOnly
                value={encodingOptions.find(option => option.value === encoding)?.label ?? l('autoEncoding')} />
            ) : (
              <SettingSelect
                id="game-offline-encoding"
                ariaLabel={l('encoding')}
                isDisabled={locked}
                value={encoding}
                options={encodingOptions}
                onChange={setEncoding}
              />
            )}
          </Field>
          {showFont && (
            <Field className="nola-settings-field">
              <ChoiceLabel id="game-offline-font" label={l('font')} hint={l('fontHint')} />
              <SettingSelect
                id="game-offline-font"
                ariaLabel={l('font')}
                isDisabled={locked}
                value={selectedFontValue}
                options={[
                  { value: 'default', label: l('defaultFont') },
                  ...(font.family && !fonts.includes(font.family) ? [{ value: selectedFontValue, label: font.family }] : []),
                  ...fonts.map(family => ({ value: 'system:' + family, label: family })),
                ]}
                onChange={value => changeFont({ ...font, family: value === 'default' ? '' : value.slice('system:'.length) })}
              />
            </Field>
          )}
          {project?.game?.fontSize && (
            <Field className="nola-settings-field">
              <ChoiceLabel id="game-offline-size" label={l('fontSize')} hint={l('fontSizeHint')} />
              <SettingSelect
                id="game-offline-size"
                ariaLabel={l('fontSize')}
                isDisabled={locked}
                value={String(font.size)}
                options={[80, 90, 100, 110, 120].map(size => ({ value: String(size), label: size + '%' }))}
                onChange={value => changeFont({ ...font, size: Number(value) })}
              />
            </Field>
          )}
          <Field className="nola-settings-field">
            <ChoiceLabel id="game-offline-batch" label={l('batch')}
              hint={l('batchHint').replace('{limit}', recommendedLimit.toLocaleString(language))} />
            <SettingSelect
              id="game-offline-batch"
              ariaLabel={l('batch')}
              isDisabled={locked}
              value={String(batchLimitFor(batchModel))}
              options={[
                ...batchOptions.map(limit => ({ value: String(limit), label: limit.toLocaleString(language) })),
                { value: '0', label: l('batchSingle') },
              ]}
              onChange={value => setBatchLimits(previous => {
                const next = { ...previous }
                if (Number(value) === recommendedLimit) delete next[batchModel]
                else next[batchModel] = Number(value)
                return next
              })}
            />
          </Field>
          {project?.runtime && (
            <Field className="nola-settings-field">
              <ChoiceLabel id="game-offline-capture" label={l('capture')} hint={l('captureHint')} />
              <SettingSelect
                id="game-offline-capture"
                ariaLabel={l('capture')}
                isDisabled={locked || !project.rows.length || project.rows.some(row => row.path === 'nola-' + project.runtime + '.json')}
                value={project.capture ? 'on' : 'off'}
                options={[{ value: 'on', label: l('captureOn') }, { value: 'off', label: l('captureOff') }]}
                onChange={value => update({ ...project, capture: value === 'on' })}
              />
            </Field>
          )}
          <Field className="nola-settings-field">
            <FieldLabel htmlFor="game-offline-directory">{l('directory')}</FieldLabel>
            <InputGroup className="settings-path-input">
              <InputGroupInput id="game-offline-directory" disabled={locked} spellCheck={false}
                value={directory ?? project?.game?.outputParent ?? ''} placeholder={l('parent')}
                onChange={event => setDirectory(event.target.value)}
                onBlur={() => { if (!directory?.trim()) setDirectory(undefined) }} />
              <InputGroupAddon align="inline-end">
                <Button variant="bare" size="icon-sm" disabled={locked} tooltip={l('directory')}
                  aria-label={l('directory')} onClick={() => void chooseOutput()}>
                  <FolderOpen />
                </Button>
              </InputGroupAddon>
            </InputGroup>
          </Field>
          {window.nolaTranslator?.isWindows && (
            <Field className="nola-settings-field">
              <FieldLabel htmlFor="game-offline-launcher">{l('launcher')}</FieldLabel>
              <InputGroup>
                <InputGroupInput id="game-offline-launcher" disabled={locked} spellCheck={false}
                  value={launcher ?? l('defaultLauncher')} onChange={event => setLauncher(event.target.value)}
                  onBlur={() => setLauncher(launcher?.trim().replace(/\.exe$/i, '') || undefined)} />
                <InputGroupAddon align="inline-end">.exe</InputGroupAddon>
              </InputGroup>
            </Field>
          )}
          <TextProcessingSceneField scene={scene} model={model} disabled={locked} />
        </FieldGroup>
      </CardContent>
    </Card>
  )

  return (
    <div className="nola-overlay-page game-offline-page">
      <PageHeader
        title={l('offline')}
        subtitle={t('suite.gameOfflinePageDescription')}
        actions={project && <>
          <Button variant="bare" disabled={locked} onClick={() => {
            if ([...targetCounts.values()].some(count => count > 0)) setConfirm(true)
            else close()
          }}>
            <X data-icon="inline-start" />{t('common.close')}
          </Button>
          {project.runtime && !complete && !running && (
            <Button variant="secondary" disabled={locked} tooltip={l('captureHint')} onClick={() => void output(project, true)}>
              <Download data-icon="inline-start" />{l('captureExport')}
            </Button>
          )}
          {running ? (
            <Button onClick={() => job.current?.abort()}>
              <Square data-icon="inline-start" />{t('screen.stop')}
            </Button>
          ) : complete ? (
            <Button disabled={locked} onClick={() => void output()}>
              <Download data-icon="inline-start" />{project?.capture && !project.rows.length ? l('captureExport') : t('suite.export')}
            </Button>
          ) : (
            <Button disabled={locked} onClick={() => void translate()}>
              <Play data-icon="inline-start" />{t('suite.translate')}
            </Button>
          )}
        </>}
      />
      <input type="file" hidden accept=".json" ref={draft} onChange={event => void restore(event.currentTarget)} />
      {!project && (
        <Card className="nola-overlay-preview">
          <CardContent>
            <div className="video-canvas" style={{ minHeight: 'var(--feature-preview-height)' }}
              data-loaded="false" data-dragging={dragging}
              onDragOver={event => {
                if (!event.dataTransfer.types.includes('Files')) return
                event.preventDefault()
                const canDrop = !!offline?.openDropped && !busy && !opening.current
                event.dataTransfer.dropEffect = canDrop ? 'copy' : 'none'
                setDragging(canDrop)
              }}
              onDragLeave={event => {
                if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
                setDragging(false)
              }}
              onDrop={event => {
                if (!event.dataTransfer.types.includes('Files')) return
                event.preventDefault()
                setDragging(false)
                if (!offline?.openDropped || busy || opening.current) return
                const items = Array.from(event.dataTransfer.items).filter(item => item.kind === 'file')
                if (items.length === 1) void open(false, undefined, items[0])
                else if (items.length > 1) notifyWarning(l('dropOne'))
              }}>
              <EmptyState icon={Gamepad2} label={offline ? l(offline.openDropped ? 'drop' : 'hint') : t('workbench.runtimeUnavailable')}>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button disabled={!!busy || !offline} onClick={() => void open()}>
                    <FileUp data-icon="inline-start" />{l('choose')}
                  </Button>
                  <Button variant="secondary" disabled={!!busy || !offline} onClick={() => void open(true)}>
                    <FolderOpen data-icon="inline-start" />{l('folder')}
                  </Button>
                </div>
              </EmptyState>
            </div>
          </CardContent>
        </Card>
      )}
      {settingsCard}
      {project && (
        <Card className="game-offline-review">
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <InputGroup className="w-full max-w-xs">
                <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label={l('search')}
                  placeholder={l('search')}
                  disabled={!!edit}
                  value={query}
                  onChange={event => resetList(event.target.value)}
                />
              </InputGroup>
              <div className="flex flex-wrap gap-2">
                <Button variant="bare" size="sm" disabled={locked} onClick={() => draft.current?.click()}>
                  <Upload data-icon="inline-start" />{l('restore')}
                </Button>
                <Button variant="bare" size="sm" disabled={locked} onClick={() => void saveDraft(project)}>
                  <Download data-icon="inline-start" />{l('draft')}
                </Button>
              </div>
            </div>
            <div ref={table} className="game-offline-rows" onScroll={onTableScroll}>
              <GameOfflineTable total={project.rows.length} rowCount={rowCount}>
                {before > 0 && <tr aria-hidden="true"><td colSpan={3} style={{ height: before }} /></tr>}
                {visible.map((index, offset) => {
                  const row = project.rows[index]
                  const value = visibleTargets?.get(index) ?? ''
                  return <GameOfflineRow key={index} index={index} rowIndex={start + offset + 2}
                    source={row.source} value={value} locked={locked || !visibleTargets?.has(index)}
                    draft={edit?.index === index && !busy ? edit.text : undefined}
                    onEdit={() => setEdit({ index, text: value })}
                    onDraft={text => setEdit({ index, text })}
                    onSave={() => void saveEdit()} onCancel={finishEdit}
                    onTranslate={() => void translate(project, [], index)} />
                })}
                {after > 0 && <tr aria-hidden="true"><td colSpan={3} style={{ height: after }} /></tr>}
              </GameOfflineTable>
              {matches?.length === 0 && <NoMatches />}
            </div>
          </CardContent>
        </Card>
      )}
      <Dialog
        open={busy === 'read' || busy === 'restore'}
        onOpenChange={next => { if (!next) job.current?.abort() }}
      >
        <DialogContent>
          <CardContent className="flex flex-col gap-3">
            <DialogTitle className="text-center type-body tabular-nums">
              {busy === 'restore' ? l('restore') : l('reading') + ' ' + readPercent + '%'}
            </DialogTitle>
            <Progress
              value={busy === 'restore' ? null : readPercent}
              aria-label={l(busy === 'restore' ? 'restore' : 'reading')}
            />
          </CardContent>
        </DialogContent>
      </Dialog>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('suite.unsaved')}</DialogTitle></DialogHeader>
          <CardContent>{l('discard')}</CardContent>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirm(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={close}>{t('suite.discard')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
