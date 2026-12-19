import { useEffect, useLayoutEffect, useMemo, useRef, useState, type UIEvent } from 'react'
import { Check, Download, FileUp, FolderOpen, Gamepad2, Languages, Play, Search, Square, Upload, X } from 'lucide-react'
import { useI18n } from '@/i18n'
import { getBridge, stores, useStore } from '@/store'
import { useAvailableModels, usePendingModelOptions } from '@/available-models'
import { useScreenLanguageModels } from '@/model-options'
import { PageHeader } from '@/components/primitives'
import { ChoiceLabel } from '@/components/primitives/ChoiceField'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { dismissNotice, NOTIFY_DURATION, notifyError, notifyInfo, notifyLoading, notifySuccess, notifyUpdate, notifyWarning } from '@/components/primitives/notify'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyState, NoMatches } from '@/components/ui/empty'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldGroup } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Progress } from '@/components/ui/progress'
import { Textarea } from '@/components/ui/textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { LANGUAGE_CODES } from '../../../shared/languages'
import type { GameTranslationBridge, OfflineGameTarget } from '../../../shared/game-translation'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { bindingIsLocal, gatewayConcurrency } from '../../../shared/model-gateway'
import { repairGameLabel, translateGameText, validGameText } from '../../../shared/game-dictionary'
import { maskSubtitle, sceneWordRules } from '../../../shared/word-rules'
import { SettingSelect } from '../settings/SettingsPage'
import { ProcessingIconButton } from '../settings/text-processing/ProcessingPage'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useActiveRules } from '../settings/text-processing/text-processing-preview'
import { useWordRules } from '../settings/word-rules/useWordRules'
import { ModelAvailabilityLabel } from '../workspace/ModelAvailabilityLabel'
import '../video/video.css'
import { gameIssueKey } from './GameTranslationPage'
import { offlineText } from './offline-text'
import { exceedsGameField, gameDraft, gameOutputs, readGame, restoreGameDraft, type GameProject } from './game-files'

const sources = ['auto', ...LANGUAGE_CODES]
const overscan = 5
const targetBatchSize = 64
const exportReadSize = 512
const publishInterval = 350
const scene = 'game:offline'
type Batch = NonNullable<Awaited<ReturnType<NonNullable<GameTranslationBridge['offline']>['startup']>>>
type FontSettings = NonNullable<GameProject['font']>
const defaultFont: FontSettings = { family: '', size: 100 }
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

function encodeFile(content: string | Uint8Array) {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
  // Encode whole groups of three so only the last chunk can contain padding.
  const step = 3 * 8192
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + step))))
  }
  return chunks.join('')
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
  const [source, setSource] = useState(project?.source ?? 'auto')
  const [target, setTarget] = useState(project?.target ?? settings.translation.targetLanguage)
  const [encoding, setEncoding] = useState(project?.encoding || 'auto')
  const [font, setFont] = useState(project?.font ?? defaultFont)
  const [fonts, setFonts] = useState<string[]>([])
  const showFont = !!(project?.game?.customFont || project?.resources.some(resource => resource.systemFont))
  const [busy, setBusy] = useState<'choose' | 'read' | 'restore' | 'translate' | 'export' | 'save'>()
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
  const languages = useScreenLanguageModels({ source, binding: manual ? selection : undefined, needsOcr: false })
  const { mtBinding: model, sourceLanguages, targetLanguages, targetsFor } = languages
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
  const start = Math.max(0, Math.min(scrollRow, rowCount - visibleCount) - overscan)
  const end = Math.min(rowCount, start + visibleCount + overscan * 2)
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
      if (measured) setScrollRow(Math.floor(node.scrollTop / measured))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (row) observer.observe(row)
    return () => observer.disconnect()
  }, [projectId, visible[0]])

  useLayoutEffect(() => {
    if (jump.current === undefined || !table.current || search) return
    table.current.scrollTop = jump.current * rowHeight
    setScrollRow(Math.floor(table.current.scrollTop / rowHeight))
    jump.current = undefined
  }, [edit, search, rowHeight])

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
        if (!sources.includes(request.from) || !LANGUAGE_CODES.includes(request.to)) throw new Error('invalidLanguage')
        setSource(request.from)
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

  function changeDirection(from: string, to: string) {
    if (busy || (from === source && to === target)) return
    setSource(from)
    setTarget(to)
    if (!project) return
    if (to === target) {
      update({ ...project, source: from })
      return
    }
    setTargetTotal(targetCounts.get(to) ?? 0)
    update({ ...project, source: from, target: to })
  }

  function revealEdit(current: GameProject, index: number, text: string) {
    if (session?.game?.id !== current.game?.id || session?.target !== current.target) return
    jump.current = index
    setQuery('')
    setScrollRow(index)
    setEdit({ index, text })
  }

  function onTableScroll(event: UIEvent<HTMLDivElement>) {
    setScrollRow(Math.floor(event.currentTarget.scrollTop / rowHeight))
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

  async function open(folder = false, request?: Batch) {
    if (!offline || busy) return
    setBusy(request ? 'read' : 'choose')
    setReadPercent(0)
    const controller = job.current = new AbortController()
    try {
      const game = request?.game ?? await offline.choose(folder)
      if (!game || controller.signal.aborted) return
      setBusy('read')
      const inputs = game.files.map(({ path, size }) => ({
        name: path.split('/').at(-1) ?? path,
        webkitRelativePath: game.name + '/' + path,
        size: /\.rbpack$/i.test(path) ? Math.min(size, 96 * 1024 * 1024) : size,
        async arrayBuffer() {
          const binary = atob(await offline.read(game.id, path))
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
          return bytes.buffer
        },
      }))
      const result = await readGame(inputs, request?.from ?? source, request?.to ?? target, controller.signal, setReadPercent,
        encoding === 'auto' ? undefined : encoding)
      result.game = { id: game.id, customFont: game.customFont, fontSize: game.fontSize }
      result.font = font
      result.encoding = encoding
      if (controller.signal.aborted) return
      if (!result.rows.length) return notifyError(l('empty'), {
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
      setSource(result.source)
      setTarget(result.target)
      resetList()
      update(result)
      if (result.skipped) notifyWarning(l('skipped') + ' · ' + result.skipped)
      if (request) {
        await translate(result, request.only)
        if (!(targetCounts.get(result.target) ?? 0)) return
        if (await output(result) && request.play) {
          await offline.launch(game.id, result.engine.includes('EasyRPG') ? result.target : undefined)
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted) notifyError(t('suite.actionFailed'), { cause })
    } finally {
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
    const api = getBridge()?.app
    if (!api?.directModel) return void notifyError(t('workbench.runtimeUnavailable'))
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
      const cancellations = Array.from(activeRequests, id => api.cancelLanguageModel?.(id))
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

    const worker = async () => {
      while (!signal.aborted && !stoppedForFailures && next < queue.length) {
        const index = queue[next++]
        const row = project.rows[index]
        const cacheKey = JSON.stringify([row.fixedBytes, row.utf8Limit, row.source])
        const translation = cache.get(cacheKey) ?? translateGameText(row.source, async text => {
          signal.throwIfAborted()
          // Some display fonts swap upper and lower case to select small capitals.
          const input = row.fixedBytes !== undefined && /^[a-z][A-Z]+(?: [a-z][A-Z]+)+$/.test(text)
            ? text.toLowerCase().replace(/\b[a-z]/g, char => char.toUpperCase()) : text
          const id = crypto.randomUUID()
          activeRequests.add(id)
          try {
            const result = await api.directModel!({
              id, kind: 'mt', model: activeModel, scenario: 'game', textScene: scene,
              taskMode: 'offline', maxConcurrency: parallel, text: input,
              source: project.source, target: project.target, skipUnsupportedGlossary: true,
            })
            const repaired = repairGameLabel(text, result.text, project.target, row.utf8Limit)
            return maskSubtitle(wordRules, repaired, project.target, 'game')
          } finally {
            activeRequests.delete(id)
          }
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

  async function output(project = session) {
    const id = project?.game?.id
    if (!project || !id || !offline || busy) return
    const controller = job.current = new AbortController()
    const { signal } = controller
    setBusy('export')
    const notice = notifyLoading(l('exporting'))
    try {
      project = await withTargets(project, signal)
      signal.throwIfAborted()
      const invalid = project.rows.findIndex(row => row.target && (exceedsGameField(row) || !validGameText(row.source, row.target)))
      if (invalid >= 0) {
        const row = project.rows[invalid]
        revealEdit(project, invalid, row.target)
        return void notifyError(l(exceedsGameField(row) ? 'shorten' : 'check'))
      }
      const selectedFont = project.font ?? defaultFont
      const chinese = project.target.startsWith('zh') && project.rows.some(row => /\p{Script=Han}/u.test(row.target))
      const pack = project.rows.some(row => /\.pck$/i.test(row.path) && row.target.trim())
      const fallback = pack && (chinese || selectedFont.family)
        ? await offline.font(id, selectedFont.family || undefined) : null
      const outputs = await gameOutputs(project, fallback ? Uint8Array.from(atob(fallback), c => c.charCodeAt(0)) : undefined)
      signal.throwIfAborted()
      await offline.begin(id)
      let exportToken: string
      try {
        for (const { path, content } of outputs.values()) {
          signal.throwIfAborted()
          await offline.write(id, path, encodeFile(content))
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
        notifySuccess(l('exported'), {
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
        const issue = cause instanceof Error ? cause.message : ''
        notifyError(issue === 'controls' ? l('check') : issue === 'gameLanguageColumn' ? l('column')
          : issue === 'invalidGameFont' ? l('invalidFont') : issue === 'gameExportLaunchEntry' ? l('exportEntry')
            : t('suite.actionFailed'), { cause })
      }
    } finally {
      dismissNotice(notice)
      setBusy(undefined)
    }
  }

  const running = busy === 'translate'
  const complete = !!project && targetTotal === project.rows.length
  const canSwap = source !== 'auto' && sourceLanguages.includes(target) && targetsFor(target).includes(source)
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
          <Field className="nola-settings-field nola-language-pair-field">
            <ModelAvailabilityLabel label={t('shellUi.languageDirection')} hint={l('direction')} />
            <LanguageDirectionSelect
              source={source}
              target={target}
              sourceCodes={sourceLanguages}
              targetCodes={targetLanguages}
              unavailable={languages.unavailable}
              requiredModels={languages.requiredModels}
              disabled={locked}
              onSourceChange={from => {
                const targets = targetsFor(from)
                changeDirection(from, targets.includes(target) ? target : targets[0] ?? target)
              }}
              onTargetChange={to => changeDirection(source, to)}
              onSwap={canSwap ? () => changeDirection(target, source) : undefined}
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
          <TextProcessingSceneField scene={scene} model={model} disabled={locked} />
          {manual && (
            <Field className="nola-settings-field">
              <ChoiceLabel id="game-offline-model" label={t('screen.model')} hint={t('gateway.mtHint')} />
              <SettingSelect
                id="game-offline-model"
                ariaLabel={t('screen.model')}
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
        </FieldGroup>
      </CardContent>
    </Card>
  )

  return (
    <div className="nola-overlay-page game-offline-page">
      <PageHeader
        title={l('offline')}
        actions={project && <>
          <Button variant="bare" disabled={locked} onClick={() => {
            if ([...targetCounts.values()].some(count => count > 0)) setConfirm(true)
            else close()
          }}>
            <X data-icon="inline-start" />{t('common.close')}
          </Button>
          {running ? (
            <Button onClick={() => job.current?.abort()}>
              <Square data-icon="inline-start" />{t('screen.stop')}
            </Button>
          ) : complete ? (
            <Button disabled={locked} onClick={() => void output()}>
              <Download data-icon="inline-start" />{t('suite.export')}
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
            <div className="video-canvas" style={{ minHeight: 'var(--feature-preview-height)' }} data-loaded="false">
              <EmptyState icon={Gamepad2} label={offline ? l('hint') : t('workbench.runtimeUnavailable')}>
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
              <Table aria-label={l('offline')} aria-rowcount={rowCount + 1} className="table-fixed">
                <TableHeader className="sticky top-0 z-10 bg-card">
                  <TableRow>
                    <TableHead scope="col">
                      <span className="inline-flex items-center gap-2">
                        {t('suite.source')}
                        <Badge className="tabular-nums">{project.rows.length.toLocaleString(language)}</Badge>
                      </span>
                    </TableHead>
                    <TableHead scope="col">{l('target')}</TableHead>
                    <TableHead scope="col" className="w-20 text-center">{t('suite.textActions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {start > 0 && <tr aria-hidden="true"><td colSpan={3} style={{ height: start * rowHeight }} /></tr>}
                  {visible.map((index, offset) => {
                    const row = project.rows[index]
                    const value = visibleTargets?.get(index) ?? ''
                    const rowLocked = locked || !visibleTargets?.has(index)
                    const draft = edit?.index === index && !busy ? edit : undefined
                    const openEdit = () => setEdit({ index, text: value })
                    return (
                      <TableRow key={index} data-offline-row="" aria-rowindex={start + offset + 2}>
                        <TableCell><span className="block truncate" title={row.source}>{row.source}</span></TableCell>
                        <TableCell
                          id={'game-target-' + index}
                          tabIndex={rowLocked ? -1 : 0}
                          className={rowLocked ? undefined : 'cursor-text'}
                          aria-keyshortcuts={rowLocked ? undefined : 'Enter F2'}
                          onDoubleClick={rowLocked ? undefined : openEdit}
                          onKeyDown={rowLocked ? undefined : event => {
                            if (event.key !== 'Enter' && event.key !== 'F2') return
                            event.preventDefault()
                            openEdit()
                          }}
                        >
                          {draft ? (
                            <Textarea
                              autoFocus
                              rows={1}
                              className="game-offline-editor"
                              aria-label={l('edit')}
                              value={draft.text}
                              onChange={event => setEdit({ index, text: event.target.value })}
                              onKeyDown={event => {
                                if (event.nativeEvent.isComposing) return
                                if (event.key === 'Enter' && !event.shiftKey) {
                                  event.preventDefault()
                                  void saveEdit()
                                } else if (event.key === 'Escape') {
                                  event.preventDefault()
                                  finishEdit()
                                }
                              }}
                            />
                          ) : <span className="block truncate" title={value || l('edit')}>{value}</span>}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-center">
                            {draft ? <>
                                <ProcessingIconButton label={t('suite.save')} onClick={() => void saveEdit()}>
                                <Check />
                              </ProcessingIconButton>
                              <ProcessingIconButton label={t('common.cancel')} onClick={finishEdit}>
                                <X />
                              </ProcessingIconButton>
                            </> : (
                              <ProcessingIconButton
                                  label={value.trim() ? l('retry') : t('suite.translate')}
                                  disabled={rowLocked}
                                onClick={() => void translate(project, [], index)}
                              >
                                <Languages />
                              </ProcessingIconButton>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                  {end < rowCount && <tr aria-hidden="true"><td colSpan={3} style={{ height: (rowCount - end) * rowHeight }} /></tr>}
                </TableBody>
              </Table>
              {matches?.length === 0 && <NoMatches />}
            </div>
          </CardContent>
        </Card>
      )}
      <Dialog
        open={busy === 'read' || busy === 'restore'}
        onOpenChange={next => { if (!next) job.current?.abort() }}
      >
        <DialogContent className="max-w-sm">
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
