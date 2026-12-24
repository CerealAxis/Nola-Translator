import { useDeferredDelete } from '@/components/primitives/deferred-delete'
import { inferenceGateway } from '@/bridge/model-gateway'
import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { SearchX, ArrowRight, Captions, CircleHelp, Download, Ellipsis, FileUp, Languages, LockKeyhole, PanelBottomClose, PanelBottomOpen, PanelRightOpen, Play, Plus, Search, Square, Trash2, Volume2, X } from 'lucide-react'
import { getBridge, stores, useStore } from '@/store'
import { useI18n } from '@/i18n'
import { PageHeader } from '@/components/primitives'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { ShortcutKeys } from '@/components/primitives/ShortcutKeys'
import { notifyError, notifyGatewayStartIssue } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { TooltipHint } from '@/components/ui/tooltip'
import { Checkbox } from '@/components/ui/checkbox'
import { Menu } from '@base-ui/react/menu'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Pagination, PaginationContent, PaginationItem, PaginationLink } from '@/components/ui/pagination'
import { matchesShortcut } from '../../../shared/keyboard-shortcuts'
import { DEFAULT_SETTINGS, VIDEO_SHORTCUT_COMMANDS } from '../../../shared/settings'
import { followGatewayBinding } from '../../../shared/model-policy'
import { synthesisVoiceRef } from '../../../shared/tts/settings-migration'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { maskVideoCue, type VideoCue } from '../../../shared/video-translation'
import { missing, parseSubtitles } from '../../../shared/video-subtitles'
import { switchTrack } from '../../../shared/video-jobs'
import type { GlossaryDocument } from '../../../shared/glossary'
import { useWordRules } from '../settings/word-rules/useWordRules'
import { sceneWordRules } from '../../../shared/word-rules'
import { supportsTranslationOptimization } from '../../../shared/text-processing'
import { eligibleVideoRow } from '../../../shared/video-review'
import { pageNumbers } from '../records/recordLogic'
import { useActiveRules } from '../settings/text-processing/text-processing-preview'
import { VideoSettings } from './VideoSettings'
import { captionLookup, editCaption, parseTime, timestamp } from './subtitles'
import { videoText } from './video-text'
import { useVideoProject } from './useVideoProject'
import { VideoImports } from './VideoImports'
import { VideoExportDialog } from './VideoExportDialog'
import { VideoReview, type ReviewTool } from './VideoReview'
import { VideoWaveform } from './VideoWaveform'
import { VideoCaptionFrame } from './VideoCaptionFrame'
import { VideoCanvas } from './VideoCanvas'
import { checkRows } from './video-checks'
import './video.css'

const sources = ['auto', ...LANGUAGE_CODES]
const accept = 'video/*,.mkv,.mov,.srt,.vtt,.ass,.ssa,.lrc,.sbv'
const fields = ['source', 'target'] as const
const PAGE_SIZE = 80

function VideoMenu({ label, children, inline }: { label: string; children: ReactNode; inline?: boolean }) {
  return <Menu.Root>
    <Menu.Trigger render={<Button variant="bare" size={inline ? 'sm' : 'icon-sm'} aria-label={label} tooltip={inline ? undefined : label}>
      {inline && label}<Ellipsis />
    </Button>} />
    <Menu.Portal>
      <Menu.Positioner align="end" sideOffset={4} className="z-dropdown">
        <Menu.Popup data-slot="dropdown-menu-content" className="video-menu rounded-nola-ui-xl bg-overlay p-1 text-overlay-foreground shadow-overlay">
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
}

export default function VideoTranslationPage() {
  const { t, language } = useI18n()
  const l = videoText(language)
  const c = useVideoProject()
  const { project, running, command, patch, edit, replace, report } = c
  const { source, target, name, options, cues, media, raw } = project
  const { pendingIds, deferDelete } = useDeferredDelete('videoCues:' + project.id, t)
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const [output, setOutput] = useState<'export' | 'render'>()
  const [selection, setSelection] = useState<{ id: string; field: 'source' | 'target'; term: string }>()
  const [tool, setTool] = useState<ReviewTool>()
  const [selected, setSelected] = useState<string[]>([])
  const [filter, setFilter] = useState<'all' | 'edited' | 'failed' | 'review' | 'missing'>('all')
  const [search, setSearch] = useState('')
  const [find, setFind] = useState(false)
  const [follow, setFollow] = useState(true)
  const [editing, setEditing] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [subsCollapsed, setSubsCollapsed] = useState(false)
  const [settingsCollapsed, setSettingsCollapsed] = useState(false)
  const [time, setTime] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [focus, setFocus] = useState('')
  const [page, setPage] = useState(1)
  const [location, setLocation] = useState<{ id: string; caret?: number }>()
  const [levels, setLevels] = useState<number[]>()
  const [library, setLibrary] = useState<GlossaryDocument>()
  const [installedFonts, setInstalledFonts] = useState<Set<string>>()
  const [frame, setFrame] = useState({ width: 0, height: 0 })
  const player = useRef<HTMLVideoElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const attach = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const speech = useRef<HTMLAudioElement | null>(null)
  const lastMerge = useRef<{ cue: VideoCue; time: number } | null>(null)
  const shortcuts = settings.videoShortcuts ?? DEFAULT_SETTINGS.videoShortcuts
  const binding = (kind: 'asr' | 'mt' | 'tts') => options[kind] || followGatewayBinding(settings, kind)
  const voice = options.voice ?? synthesisVoiceRef(settings, binding('tts'))
  const { document: wordDocument } = useWordRules()
  const videoRules = useActiveRules('video')
  const optimize = supportsTranslationOptimization(binding('mt'))
  const words = useMemo(() => sceneWordRules(wordDocument, optimize ? videoRules : { ...videoRules, protect: [] }),
    [wordDocument, videoRules, optimize])
  const mask = words.maskEnabled
  const masked = (row: VideoCue) => mask ? maskVideoCue(row, words, source, target) : row
  const captionAt = useMemo(() => captionLookup(cues, pendingIds), [cues, pendingIds])
  const active = captionAt(time)
  const subtitleOnly = !!cues.length && !c.url
  const doc = useMemo(() => raw ? parseSubtitles(raw) : undefined, [raw])
  const speakers = useMemo(() => Array.from(new Set(cues.flatMap(cue => cue.speaker ? [cue.speaker] : []))), [cues])
  const issues = useMemo(() => checkRows(cues, source, target, words, optimize ? library : undefined, videoRules.glossary),
    [cues, source, target, words, library, optimize, videoRules])
  const gaps = useMemo(() => cues.filter(missing), [cues])
  const stats = useMemo(() => ({ all: cues.length, edited: cues.filter(cue => cue.locked).length,
    review: issues.filter(item => item.issues.length).length, failed: cues.filter(cue => cue.failed).length,
    missing: gaps.length }), [cues, issues, gaps])
  const visible = useMemo(() => cues.flatMap((cue, index) => {
    if (pendingIds.has(cue.id!)) return []
    const match = filter === 'all' || filter === 'edited' && cue.locked || filter === 'review' && issues[index].issues.length ||
      filter === 'failed' && cue.failed || filter === 'missing' && missing(cue)
    return match && (!search || [cue.source, cue.target].some(value => value.toLocaleLowerCase().includes(search.toLocaleLowerCase()))) ? [index] : []
  }), [cues, filter, search, issues, pendingIds])
  const pageByCue = useMemo(() => new Map(visible.map((index, i) => [cues[index].id!, Math.floor(i / PAGE_SIZE) + 1])),
    [cues, visible])
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const pageRows = useMemo(() => visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE), [visible, safePage])
  const focusedIndex = useMemo(() => pageRows.find(index => cues[index].id === focus), [pageRows, cues, focus])
  const activeOnPage = active?.id && pageByCue.get(active.id) === safePage ? active : undefined
  const row = (focusedIndex === undefined ? activeOnPage : cues[focusedIndex]) ?? cues[pageRows[0]]
  const current = c.url ? active : row
  const inspect = useMemo(() => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    const available = frame.height ? 540 * frame.width / frame.height : 960
    const overflow = new Set<string>()
    const fonts = new Set<string>()
    if (context) for (const cue of cues) for (const key of fields) {
      if (options.display !== 'both' && key !== options.display) continue
      const translated = key === 'target' && options.display === 'both'
      const size = translated && options.targetSize || options.size
      const font = translated && options.targetFont || options.font
      context.font = size + 'px "' + font + '"'
      if (installedFonts?.size && !installedFonts.has(font.toLocaleLowerCase()) || !document.fonts.check(context.font, cue[key])) fonts.add(font)
      if (cue[key].split('\n').some(line => context.measureText(line).width > available * .9)) overflow.add(cue.id!)
    }
    return { overflow, fonts: Array.from(fonts) }
  }, [cues, frame, installedFonts, options])

  useEffect(() => {
    void getBridge()?.settings.listInstalledFonts?.()
      .then(names => setInstalledFonts(new Set(names.map(name => name.toLocaleLowerCase())))).catch(() => {})
    const api = getBridge()?.glossary
    if (!api) return
    const update = () => void api.snapshot().then(setLibrary).catch(report)
    update()
    return api.onChanged(update)
  }, [])
  useEffect(() => {
    setSelected([])
    setSelection(undefined)
    setFilter('all')
    setSearch('')
    setPage(1)
    setLocation(undefined)
    setLastFocus()
    setSubsCollapsed(false)
    setFind(false)
    setLevels(undefined)
    setTime(0)
    setEditing(false)
    setPlaying(false)
    return () => { speech.current?.pause(); speech.current = null }
  }, [project.id])
  function setLastFocus() { setFocus(''); setFollow(true) }
  useEffect(() => {
    const video = player.current
    if (!video || !c.url) return
    const measure = () => {
      if (!video.videoWidth || !video.videoHeight) return
      const scale = Math.min(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight)
      setFrame({ width: video.videoWidth * scale, height: video.videoHeight * scale })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(video)
    video.addEventListener('loadedmetadata', measure)
    measure()
    return () => {
      observer.disconnect()
      video.removeEventListener('loadedmetadata', measure)
    }
  }, [c.url])
  function locate(id?: string, smooth = false) {
    const panel = list.current
    if (!panel || !id) return
    const item = panel.querySelector<HTMLElement>('[data-row="' + CSS.escape(id) + '"]')
    if (!item) return
    const view = panel.getBoundingClientRect()
    const bounds = item.getBoundingClientRect()
    if (bounds.top >= view.top && bounds.bottom <= view.bottom) return
    const top = panel.scrollTop + bounds.top - view.top - Math.max(0, (panel.clientHeight - bounds.height) / 2)
    const reduceMotion = document.documentElement.dataset.reduceMotion === 'true' || matchMedia('(prefers-reduced-motion: reduce)').matches
    panel.scrollTo({ top, behavior: smooth && !reduceMotion ? 'smooth' : 'instant' })
  }

  const followId = !playing && running && c.last ? c.last : active?.id
  useLayoutEffect(() => {
    if (subsCollapsed || !location && (!follow || editing)) return
    const id = location?.id ?? followId
    if (!id) return
    const nextPage = pageByCue.get(id)
    if (!nextPage) {
      if (location && (search || filter !== 'all')) {
        setSearch('')
        setFilter('all')
      } else if (location) setLocation(undefined)
      return
    }
    if (nextPage !== safePage) {
      setPage(nextPage)
      return
    }
    locate(id, !location && playing)
    if (location) {
      if (location.caret !== undefined) {
        const input = list.current?.querySelector<HTMLTextAreaElement>('[data-row="' + CSS.escape(id) + '"] textarea')
        input?.focus()
        input?.setSelectionRange(location.caret, location.caret)
      }
      setLocation(undefined)
    }
  }, [location, followId, pageByCue, safePage, playing, editing, subsCollapsed, follow, search, filter])

  useEffect(() => {
    const video = player.current
    if (!playing || !video?.requestVideoFrameCallback) return
    // Native timeupdate alone can skip short cues between two frames.
    let handle = 0
    const tick: VideoFrameRequestCallback = (_, { mediaTime }) => {
      if (captionAt(mediaTime) !== active) setTime(mediaTime)
      handle = video.requestVideoFrameCallback(tick)
    }
    handle = video.requestVideoFrameCallback(tick)
    return () => video.cancelVideoFrameCallback(handle)
  }, [playing, active, captionAt])

  const openTool = (name: ReviewTool) => {
    if (name !== 'lookup') setSelection(undefined)
    setTool(name)
  }
  const seek = (at: number) => {
    setLastFocus()
    setTime(at)
    if (player.current) player.current.currentTime = at
  }
  function revealRow(id: string, caret?: number) {
    setFocus(id)
    setFollow(false)
    setLocation({ id, caret })
  }
  function goToPage(next: number) {
    setFollow(false)
    setPage(next)
    list.current?.scrollTo({ top: 0 })
  }
  async function ask(rows: VideoCue[], action: string = l('apply'), danger = false) {
    if (!rows.length) return true
    return c.confirm({ title: l('impact') + ' (' + rows.length + ')', action, danger,
      detail: rows.slice(0, 8).map(cue => cue.source.slice(0, 60) + ' → ' + cue.target.slice(0, 60)).join('\n') })
  }
  async function translate(redo = false, only?: VideoCue) {
    const rows = only ? [only] : cues
    if (redo && !await ask(rows.filter(item => item.target || item.locked), l('retranslate'))) return
    if (c.summary?.pending && !await c.confirm({ title: l('unknown'), detail: name, action: l('resume') })) return
    await command({ action: 'run', selected: only ? [only.id!] : undefined, redo })
    setFollow(true)
  }
  async function listen(cue: VideoCue) {
    const api = inferenceGateway()
    if (!api?.infer) return notifyError(t('workbench.runtimeUnavailable'))
    const model = binding('tts')
    if (!model) return notifyGatewayStartIssue(t, 'tts')
    speech.current?.pause()
    const audio = new Audio()
    speech.current = audio
    const result = await api.infer({ id: crypto.randomUUID(), kind: 'tts', model, source, target, text: masked(cue).target,
      scenario: 'video', voiceRef: cue.speaker && options.speakerVoices?.[cue.speaker] || voice })
    if (speech.current !== audio) return
    if (!result.audio) return notifyError(t('workbench.noAudioResult'))
    player.current?.pause()
    audio.src = result.audio
    audio.playbackRate = options.rate
    try { await audio.play() }
    catch (error) { if (speech.current === audio) throw error }
  }
  async function onSourceKey(event: KeyboardEvent<HTMLTextAreaElement>, index: number) {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
    const previous = lastMerge.current
    lastMerge.current = null
    const key = VIDEO_SHORTCUT_COMMANDS.find(item => matchesShortcut(shortcuts[item], event.nativeEvent))
    if (!key) return
    const { selectionStart, selectionEnd } = event.currentTarget
    if (cues[index].protected || key === 'mergeCue' && (selectionStart || selectionEnd || !index || cues[index - 1].protected)) return
    event.preventDefault()
    if (event.repeat) return
    if (key === 'mergeCue' && (previous?.cue !== cues[index] || event.timeStamp - previous.time > 500)) {
      lastMerge.current = { cue: cues[index], time: event.timeStamp }
      return
    }
    const change = editCaption(cues, index, key, selectionStart, selectionEnd)
    if (!change) return
    const count = key === 'mergeCue' ? 2 : 1
    const affected = cues.slice(change.index, change.index + count)
    const ids = new Set(affected.map(item => item.id))
    if (!await ask([cues, ...Object.values(project.tracks)].flatMap(track => track.filter(item => ids.has(item.id) && item.locked)), t('videoTranslation.' + key as 'videoTranslation.lineBreak'))) return
    const next = [...c.current().cues]
    if (affected.some((row, i) => next[change.index + i]?.id !== row.id || next[change.index + i]?.revision !== row.revision)) return notifyError(l('conflict'))
    const rows = change.rows.map((item, i) => ({ ...item, id: i ? crypto.randomUUID() : item.id,
      revision: (item.revision ?? 0) + 2, locked: false, keepEmpty: false, cacheKey: undefined, failed: false }))
    next.splice(change.index, count, ...rows)
    replace(next)
    const id = rows.at(-1)?.id
    if (id) revealRow(id, change.caret)
  }
  function add() {
    const start = player.current?.currentTime ?? cues.at(-1)?.end ?? 0
    const rows = [...cues]
    const id = crypto.randomUUID()
    rows.splice(cues.filter(item => item.start <= start).length, 0, { id, start, end: start + 2, source: '', target: '' })
    replace(rows)
    revealRow(id)
  }
  // Playback only changes the row highlight. Reuse the inputs and their event handlers.
  const editors = useMemo(() => pageRows.map(index => {
    const cue = cues[index]
    const id = cue.id!
    const changeTarget = (value: string) => edit(cue, { target: value, old: cue.old ?? cue.target, locked: !!value,
      cacheKey: undefined, keepEmpty: false, review: false, failed: false, ignored: false })
    return <>
      <div className="video-row-header">
        <Checkbox aria-label={l('selected') + ' ' + (index + 1)} checked={selected.includes(id)}
          onCheckedChange={checked => setSelected(checked ? [...selected, id] : selected.filter(item => item !== id))} />
        <span className="video-row-number">#{cue.line ?? index + 1}</span>
        {c.url && <Button size="icon-xs" variant="bare" aria-label={l('playCue') + ' · ' + timestamp(cue.start)} tooltip={l('playCue')} onClick={() => {
          seek(cue.start)
          void player.current?.play().catch(error => {
            if (error.name !== 'AbortError' && !player.current?.error) report(error)
          })
        }}><Play /></Button>}
        <div className="video-row-times">
          {(['start', 'end'] as const).map(key => <Input key={key + cue[key]} disabled={cue.protected}
            aria-label={t('videoTranslation.' + key as 'videoTranslation.start')} defaultValue={timestamp(cue[key])}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
            onBlur={event => {
              const next = parseTime(event.currentTarget.value)
              if (next === cue[key]) return
              if (key === 'start' ? next >= 0 && next < cue.end : next > cue.start) edit(cue, { [key]: next })
              else { event.currentTarget.value = timestamp(cue[key]); notifyError(t('videoTranslation.timing')) }
            }} />)}
          <ArrowRight aria-hidden="true" className="size-3.5 text-muted" />
        </div>
        {cue.speaker && <span className="type-muted">{t('meeting.speaker', { number: cue.speaker })}</span>}
        {cue.locked && <TooltipHint content={l('locked')}><span tabIndex={0}><LockKeyhole aria-label={l('locked')} /></span></TooltipHint>}
        {cue.protected && <span className="type-muted">{l('protect')}</span>}
        {cue.keepEmpty && <span className="type-muted">{l('keep')}</span>}
        {issues[index].issues.length > 0 && <TooltipHint content={issues[index].terms.join('\n') || issues[index].issues.map(key => l(key)).join(' · ')}>
          <span tabIndex={0} className="text-muted"><CircleHelp className="size-3.5" aria-label={l('review')} /></span>
        </TooltipHint>}
        <div className="video-row-actions">
          <Button variant="bare" size="icon-sm" tooltip={running ? l('wait') : cue.protected ? l('protect') : cue.keepEmpty ? l('keep') : !eligibleVideoRow(cue, true) ? l('sourceEmpty') : t('suite.translate')} aria-label={t('suite.translate')}
            disabled={running || !eligibleVideoRow(cue, true)} onClick={() => void translate(true, cue).catch(report)}><Languages /></Button>
          <Button variant="bare" size="icon-sm" tooltip={cue.target.trim() ? t('tts.preview') : l('noTarget')} aria-label={t('tts.preview')}
            disabled={!cue.target.trim()} onClick={() => void listen(cue).catch(report)}><Volume2 /></Button>
          <Button variant="bare" size="icon-sm" aria-label={t('videoTranslation.delete')} tooltip={cue.protected ? l('protect') : t('videoTranslation.delete')}
            disabled={cue.protected} onClick={() => {
              setSelected(items => items.filter(item => item !== id))
              setSelection(value => value?.id === id ? undefined : value)
              void deferDelete([id], () => c.deleteCue(project.id, target, id), cue.source.slice(0, 160))
            }}><Trash2 /></Button>
        </div>
      </div>
      {fields.map(key => <Textarea key={key} rows={1} value={cue[key]} readOnly={cue.protected}
        aria-label={t('videoTranslation.' + key as 'videoTranslation.source')}
        onSelect={event => {
          const field = event.currentTarget
          const term = field.value.slice(field.selectionStart, field.selectionEnd).trim()
          if (term) setSelection({ id, field: key, term })
        }}
        onKeyDown={key === 'source' ? event => onSourceKey(event, index) : undefined}
        onBlur={() => { lastMerge.current = null }}
        placeholder={t('videoTranslation.' + key as 'videoTranslation.source')}
        onChange={async event => {
          const value = event.target.value
          if (key === 'target') return changeTarget(value)
          const locked = [cue, ...Object.values(project.tracks).flatMap(track => track.filter(item => item.id === id))].filter(item => item.locked)
          if (!cue.review && locked.length && !await ask(locked, l('edit'))) return
          edit(cue, { source: value, review: !!cue.target || !!locked.length, ignored: false })
        }} />)}
    </>
  }), [pageRows, project, issues, c.url, c.summary, selected, settings, language, mask, words])

  const tools: ReviewTool[] = []
  if (cues.length) tools.push('pair', 'extract', 'terms', 'memory')
  if (project.previous[target]?.length) tools.push('revision')
  if (c.url && options.embed === 'hard' && cues.length) tools.push('preview')
  const missingCount = gaps.length
  function chooseTarget(code: string) { patch(switchTrack(project, code)) }
  const progress = c.summary?.progress
  const stage = !progress ? t('gateway.starting') : progress.stage === 'punct' ? t('common.loading')
    : t(`videoTranslation.${progress.stage === 'speaker' ? 'speakerStage' : progress.stage}`)
  const disabled = !!running && !cues.length
  function importFile(files: FileList | null) {
    if (!files?.length) return
    if (files.length !== 1) return notifyError(l('oneFile'))
    void c.load(files[0]).catch(report)
  }
  return <div className="video-page" onDragOver={event => { event.preventDefault(); setDragging(true) }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }}
    onDrop={event => { event.preventDefault(); setDragging(false); importFile(event.dataTransfer.files) }}
    onPaste={event => {
      if ((event.target as Element).closest('textarea,input')) return
      if (event.clipboardData.files.length) {
        event.preventDefault()
        importFile(event.clipboardData.files)
      }
    }}>
    <PageHeader title={t('suite.videoTitle')} subtitle={t('videoTranslation.pageDescription')} actions={<>
      {subsCollapsed && <Button variant="secondary" onClick={() => setSubsCollapsed(false)}><PanelBottomOpen />{t('videoTranslation.subs')}</Button>}
      {settingsCollapsed && <Button variant="secondary" onClick={() => setSettingsCollapsed(false)}><PanelRightOpen />{t('videoTranslation.settings')}</Button>}
      {!!c.projects.length && <Select value={project.version ? project.id : null}
        disabled={running || c.cancelling || c.opening}
        onValueChange={id => { if (id) void c.open(id).catch(report) }}>
        <SelectTrigger className="max-w-48" aria-label={l('open')}><SelectValue>{project.version ? name : l('open')}</SelectValue></SelectTrigger>
        <SelectContent><SelectGroup>{c.projects.map(item =>
          <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectGroup></SelectContent>
      </Select>}
      {running && <Button variant="secondary" disabled={c.cancelling} onClick={() => void command({ action: 'pause' }).catch(report)}>{l('stop')}</Button>}
      {(project.version > 0 || !!media || !!cues.length || running) &&
        <Button variant={running ? 'default' : 'secondary'} disabled={c.cancelling || c.opening} onClick={() => {
          player.current?.pause()
          speech.current?.pause()
          speech.current = null
          void c.cancel().catch(report)
        }}>{running ? <Square /> : <X />}{t('common.cancel')}</Button>}
      {!running && !c.cancelling && !c.opening && <>
        {!c.url && !cues.length && <Button tooltip="MP4 · MKV · MOV · WebM · SRT · VTT · ASS · SSA · SBV · LRC"
          onClick={() => (media ? attach : files).current?.click()}><FileUp />{media ? l('attach') : l('load')}</Button>}
        {c.url && (cues.length > 0 || options.embed === 'none' && !options.dub) && <Button variant="secondary" onClick={() => setOutput('render')}><Download />{l('video')}</Button>}
        {cues.length && !missingCount ? <Button onClick={() => setOutput('export')}><Download />{t('videoTranslation.save')}</Button>
          : (c.url || cues.length > 0) && <Button onClick={() => void translate().catch(report)}><Play />
            {c.summary?.state === 'paused' ? l('resume') : cues.length && gaps.length < cues.length ? l('fill') + ' ' + gaps.length : t('videoTranslation.mt')}
          </Button>}
      </>}
    </>} />
    <input ref={files} hidden type="file" accept={accept} onChange={event => {
      importFile(event.target.files)
      event.target.value = ''
    }} />
    <input ref={attach} hidden type="file" accept="video/*,.mkv,.mov" onChange={event => {
      const file = event.target.files?.[0]
      if (file) void c.attach(file).catch(report)
      event.target.value = ''
    }} />
    <div className="video-layout">
      <div className="video-workspace" data-text-only={subtitleOnly}>
        {!subtitleOnly && <Card className="video-preview">
          <CardContent>
            <VideoCanvas dragging={dragging} loaded={!!c.url}>
              {c.url && <>
                <video controls ref={player} src={c.url} aria-label={name}
                  onTimeUpdate={event => {
                    const at = event.currentTarget.currentTime
                    if (captionAt(at) !== active) setTime(at)
                  }}
                  onPlay={event => {
                    speech.current?.pause()
                    speech.current = null
                    setLastFocus()
                    setTime(event.currentTarget.currentTime)
                    setPlaying(true)
                  }}
                  onPause={event => { setPlaying(false); setTime(event.currentTarget.currentTime) }}
                  onSeeking={event => { setLastFocus(); setTime(event.currentTarget.currentTime) }}
                  onSeeked={event => setTime(event.currentTarget.currentTime)}
                  onVolumeChange={event => {
                    const volume = Math.round(event.currentTarget.volume * 100)
                    if (volume !== options.volume) patch({ options: { ...options, volume } })
                  }}
                  onLoadedMetadata={event => { event.currentTarget.volume = options.volume / 100 }}
                  onError={() => notifyError(t('videoTranslation.error'))} />
                {current && frame.width > 0 && <VideoCaptionFrame cue={masked(current)} options={options} frame={frame} />}
              </>}
            </VideoCanvas>
            {levels && row && !row.protected && <VideoWaveform key={row.id} levels={levels} row={row} seek={seek} commit={change => replace(cues.map(item =>
              item.id === row.id ? { ...item, ...change, revision: (item.revision ?? 0) + 2 } : item))} />}
          </CardContent>
        </Card>}
        <Card className="video-editor" id="video-editor" inert={subsCollapsed && !subtitleOnly}>
          <CardHeader>
            <CardTitle compact className="flex min-w-0 items-center gap-1">
              <span className="truncate" title={name}>{cues.length ? name : t('videoTranslation.subs')}</span>
              <TooltipHint content={<div className="grid gap-1">
                {VIDEO_SHORTCUT_COMMANDS.map(id => <div key={id} className="flex items-center justify-between gap-3">
                  {t('videoTranslation.' + id as 'videoTranslation.lineBreak')}
                  {shortcuts[id] ? <ShortcutKeys value={shortcuts[id]} /> : t('shortcuts.unassigned')}
                </div>)}
              </div>}>
                <Button variant="bare" size="icon-xs" aria-label={t('shortcuts.title')}><CircleHelp /></Button>
              </TooltipHint>
              {!!cues.length && <span className="type-muted whitespace-nowrap">{doc?.format.toUpperCase()} {cues.length} · {timestamp(cues.at(-1)!.end)}</span>}
            </CardTitle>
            <CardAction className="flex flex-wrap items-center gap-1">
              {!!cues.length && <Button size="sm" variant="bare" onClick={() => { setFind(!find); setSearch(''); setFilter('all') }}>
                <Search />{l('review')} {stats.review}
              </Button>}
              {subtitleOnly && <Button variant="bare" size="sm" onClick={() => attach.current?.click()}>{l('attach')}</Button>}
              <Button size="icon-sm" variant="bare" aria-label={l('load')} tooltip={l('load')} onClick={() => files.current?.click()}><FileUp /></Button>
              <Button size="icon-sm" variant="bare" disabled={disabled} tooltip={disabled ? l('wait') : t('videoTranslation.new')} aria-label={t('videoTranslation.new')} onClick={add}><Plus /></Button>
              {missingCount > 0 && <Button size="icon-sm" variant="bare" tooltip={running ? l('wait') : t('videoTranslation.save')} aria-label={t('videoTranslation.save')}
                disabled={running} onClick={() => setOutput('export')}><Download /></Button>}
              {tools.length > 0 && <VideoMenu label={l('tools')}>
                  {selection && cues.some(cue => cue.id === selection.id && cue[selection.field].includes(selection.term)) &&
                    <Menu.Item className="nola-menu-item" onClick={() => { setSelected([selection.id]); openTool('lookup') }}>{l('lookup')}</Menu.Item>}
                  {!!cues.length && <>
                    <Menu.Item className="nola-menu-item" disabled={running} onClick={() => setOutput('export')}>{l('convert')}</Menu.Item>
                    <Menu.Item className="nola-menu-item" onClick={() => { setFilter('review'); setFind(true); setSearch('') }}>{l('inspectRows')}</Menu.Item>
                  </>}
                  {tools.map(key => <Menu.Item className="nola-menu-item" key={key} onClick={() => openTool(key)}>{l(key)}</Menu.Item>)}
                  {c.url && !!cues.length && <Menu.Item className="nola-menu-item" onClick={() => {
                    if (levels) setLevels(undefined)
                    else void command({ action: 'wave' }).then(reply => setLevels(reply.levels)).catch(report)
                  }}>{l('wave')}</Menu.Item>}
                  {!!cues.length && <Menu.Separator className="my-1 h-px bg-border" />}
                  {c.url && !!cues.length && <Menu.Item className="nola-menu-item" disabled={running} onClick={() => {
                    void command({ action: 'run', recognize: true }).catch(report)
                  }}>{l('recognize')}</Menu.Item>}
                  {!!cues.length && <>
                    <Menu.Item className="nola-menu-item" disabled={running} onClick={() => void translate(true).catch(report)}>{l('retranslate')}</Menu.Item>
                    <Menu.Item className="nola-menu-item" disabled={running} onClick={() => void command({ action: 'copy' }).catch(report)}>{l('duplicateDraft')}</Menu.Item>
                  </>}
                </VideoMenu>}
              {!subtitleOnly && <Button size="icon-sm" variant="bare" tooltip={t('videoTranslation.collapseSubs')}
                aria-label={t('videoTranslation.collapseSubs')} onClick={() => setSubsCollapsed(true)}><PanelBottomClose /></Button>}
            </CardAction>
          </CardHeader>
          {find && <div className="video-find">
            <Input autoFocus value={search} placeholder={l('find')} aria-label={l('find')} onChange={event => {
              setFollow(false)
              setPage(1)
              setSearch(event.target.value)
            }} />
            <Select value={filter} onValueChange={key => {
              if (!key) return
              setFollow(false)
              setPage(1)
              setFilter(key as typeof filter)
            }}>
              <SelectTrigger aria-label={l('inspectRows')}><SelectValue>{l(filter)} · {stats[filter]}</SelectValue></SelectTrigger>
              <SelectContent><SelectGroup>
                {(['all', 'edited', 'failed', 'review', 'missing'] as const).map(key =>
                  <SelectItem key={key} value={key}>{l(key)} · {stats[key]}</SelectItem>)}
              </SelectGroup></SelectContent>
            </Select>
          </div>}
          {(selected.length > 0 || (running || playing) && !follow) && <div className="video-find type-muted">
            {!!selected.length && <>
              <VideoMenu label={l('selected') + ' ' + selected.length} inline>
                {(['trial', 'replace', 'clean', 'shift'] as const).map(key =>
                  <Menu.Item className="nola-menu-item" key={key} onClick={() => openTool(key)}>{l(key)}</Menu.Item>)}
              </VideoMenu>
              <Button size="icon-xs" variant="bare" aria-label={t('common.cancel')} tooltip={t('common.cancel')} onClick={() => setSelected([])}><X /></Button>
            </>}
            {(running || playing) && !follow && <Button size="sm" variant="bare" onClick={() => {
              setLastFocus()
              setFilter('all')
              setSearch('')
            }}>{l('follow')}</Button>}
          </div>}
          <CardContent ref={list}
            onWheel={event => { if (running && !playing && event.deltaY < 0) setFollow(false) }}
            onFocus={event => setEditing(event.target.matches('input, textarea, :focus-visible'))}
            onBlur={() => setEditing(false)}>
            {!cues.length && (running
              ? <ContentProgress className="h-full" label={progress && progress.total > 0 ? stage + ' ' + progress.done + ' / ' + progress.total : stage} />
              : <EmptyState className="h-full" icon={Captions} label={t('workspace.nothingYet')} />)}
            {!!cues.length && !visible.length && <EmptyState className="h-full" icon={SearchX} label={l('noResults')} />}
            {pageRows.map((index, i) => {
              const id = cues[index].id!
              const highlighted = id === current?.id
              return <div className="video-row" key={id} data-row={id} data-active={highlighted}
                aria-current={highlighted ? 'true' : undefined} onFocus={() => setFocus(id)}>
                {editors[i]}
              </div>
            })}
          </CardContent>
          {pageCount > 1 && <CardFooter>
            <Pagination aria-label={t('videoTranslation.subs')}><PaginationContent>
              <PaginationItem><PaginationLink disabled={safePage === 1}
                aria-label={t('records.goToPage', { page: Math.max(1, safePage - 1) })}
                onClick={() => goToPage(Math.max(1, safePage - 1))}>‹</PaginationLink></PaginationItem>
              {pageNumbers(safePage, pageCount).map(value => <PaginationItem key={value}>
                <PaginationLink isActive={value === safePage} aria-label={t('records.goToPage', { page: value })}
                  onClick={() => goToPage(value)}>{value}</PaginationLink>
              </PaginationItem>)}
              <PaginationItem><PaginationLink disabled={safePage === pageCount}
                aria-label={t('records.goToPage', { page: Math.min(pageCount, safePage + 1) })}
                onClick={() => goToPage(Math.min(pageCount, safePage + 1))}>›</PaginationLink></PaginationItem>
            </PaginationContent></Pagination>
          </CardFooter>}
        </Card>
      </div>
      <VideoSettings speakers={speakers} collapsed={settingsCollapsed} onCollapse={() => setSettingsCollapsed(true)}
        value={options} busy={!!running} asrBinding={binding('asr')} mtBinding={binding('mt')} voice={voice} binding={binding('tts')}
        target={target} onChange={value => {
          patch({ options: value })
          if (player.current) player.current.volume = value.volume / 100
        }}>
        <LanguageDirectionSelect source={source} target={target} sourceCodes={sources} targetCodes={LANGUAGE_CODES}
          onSourceChange={source => patch({ source })} onTargetChange={chooseTarget}
          onSwap={source === 'auto' ? undefined : () => patch({ ...switchTrack(project, source), source: target })} />
      </VideoSettings>
    </div>
    <VideoImports controls={c} />
    {output && <VideoExportDialog mode={output} controls={c} inspect={inspect} masked={masked} close={() => setOutput(undefined)} />}
    {tool && <VideoReview controls={c} tool={tool} selected={selected} time={row ? (row.start + row.end) / 2 : time}
      masked={masked} selection={selection}
      check={rows => checkRows(rows, source, target, words, optimize ? library : undefined, videoRules.glossary)}
      close={() => setTool(undefined)} />}
    {c.confirmation}
  </div>
}
