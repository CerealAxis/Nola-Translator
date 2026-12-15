import { useWordRules } from '../settings/word-rules/useWordRules'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Captions, CircleHelp, Download, FileVideo, FileUp, Languages, ListVideo, PanelBottomClose, PanelBottomOpen, PanelRightOpen, Play, Plus, Trash2, Volume2, X } from 'lucide-react'
import { getBridge, stores, useStore } from '@/store'
import { matchesShortcut } from '../../../shared/keyboard-shortcuts'
import { ShortcutKeys } from '@/components/primitives/ShortcutKeys'
import { TooltipHint } from '@/components/ui/tooltip'
import { DEFAULT_SETTINGS, VIDEO_SHORTCUT_COMMANDS } from '../../../shared/settings'
import { followGatewayBinding } from '../../../shared/model-policy'
import { synthesisVoiceRef } from '../../../shared/tts/settings-migration'
import { fontFamilyCss } from '../../../shared/desktop-appearance'
import { useTextProcessingEnabled } from '../settings/text-processing/text-processing-preview'
import { captionPlacement, maskVideoCue, type VideoRequest } from '../../../shared/video-translation'
import { Spinner } from '@/components/ui/spinner'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { useI18n } from '@/i18n'
import { PageHeader } from '@/components/primitives'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { dismissNotice, notifyError, notifyLoading, notifySuccess, notifyUpdate } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { defaults, VideoSettings } from './VideoSettings'
import { captionText, editCaption, parseTime, readCaptions, saveCaptions, timestamp, type Cue } from './subtitles'
import './video.css'

const sources = ['auto', ...LANGUAGE_CODES]
const initial = { source: 'auto', target: 'zh', options: defaults, completed: false, cues: [] as Cue[], file: null as File | null, name: '' }
type Task = typeof initial
let session: { draft: Task; queue: Task[] } | undefined

export default function VideoTranslationPage() {
  const { t } = useI18n()
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const [draft, setDraft] = useState(() => session?.draft ?? {
    ...initial,
    source: sources.includes(settings.recognition.sourceLanguage) ? settings.recognition.sourceLanguage : 'auto',
    target: LANGUAGE_CODES.includes(settings.translation.targetLanguage) ? settings.translation.targetLanguage : 'zh',
  })
  const [queue, setQueue] = useState<Task[]>(() => session?.queue ?? [])
  useEffect(() => { session = { draft, queue } }, [draft, queue])
  const [showQueue, setShowQueue] = useState(false)
  const [subsCollapsed, setSubsCollapsed] = useState(false)
  const [settingsCollapsed, setSettingsCollapsed] = useState(false)
  const [time, setTime] = useState(0)
  const [dragging, setDragging] = useState(false)
  const player = useRef<HTMLVideoElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const subs = useRef<HTMLInputElement>(null)
  const { file, name, options, cues, source, target } = draft
  const { document: words } = useWordRules()
  const placement = captionPlacement(options)
  const [frame, setFrame] = useState({ width: 0, height: 0 })
  const active = cues.findIndex(cue => time >= cue.start && time < cue.end)
  const list = useRef<HTMLDivElement>(null)
  const shortcuts = settings.videoShortcuts ?? DEFAULT_SETTINGS.videoShortcuts
  const pendingEdits = useRef(new Set<Cue>())
  const lastMerge = useRef<{ cue: Cue; time: number } | null>(null)
  const [busy, setBusy] = useState('')
  const request = useRef<AbortController | null>(null)
  const speech = useRef<HTMLAudioElement | null>(null)
  const voice = options.voice ?? synthesisVoiceRef(settings)
  const binding = (kind: 'asr' | 'mt' | 'tts') => options[kind] || followGatewayBinding(settings, kind)
  const optimize = useTextProcessingEnabled('video', binding('mt'))
  const masked = (cue: Cue) => optimize ? maskVideoCue(cue, words, source, target) : cue

  useEffect(() => () => {
    request.current?.abort()
    speech.current?.pause()
  }, [file])

  const [closing, setClosing] = useState(false)

  function closeTask() {
    player.current?.pause()
    speech.current?.pause()
    patch({ file: null, name: '', cues: [], completed: false })
    setClosing(false)
  }

  async function processTasks(action: VideoRequest['action'], batch = false) {
    const api = getBridge()
    const video = api?.video
    if (!video) return notifyError(t('workbench.runtimeUnavailable'))
    const controller = new AbortController()
    request.current = controller
    const tasks = batch ? queue : [draft]
    let id = ''
    let position = ''
    const notice = notifyLoading(t('suite.videoTitle'))
    const unsubscribe = video.onVideoProgress(event => {
      if (event.id !== id) return
      const stage = event.stage === 'speaker' ? t('videoTranslation.speakerStage')
        : event.stage === 'punct' ? t('videoTranslation.llm') : t(`videoTranslation.${event.stage}`)
      const count = event.total ? `${event.done + 1}/${event.total}` : ''
      notifyUpdate(notice, [position, stage, count].filter(Boolean).join(' · '), { variant: 'loading' })
    })
    controller.signal.addEventListener('abort', () => void api.app.cancelLanguageModel?.(id), { once: true })
    setBusy(action)
    setShowQueue(false)
    speech.current?.pause()
    try {
      for (const [index, task] of tasks.entries()) {
        id = crypto.randomUUID()
        if (batch) position = (index + 1) + '/' + tasks.length
        const opts = task.options
        let inputCues = task.cues
        if (action === 'translate' && task.completed) {
          inputCues = task.file ? [] : task.cues.map(row => ({ ...row, target: '' }))
        }
        const result = await video.processVideo({
          id, action, cues: inputCues, source: task.source, target: task.target,
          options: { ...opts, splitModel: opts.splitModel || followGatewayBinding(settings, 'llm'), asr: opts.asr || followGatewayBinding(settings, 'asr'),
            mt: opts.mt || followGatewayBinding(settings, 'mt'), tts: opts.tts || followGatewayBinding(settings, 'tts'),
            voice: opts.voice ?? synthesisVoiceRef(settings) },
        }, task.file)
        if (result.cancelled || controller.signal.aborted) break
        if (batch) setQueue(current => current.filter(item => item !== task))
        else {
          patch({ cues: result.cues, completed: action === 'translate' || task.completed || (!task.cues.length && result.cues.length > 0) })
          setSubsCollapsed(false)
        }
        if (!result.path) notifySuccess(t('videoTranslation.done'))
        if (result.path) notifySuccess(t('videoTranslation.saved'), { description: result.path })
      }
    } catch (cause) {
      if (controller.signal.aborted) return
      const reason = String(cause)
      const message = reason.includes('VIDEO_MODEL_') ? t('gateway.modelNoneHint')
        : reason.includes('VIDEO_NO_SPEECH') ? t('workbench.noSpeechDetected')
          : reason.includes('VIDEO_SAME_PATH') ? t('videoTranslation.samePath')
            : reason.includes('VIDEO_NO_AUDIO') ? t('workbench.noAudioResult')
              : reason.includes('VIDEO_INPUT') ? t('videoTranslation.error') : t('workbench.taskFailed')
      notifyError(message, { cause })
    } finally {
      unsubscribe()
      request.current = null
      dismissNotice(notice)
      setBusy('')
    }
  }

  async function run(kind: 'mt' | 'tts', index: number) {
    const api = getBridge()
    const model = binding(kind)
    if (!model) return notifyError(t('gateway.modelNoneHint'))
    if (!api?.app.directModel) return notifyError(t('workbench.runtimeUnavailable'))
    const id = crypto.randomUUID()
    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    signal.addEventListener('abort', () => void api.app.cancelLanguageModel?.(id).catch(cause => notifyError(t('workbench.taskFailed'), { cause })), { once: true })
    setBusy(kind + index)
    speech.current?.pause()
    try {
      const cue = cues[index]
      const text = kind === 'mt' ? cue.source : cue.target
      const result = await api.app.directModel({ id, kind, scenario: 'video', model, source, target, text,
        ...(kind === 'tts' ? { voiceRef: voice }
          : { glossary: options.glossary ? undefined : [], skipUnsupportedGlossary: true }),
      })
      signal.throwIfAborted()
      if (kind === 'tts') {
        if (!result.audio) return notifyError(t('workbench.noAudioResult'))
        player.current?.pause()
        speech.current = new Audio(result.audio)
        speech.current.playbackRate = options.rate
        await speech.current.play()
      } else {
        if (!result.text.trim()) return notifyError(t('workbench.emptyResult'))
        setDraft(current => ({ ...current, cues: current.cues.map(row => row === cue ? { ...row, target: result.text } : row) }))
      }
    } catch (cause) {
      if (!signal.aborted) notifyError(t('workbench.taskFailed'), { cause })
    } finally {
      request.current = null
      setBusy('')
    }
  }

  useEffect(() => {
    const video = player.current
    setTime(0)
    if (!video || !file) return
    const url = URL.createObjectURL(file)
    const measure = () => {
      if (!video.videoWidth || !video.videoHeight) return
      const scale = Math.min(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight)
      setFrame({ width: video.videoWidth * scale, height: video.videoHeight * scale })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(video)
    video.addEventListener('loadedmetadata', measure)
    video.src = url
    return () => {
      observer.disconnect()
      video.removeEventListener('loadedmetadata', measure)
      URL.revokeObjectURL(url)
    }
  }, [file])

  useEffect(() => {
    if (player.current?.paused === false && active >= 0) {
      list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
    }
  }, [active])

  function patch(changes: Partial<Task>) {
    setDraft(current => ({ ...current, ...changes }))
  }

  async function loadSubs(input: File) {
    request.current?.abort()
    try {
      const rows = readCaptions(await input.text())
      if (!rows.length) return notifyError(t('videoTranslation.invalid'))
      patch({ cues: rows, name: file?.name ?? input.name, completed: false })
      setSubsCollapsed(false)
    } catch {
      notifyError(t('videoTranslation.invalid'))
    }
  }

  function loadVideo(input: File) {
    if (/\.(vtt|srt)$/i.test(input.name)) return void loadSubs(input)
    patch({ file: input, name: input.name, cues: file ? [] : cues, completed: false })
  }

  function edit(index: number, change: Partial<Cue>) {
    patch({ cues: cues.map((cue, i) => i === index ? { ...cue, ...change } : cue) })
  }

  useEffect(() => {
    const pending = pendingEdits.current
    for (const row of pending) {
      const index = cues.indexOf(row)
      if (index < 0 || !row.source.trim()) { pending.delete(row); continue }
      if (busy || request.current) break
      pending.delete(row)
      void run('mt', index)
      break
    }
  }, [cues, busy])

  function onSourceKey(event: KeyboardEvent<HTMLTextAreaElement>, index: number) {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
    const previous = lastMerge.current
    lastMerge.current = null
    const command = VIDEO_SHORTCUT_COMMANDS.find(key => matchesShortcut(shortcuts[key], event.nativeEvent))
    if (!command) return
    const { selectionStart, selectionEnd } = event.currentTarget
    if (command === 'mergeCue' && (selectionStart || selectionEnd || !index)) return
    event.preventDefault()
    if (event.repeat) return
    if (command === 'mergeCue' && (previous?.cue !== cues[index] || event.timeStamp - previous.time > 500)) {
      lastMerge.current = { cue: cues[index], time: event.timeStamp }
      return
    }
    const change = editCaption(cues, index, command, selectionStart, selectionEnd)
    if (!change) return
    const next = [...cues]
    next.splice(change.index, command === 'mergeCue' ? 2 : 1, ...change.rows)
    for (const row of change.rows) pendingEdits.current.add(row)
    patch({ cues: next })
    requestAnimationFrame(() => {
      const input = list.current?.children[change.index + change.rows.length - 1]?.querySelector('textarea')
      input?.focus()
      input?.setSelectionRange(change.caret, change.caret)
    })
  }

  function addCue() {
    const start = player.current?.currentTime ?? cues.at(-1)?.end ?? 0
    const index = cues.filter(cue => cue.start <= start).length
    const rows = [...cues]
    rows.splice(index, 0, { start, end: start + 2, source: '', target: '' })
    patch({ cues: rows })
    requestAnimationFrame(() => list.current?.children[index]?.querySelector('textarea')?.focus())
  }

  function enqueue() {
    setQueue([...queue, draft])
    patch({ file: null, name: '', cues: [], completed: false })
    notifySuccess(t('videoTranslation.added'))
  }

  function openTask(task: Task) {
    const remaining = queue.filter(item => item !== task)
    if (file || cues.length) remaining.push(draft)
    setQueue(remaining)
    setDraft(task)
    setShowQueue(false)
  }

  return <div className="video-page">
    <PageHeader title={t('suite.videoTitle')} actions={<>
      {subsCollapsed && <Button variant="secondary" aria-controls="video-editor" onClick={() => setSubsCollapsed(false)}>
        <PanelBottomOpen />{t('videoTranslation.subs')}
      </Button>}
      {settingsCollapsed && <Button variant="secondary" aria-controls="video-settings" onClick={() => setSettingsCollapsed(false)}>
        <PanelRightOpen />{t('videoTranslation.settings')}
      </Button>}
      <Button disabled={!!busy} variant="secondary" onClick={() => setShowQueue(true)}><ListVideo />{t('videoTranslation.queue')} ({queue.length})</Button>
      {busy ? <>
        <Button variant="danger" onClick={() => { pendingEdits.current.clear(); request.current?.abort() }}>{t('common.cancel')}</Button>
      </> : <>
        {file && <Button variant="secondary" onClick={enqueue}><Plus />{t('videoTranslation.add')}</Button>}
        {file && <Button variant="secondary" onClick={() => void processTasks('export')}>
          <Download />{t('videoTranslation.export')}
        </Button>}
        {(file || cues.length > 0) && <Button onClick={() => void processTasks('translate')}>
          <Play />{t('videoTranslation.translate')}
        </Button>}
      </>}
    </>} />
    <input hidden ref={files} type="file" accept="video/*,.mkv,.mov" onChange={event => {
      const input = event.target.files?.[0]
      if (input) loadVideo(input)
      event.target.value = ''
    }} />
    <input hidden ref={subs} type="file" accept=".srt,.vtt" onChange={event => {
      const input = event.target.files?.[0]
      if (input) void loadSubs(input)
      event.target.value = ''
    }} />
    <div className="video-layout" inert={!!busy && !busy.startsWith('mt') && !busy.startsWith('tts')}>
      <div className="video-workspace">
        <Card className="video-preview">
          <CardContent>
            <div className="video-canvas" data-dragging={dragging} data-loaded={!!file}
              onDragOver={event => { event.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={event => {
                event.preventDefault()
                setDragging(false)
                const input = event.dataTransfer.files[0]
                if (input) loadVideo(input)
              }}>
              {file ? <>
                <video controls ref={player} aria-label={file.name} onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
                  onVolumeChange={event => patch({ options: { ...options, volume: Math.round(event.currentTarget.volume * 100) } })}
                  onLoadedMetadata={event => { event.currentTarget.volume = options.volume / 100 }}
                  onError={() => notifyError(t('videoTranslation.error'))} />
                {active >= 0 && frame.width > 0 && <div className="video-frame" style={frame}>
                  <div className="video-caption" style={{
                    left: placement.x + '%', top: placement.y + '%', textAlign: options.align,
                    transform: 'translate(-50%, -' + placement.anchorY + '%)',
                    fontSize: options.size * frame.height / 540, fontFamily: fontFamilyCss(options.font), color: options.foreground,
                  }}><span style={options.opacity ? {
                    backgroundColor: options.background + Math.round(options.opacity * 255 / 100).toString(16).padStart(2, '0'),
                    textShadow: 'none',
                  } : undefined}>{captionText(masked(cues[active]), options.display)}</span></div>
                </div>}
              </> : <>
                <svg className="video-art" viewBox="0 0 216 128" aria-hidden="true">
                  <g transform="rotate(-10 99 64)" fill="currentColor">
                    <rect x="29" y="14" width="146" height="92" rx="13" opacity=".16" />
                    <path d="M29 73 65 46 104 79 142 47 175 68V94Q175 106 163 106H42Q29 106 29 94Z" opacity=".29" />
                  </g>
                  <g transform="rotate(6 121 70)">
                    <rect x="48" y="22" width="148" height="94" rx="13" fill="var(--surface)" />
                    <rect x="49" y="23" width="146" height="92" rx="12" fill="currentColor" />
                    <path stroke="var(--surface)" strokeDasharray="8 6" strokeWidth="4" d="M62 32h121M62 106h121" />
                    <path d="M112 53Q112 48 117 51L142 66Q147 69 142 72L117 87Q112 90 112 85Z" fill="var(--surface)" />
                  </g>
                </svg>
                <Button onClick={() => files.current?.click()}><FileUp />{t('videoTranslation.import')}</Button>
                <span className="type-body text-muted">{t('videoTranslation.drop')}</span>
                <span className="type-muted text-muted">MP4 · MKV · MOV · WebM</span>
              </>}
              {!busy && (file || cues.length > 0) && <Button variant="secondary" size="icon-sm"
                className="video-close" tooltip={t('videoTranslation.close')} aria-label={t('videoTranslation.close')}
                onClick={() => cues.length ? setClosing(true) : closeTask()}><X /></Button>}
            </div>
          </CardContent>
        </Card>
        <Card className="video-editor" id="video-editor" inert={subsCollapsed}>
          <CardHeader>
            <CardTitle compact className="flex items-center gap-1">
              {t('videoTranslation.subs')}
              <TooltipHint content={<div className="grid gap-1">
                {VIDEO_SHORTCUT_COMMANDS.map(id => <div key={id} className="flex items-center justify-between gap-3">
                  {t(`videoTranslation.${id}`)}
                  {shortcuts[id] ? <ShortcutKeys value={shortcuts[id]} /> : t('shortcuts.unassigned')}
                </div>)}
              </div>}>
                <Button variant="bare" size="icon-xs" aria-label={t('shortcuts.title')}><CircleHelp /></Button>
              </TooltipHint>
            </CardTitle>
            <CardAction className="flex flex-wrap items-center gap-1">
              <Button size="sm" variant="bare" onClick={() => subs.current?.click()}><FileUp />{t('videoTranslation.load')}</Button>
              <Button size="icon-sm" variant="bare" disabled={!!busy} tooltip={t('videoTranslation.new')} aria-label={t('videoTranslation.new')} onClick={addCue}><Plus /></Button>
              <Button size="icon-sm" variant="bare" tooltip={t('videoTranslation.save')} aria-label={t('videoTranslation.save')}
                disabled={!cues.some(row => captionText(row, options.display).trim())}
                onClick={() => saveCaptions(name || t('videoTranslation.subs'), cues.map(masked), options.display)}><Download /></Button>
              <Button size="icon-sm" variant="bare" tooltip={t('videoTranslation.collapseSubs')}
                aria-label={t('videoTranslation.collapseSubs')} onClick={() => setSubsCollapsed(true)}><PanelBottomClose /></Button>
            </CardAction>
          </CardHeader>
          <CardContent ref={list}>
            {!cues.length && <div className="video-empty"><Captions className="size-6" />{t('videoTranslation.noSubs')}</div>}
            {cues.map((cue, index) => <div className="video-row" key={index} data-active={index === active}>
              <div className="flex items-center gap-1">
                <Button size="icon-xs" variant="bare" aria-label={timestamp(cue.start)} onClick={() => {
                  setTime(cue.start)
                  if (player.current) {
                    player.current.currentTime = cue.start
                    void player.current.play().catch(cause => notifyError(t('videoTranslation.error'), { cause }))
                  }
                }}><Play /></Button>
                {(['start', 'end'] as const).map(key => <Input key={key + cue[key]} aria-label={t(`videoTranslation.${key}`)}
                  defaultValue={timestamp(cue[key])} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
                  onBlur={event => {
                    const next = parseTime(event.currentTarget.value)
                    if (key === 'start' ? next < cue.end : next > cue.start) edit(index, { [key]: next })
                    else {
                      event.currentTarget.value = timestamp(cue[key])
                      notifyError(t('videoTranslation.timing'))
                    }
                  }} />)}
                {cue.speaker && <span className="type-muted text-muted">{t('meeting.speaker', { number: cue.speaker })}</span>}
              </div>
              {(['source', 'target'] as const).map(key => <Textarea key={key} rows={1} value={cue[key]} aria-label={t(`videoTranslation.${key}`)}
                onKeyDown={key === 'source' ? event => onSourceKey(event, index) : undefined}
                onBlur={() => { lastMerge.current = null }}
                placeholder={t(`videoTranslation.${key}`)} onChange={event => edit(index, { [key]: event.target.value })} />)}
              <div className="video-row-actions">
                <Button variant="bare" size="icon-sm" tooltip={t('suite.translate')} aria-label={t('suite.translate')}
                  disabled={!!busy || !cue.source.trim()} onClick={() => void run('mt', index)}>{busy === 'mt' + index ? <Spinner /> : <Languages />}</Button>
                <Button variant="bare" size="icon-sm" tooltip={t('tts.preview')} aria-label={t('tts.preview')}
                  disabled={!!busy || !cue.target.trim()} onClick={() => void run('tts', index)}>{busy === 'tts' + index ? <Spinner /> : <Volume2 />}</Button>
                <Button variant="bare" size="icon-sm" aria-label={t('videoTranslation.delete')} onClick={() => patch({ cues: cues.filter(row => row !== cue) })}><Trash2 /></Button>
              </div>
            </div>)}
          </CardContent>
        </Card>
      </div>
      <VideoSettings collapsed={settingsCollapsed} onCollapse={() => setSettingsCollapsed(true)}
        value={options} busy={!!busy} asrBinding={binding('asr')} mtBinding={binding('mt')} voice={voice} binding={binding('tts')} target={target} onChange={options => {
          patch({ options })
          if (player.current) player.current.volume = options.volume / 100
        }}>
        <LanguageDirectionSelect source={source} target={target} sourceCodes={sources} targetCodes={LANGUAGE_CODES}
          onSourceChange={source => patch({ source })} onTargetChange={target => patch({ target })}
          onSwap={source === 'auto' ? undefined : () => patch({ source: target, target: source })} />
      </VideoSettings>
    </div>
    <Dialog open={closing} onOpenChange={setClosing}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('videoTranslation.close')}</DialogTitle>
          <DialogDescription>{t('videoTranslation.discard')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setClosing(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={closeTask}>{t('videoTranslation.close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={showQueue} onOpenChange={setShowQueue}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t('videoTranslation.queue')}</DialogTitle><DialogCloseButton /></DialogHeader>
        <CardContent className="flex flex-col gap-2 overflow-auto">
          {!queue.length && <div className="video-empty"><ListVideo />{t('videoTranslation.empty')}</div>}
          {queue.map((task, index) => <div key={index} className="flex min-w-0 items-center gap-2">
            <button className="flex min-w-0 flex-1 items-center gap-2" onClick={() => openTask(task)}>
              <FileVideo className="size-4 shrink-0" /><span className="truncate">{task.name}</span>
              <span className="ms-auto shrink-0 type-muted text-muted">{task.source} → {task.target} · {task.options.container}</span>
            </button>
            <Button variant="bare" size="icon-sm" aria-label={t('videoTranslation.remove')} onClick={() => setQueue(queue.filter(item => item !== task))}><X /></Button>
          </div>)}
          {queue.length > 0 && <Button onClick={() => void processTasks('export', true)}>
            <Download />{t('videoTranslation.batch')}
          </Button>}
        </CardContent>
      </DialogContent>
    </Dialog>
  </div>
}
