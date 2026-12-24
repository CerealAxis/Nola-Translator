import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getBridge, stores, useStore } from '@/store'
import { useI18n } from '@/i18n'
import { dismissNotice, notifyError, notifyRetryableFailure, notifySuccess, notifyWarning } from '@/components/primitives/notify'
import { SUPPORT_ERROR_CATALOG, type SupportErrorCode } from '../../../shared/error-catalog'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { retainRevision, switchTrack, videoCommandSchema, type JobSummary, type SavedVideoProject, type VideoCommand, type VideoMemory, type VideoProject, type VideoReply } from '../../../shared/video-jobs'
import { parseSubtitles, type SubtitleDocument } from '../../../shared/video-subtitles'
import type { VideoCue } from '../../../shared/video-translation'
import { receiveDrafts, type VideoDraftInput } from './video-handoff'
import { useVideoConfirm } from './VideoConfirm'
import { defaults } from './VideoSettings'
import { videoText } from './video-text'

type SubtitleImport = { name: string; bytes: Uint8Array; doc?: SubtitleDocument }
const lastProjectKey = 'nola.video.last-project'
let currentId: string | undefined = readCurrentProject()
let outstanding: Promise<void> = Promise.resolve()
let liveProject: { current: () => VideoProject; accept: (project: VideoProject) => void; flush: () => Promise<void> } | undefined
const pendingSaves = new Map<object, () => Promise<void>>()
const flushBridges = new WeakSet<object>()
let memoryEntries: VideoMemory[] = []
const memoryListeners = new Set<() => void>()

function readCurrentProject() {
  try {
    const id = localStorage.getItem(lastProjectKey) ?? undefined
    return id === '' || videoCommandSchema.safeParse({ action: 'current', id }).success ? id : undefined
  } catch { return undefined }
}

function rememberProject(id: string | undefined) {
  currentId = id
  try {
    if (id === undefined) localStorage.removeItem(lastProjectKey)
    else localStorage.setItem(lastProjectKey, id)
  } catch { /* The current session still keeps its selection in memory. */ }
}

function subscribeMemory(listener: () => void) {
  memoryListeners.add(listener)
  return () => { memoryListeners.delete(listener) }
}

function setMemory(entries: VideoMemory[]) {
  memoryEntries = entries
  memoryListeners.forEach(listener => listener())
}

async function flushVideoEdits() {
  await outstanding
  while (pendingSaves.size) await Promise.all([...pendingSaves.values()].map(save => save()))
}

function replaceRows(draft: VideoProject, cues: VideoCue[], keep = true) {
  const retained = new Set(cues.map(row => row.id))
  const hiddenRows = { ...draft.hiddenRows }
  for (const [key, track] of Object.entries(draft.tracks)) {
    const removed = track.filter(row => !retained.has(row.id))
    if (removed.length) hiddenRows[key] = removed
  }
  return { cues, hiddenRows, previous: keep ? retainRevision(draft) : draft.previous }
}

export function useVideoProject() {
  const { language, t } = useI18n()
  const label = videoText(language)
  const { confirm, confirmation } = useVideoConfirm()
  const settings = useStore(stores.settings, value => value.settings) ?? DEFAULT_SETTINGS
  const api = getBridge()?.video
  const fresh = (): VideoProject => ({
    id: crypto.randomUUID(), name: 'subtitle', version: 0, source: settings.recognition.sourceLanguage || 'auto',
    target: settings.translation.targetLanguage || 'zh', cues: [], options: defaults, tracks: {}, previous: {},
  })
  const [project, render] = useState(fresh)
  const latest = useRef(project)
  const [summary, setSummary] = useState<JobSummary>()
  const [projects, setProjects] = useState<SavedVideoProject[]>([])
  const [opening, setOpening] = useState(true)
  const openingRef = useRef(true)
  const starting = useRef(false)
  const [cancelling, setCancelling] = useState(false)
  const dismissing = useRef(false)
  const [subtitleImport, setSubtitleImport] = useState<SubtitleImport>()
  const memory = useSyncExternalStore(subscribeMemory, () => memoryEntries)
  const [url, setUrl] = useState<string>()
  const [last, setLast] = useState<string>()
  const dirty = useRef(false)
  const saveKey = useRef({})
  const saveNotice = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mounted = useRef(true)
  const active = useRef(false)
  const jobEvents = useRef(0)
  const running = summary?.state === 'running'
  function report(cause: unknown) {
    const message = String(cause)
    const reason = message.includes('VIDEO_MEDIA') ? label('media')
      : message.includes('VIDEO_CONFLICT') ? label('conflict')
      : message.includes('VIDEO_BUSY') ? label('wait')
      : /VIDEO_(NO_SUBTITLES|EMPTY_FILE)/.test(message) ? label('empty')
      : message.includes('VIDEO_WRITE') ? label('unsaved')
      : t('workbench.taskFailed')
    notifyError(reason, { cause })
  }
  function reportFinished(update: JobSummary) {
    const { error, name, state } = update
    const code = error && Object.hasOwn(SUPPORT_ERROR_CATALOG, error) ? error as SupportErrorCode : undefined
    if (error || state === 'failed') {
      const reason = code ? t(SUPPORT_ERROR_CATALOG[code].messageKey)
        : error === 'encoding' ? label('transcode') : error === 'media' ? label('media')
        : error === 'auth' ? label('auth') : error === 'storage' ? label('unsaved') : t('workbench.taskFailed')
      notifyError(reason, { description: name, supportCode: code })
    } else if (state === 'partial') notifyWarning(label('partial'), { description: name })
    else if (state === 'completed' && latest.current.id === update.id && !dirty.current) notifySuccess(t('videoTranslation.done'))
  }
  const job = async (request: VideoCommand, file?: File) => {
    if (!api?.job) throw new Error(t('workbench.runtimeUnavailable'))
    return api.job(request, file)
  }
  function display(next: VideoProject) {
    latest.current = next
    if (mounted.current) render(next)
  }
  function choose(reply: VideoReply) {
    if (reply.projects) setProjects(reply.projects)
    if (!reply.project) return
    rememberProject(reply.project.id)
    dirty.current = false
    active.current = reply.summary?.state === 'running'
    setSummary(reply.summary)
    setUrl(reply.mediaUrl)
    setLast(undefined)
    setMemory(reply.memory ?? [])
    display(reply.project)
  }
  function clearSaveNotice() {
    if (saveNotice.current) dismissNotice(saveNotice.current)
    saveNotice.current = null
  }
  function flush() {
    clearTimeout(timer.current)
    const request = outstanding.then(async () => {
      if (!dirty.current) {
        pendingSaves.delete(saveKey.current)
        return
      }
      const draft = latest.current
      const result = await job({ action: 'save', project: draft, redo: true })
      if (!result.project) throw new Error('VIDEO_WRITE')
      if (latest.current.id !== draft.id) return
      if (mounted.current && result.projects) setProjects(result.projects)
      clearSaveNotice()
      if (currentId !== draft.id) rememberProject(draft.id)
      if (latest.current === draft) {
        dirty.current = false
        pendingSaves.delete(saveKey.current)
        display(result.project)
      } else display({ ...latest.current, version: result.project.version })
    })
    outstanding = request.catch(() => {})
    return request
  }
  async function leaveDraft() {
    while (dirty.current) await flush()
  }
  function autosave() {
    const request = flush()
    void request.catch(cause => {
      if (saveNotice.current) return
      if (String(cause).includes('VIDEO_CONFLICT')) {
        saveNotice.current = notifyError(label('conflict'), { cause })
        return
      }
      const { id } = latest.current
      saveNotice.current = notifyRetryableFailure(label('unsaved'), {
        cause,
        action: { label: t('common.retry'), onPress: () => {
          clearSaveNotice()
          if (latest.current.id === id && dirty.current) autosave()
        } },
      })
    })
    return request
  }
  function patch(change: Partial<VideoProject>) {
    const next = { ...latest.current, ...change }
    display(next)
    if (!next.version && !next.cues.length && !next.media) return
    dirty.current = true
    pendingSaves.set(saveKey.current, autosave)
    clearTimeout(timer.current)
    timer.current = setTimeout(autosave, 200)
  }
  function replace(cues: VideoCue[], keep = true) {
    patch(replaceRows(latest.current, cues, keep))
  }

  async function deleteCue(projectId: string, target: string, cueId: string) {
    try {
      await liveProject?.flush()
      const request = outstanding.then(async () => {
        const live = liveProject?.current().id === projectId ? liveProject : undefined
        const draft = live?.current() ?? (await job({ action: 'current', id: projectId })).project
        if (!draft) return
        const original = switchTrack(draft, target)
        if (!original.cues.some(cue => cue.id === cueId)) return
        if (original.cues.some(cue => cue.id === cueId && cue.protected)) throw new Error('VIDEO_CONFLICT')
        const change = switchTrack({ ...original, ...replaceRows(original, original.cues.filter(cue => cue.id !== cueId)) }, draft.target)
        const result = await job({ action: 'save', project: change, redo: true })
        if (!result.project || !live || liveProject !== live || live.current().id !== projectId) return
        const current = live.current()
        if (current === draft) live.accept(result.project)
        else {
          const latestTrack = switchTrack(current, target)
          const next = { ...latestTrack, ...replaceRows(latestTrack, latestTrack.cues.filter(cue => cue.id !== cueId)) }
          live.accept({ ...switchTrack(next, current.target), version: result.project.version })
        }
      })
      outstanding = request.catch(() => {})
      await request
    } catch (cause) { report(cause) }
  }
  async function forgetMemory(entry: VideoMemory) {
    try {
      const reply = await job({ action: 'forget', memory: entry })
      if (reply.memory) setMemory(reply.memory)
    } catch (cause) { report(cause) }
  }
  function edit(row: VideoCue, change: Partial<VideoCue>) {
    const rows = latest.current.cues.map(cue => cue.id === row.id
      ? { ...cue, ...change, revision: (cue.revision ?? 0) + 2 } : cue)
    replace(rows, false)
  }
  async function cancel() {
    if (dismissing.current || openingRef.current || starting.current) return
    dismissing.current = true
    setCancelling(true)
    try {
      const { id, version } = latest.current
      if (version) await job({ action: 'cancel', id })
      await leaveDraft()
      if (latest.current.id !== id) return
      rememberProject('')
      active.current = false
      setSummary(undefined)
      setLast(undefined)
      setUrl(undefined)
      setSubtitleImport(undefined)
      display(fresh())
    } finally {
      dismissing.current = false
      setCancelling(false)
    }
  }
  async function switchDraft(load: () => Promise<VideoReply | undefined>) {
    if (active.current || dismissing.current || openingRef.current || starting.current) return notifyError(label('wait'))
    openingRef.current = true
    setOpening(true)
    try {
      await flushVideoEdits()
      const reply = await load()
      await leaveDraft()
      if (reply && mounted.current) choose(reply)
    } finally {
      openingRef.current = false
      if (mounted.current) setOpening(false)
    }
  }
  async function create(input: Partial<VideoProject>, media?: File, copy = false) {
    await switchDraft(async () => {
      const next = { ...fresh(), options: latest.current.options, source: latest.current.source, target: latest.current.target,
        ...input, id: crypto.randomUUID(), version: 0 }
      next.cues = next.cues.map(row => ({ ...row, id: row.id ?? crypto.randomUUID() }))
      const result = await job({ action: 'save', project: next, redo: copy }, media)
      if (!result.duplicate) return result
      const decision = await confirm({ title: label('duplicate'), detail: next.name, action: label('open'), alternative: label('duplicateDraft') })
      if (decision === 'alternative') return job({ action: 'save', project: next, redo: true }, media)
      if (decision === true) return job({ action: 'open', id: result.duplicate })
    })
  }
  async function attach(file: File) {
    if (active.current || dismissing.current || openingRef.current || starting.current) return notifyError(label('wait'))
    openingRef.current = true
    setOpening(true)
    try {
      await flushVideoEdits()
      const request = outstanding.then(async () => {
        const draft = latest.current
        const reply = await job({ action: 'save', project: draft, redo: true }, file)
        if (!reply.project) throw new Error('VIDEO_WRITE')
        const project = latest.current === draft ? reply.project
          : { ...latest.current, version: reply.project.version, media: reply.project.media }
        const stillDirty = dirty.current && latest.current !== draft
        if (mounted.current) choose({ ...reply, project })
        else display(project)
        dirty.current = stillDirty
      })
      outstanding = request.catch(() => {})
      await request
    } finally {
      openingRef.current = false
      if (mounted.current) setOpening(false)
    }
  }
  function inspectSubtitle(name: string, bytes: Uint8Array, encoding?: string) {
    let doc: SubtitleDocument | undefined
    try { doc = parseSubtitles(bytes, encoding) }
    catch { /* The encoding selector remains available for a second attempt. */ }
    if (!doc?.cues.length) notifyError(label('empty'), { description: name })
    else {
      const details = []
      if (!name.toLowerCase().endsWith('.' + doc.format)) details.push(label('mismatch'))
      if (doc.issues.length) details.push(label('bad') + ' · ' + doc.issues.slice(0, 8).join(', '))
      if (details.length) notifyWarning(label('inspect'), { description: details.join(' · ') })
      if (!encoding && !details.length && doc.encoding === 'utf-8' && !doc.cues.some(row => row.protected)) {
        return acceptSubtitle(name, doc)
      }
    }
    setSubtitleImport({ name, bytes, doc })
  }
  async function acceptSubtitle(name: string, doc: SubtitleDocument) {
    if (active.current || dismissing.current || openingRef.current) return notifyError(label('wait'))
    setSubtitleImport(undefined)
    const { raw, encoding, cues } = doc
    const existing = latest.current
    if (existing.media && !existing.cues.length) {
      const choice = await confirm({ title: label('attach'), detail: name + '\n' + existing.media,
        action: label('attach'), alternative: label('newDraft') })
      if (!choice) return
      if (choice === true) {
        patch({ raw, encoding, cues })
        await flush()
        return
      }
    }
    await create({ name, raw, encoding, cues })
  }
  async function load(input: VideoDraftInput) {
    if (active.current || dismissing.current || openingRef.current) return notifyError(label('wait'))
    if (!(input instanceof File)) {
      if (!input.cues.length) return notifyError(label('empty'))
      await create({ ...input, source: input.source || 'auto', target: input.target || latest.current.target })
      return
    }
    const { name } = input
    if (/\.(mp4|m4v|mkv|mov|avi|webm|flv|mpeg|mpg|ts|wmv)$/i.test(name)) return create({ name }, input)
    if (input.size > 32 * 1024 * 1024) throw new Error('VIDEO_INPUT')
    return inspectSubtitle(name, new Uint8Array(await input.arrayBuffer()))
  }
  async function command(input: VideoCommand): Promise<VideoReply> {
    const { id } = latest.current
    if (openingRef.current || dismissing.current) return {}
    if (input.action === 'copy' || input.recognize) {
      let result: VideoReply = {}
      await switchDraft(async () => {
        result = await job({ id, ...input })
        return result
      })
      return result
    }
    const startsJob = input.action === 'run' || input.action === 'render' || input.action === 'export'
    if (startsJob && starting.current) throw new Error('VIDEO_BUSY')
    if (startsJob) starting.current = true
    try {
      await leaveDraft()
      if (openingRef.current || dismissing.current || latest.current.id !== id) return {}
      const seen = jobEvents.current
      const reply = await job({ id, ...input })
      if (reply.memory) setMemory(reply.memory)
      if (startsJob && reply.summary && latest.current.id === id && jobEvents.current === seen) {
        active.current = reply.summary.state === 'running'
        if (mounted.current) setSummary(reply.summary)
      }
      return reply
    } finally {
      if (startsJob) starting.current = false
    }
  }
  async function open(id: string) {
    if (latest.current.id === id) return
    await switchDraft(() => job({ action: 'open', id }))
  }
  useEffect(() => {
    mounted.current = true
    const bridge = getBridge()?.comic
    if (bridge?.onFlushRequested && !flushBridges.has(bridge)) {
      flushBridges.add(bridge)
      bridge.onFlushRequested(flushVideoEdits)
    }
    const live = { current: () => latest.current, accept: display, flush }
    liveProject = live
    const unsubscribe = api?.onJobs?.(({ summary: update, changes, language: lang, replace: full, previous }) => {
      const draft = latest.current
      if (draft.id !== update.id) return
      jobEvents.current++
      const finished = active.current && update.state !== 'running'
      active.current = update.state === 'running'
      setSummary(update)
      if (finished && !dismissing.current) reportFinished(update)
      if (changes && lang) {
        const incoming = new Map(changes.map(row => [row.id, row]))
        const track = switchTrack(draft, lang)
        const cues = full ? changes : track.cues.map(row => {
          const next = incoming.get(row.id)
          return next && next.source === row.source && (next.revision ?? 0) > (row.revision ?? 0) ? next : row
        })
        const history = previous?.length ? { ...draft.previous, [lang]: previous } : draft.previous
        display(lang === draft.target ? { ...draft, cues, previous: history }
          : { ...draft, tracks: { ...draft.tracks, [lang]: cues }, previous: history })
        setLast(changes.at(-1)?.id)
      }
    })
    let disposed = false
    const ready = flushVideoEdits().then(async () => {
      if (disposed || !api?.job) return
      const preferred = currentId
      let reply = await job(preferred === '' ? { action: 'list' } : { action: 'current', id: preferred })
      if (preferred && !reply.project && !disposed) {
        rememberProject(undefined)
        reply = await job({ action: 'current' })
      }
      if (disposed) return
      choose(reply)
      if (!reply.project) setMemory(reply.memory ?? [])
    }).catch(report).finally(() => {
      if (disposed) return
      openingRef.current = false
      setOpening(false)
    })
    const stop = receiveDrafts(input => { void ready.then(() => load(input)).catch(report) })
    return () => {
      disposed = true
      mounted.current = false
      if (liveProject === live) liveProject = undefined
      stop()
      unsubscribe?.()
      clearSaveNotice()
      if (dirty.current) autosave()
    }
  }, [])
  return { confirm, confirmation, current: () => latest.current, project, projects, open, opening, cancel, cancelling, subtitleImport, setSubtitleImport, inspectSubtitle, acceptSubtitle, memory, url, last, summary, running,
    report, patch, replace, edit, create, attach, load, command, deleteCue, forgetMemory }
}
export type ProjectControls = ReturnType<typeof useVideoProject>
