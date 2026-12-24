import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  ArrowUp, Check, Copy, EyeOff, History, Languages, MessageCircleQuestion, Mic, Minus, PanelRightOpen,
  Pin, PinOff, Plus, RotateCcw, Settings, Square, TextCursorInput, Trash2, Volume2, VolumeX, X, type LucideIcon,
} from 'lucide-react'
import Markdown from 'react-markdown'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { closeToast, showToast, ToastProvider } from '@/components/ui/toast'
import { voiceLabels } from '../../../shared/voice-labels'
import type { VoiceCommand, VoiceView } from '../../../shared/voice-surface'
import { assistantLabels } from './SettingsCopy'

const icons = { input: Mic, translate: Languages, edit: TextCursorInput, ask: MessageCircleQuestion }
const tasks = ['input', 'translate', 'edit', 'ask'] as const

function send(action: VoiceCommand['action'], data: Omit<VoiceCommand, 'action'> = {}) {
  void invoke('desktop', { channel: 'assistant:command', args: [{ action, ...data }] }).catch(console.error)
}

function Tool({ label, icon: Icon, action, active, disabled }: {
  label: string; icon: LucideIcon; action: VoiceCommand['action']; active?: boolean; disabled?: boolean
}) {
  return <Button aria-label={label} tooltip={label} variant={active ? 'default' : 'bare'} size="icon-sm"
    className={active ? 'voice-active rounded-full' : 'rounded-full'} disabled={disabled} onClick={() => send(action)}><Icon /></Button>
}

function useDrag() {
  const start = useRef<{ x: number; y: number } | null>(null)
  const dragged = useRef(false)
  return {
    onPointerDown(event: PointerEvent) {
      dragged.current = false
      if (event.button !== 0 || (event.target as HTMLElement).closest('input,button:not([data-drag])')) return
      start.current = { x: event.screenX, y: event.screenY }
    },
    onPointerMove(event: PointerEvent) {
      const point = start.current
      if (!point || !(event.buttons & 1) || Math.hypot(event.screenX - point.x, event.screenY - point.y) < 5) return
      start.current = null
      dragged.current = true
      void getCurrentWindow().startDragging().then(() => send('moved')).catch(console.error)
    },
    onPointerUp() { start.current = null },
    onClickCapture(event: React.MouseEvent) {
      if (dragged.current) { event.stopPropagation(); dragged.current = false }
    },
  }
}

export function AssistantSurface({ view }: { view: VoiceView }) {
  const l = voiceLabels(view.locale)
  const a = assistantLabels(view.locale)
  const { shape, phase, action, notice } = view
  const inputEnabled = view.enabledActions.includes('input')
  const drag = useDrag()
  const [confirm, setConfirm] = useState(false)
  const [draft, setDraft] = useState('')
  const [copied, setCopied] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const position = useRef({ top: 0, bottom: true })
  const previous = useRef('')
  const lastCopy = useRef(view.copiedAt)
  const input = useRef<HTMLInputElement>(null)
  const Icon = icons[action]
  const dismiss = () => send(shape === 'progress' || shape === 'recording' ? 'cancel' : 'close')
  useEffect(() => {
    const blur = () => send('blur')
    window.addEventListener('blur', blur)
    return () => window.removeEventListener('blur', blur)
  }, [])
  useEffect(() => {
    if (!notice) return
    const id = showToast({ type: 'error', description: notice.message, duration: 3800 })
    return () => closeToast(id)
  }, [notice?.id])
  useEffect(() => { setConfirm(false) }, [shape])
  useLayoutEffect(() => {
    if (view.shape === 'orb') { previous.current = ''; setDraft(''); return }
    if (!view.question || view.question === previous.current) return
    previous.current = view.question
    position.current = { top: 0, bottom: true }
    setDraft('')
    setCopied(false)
  }, [view.question, view.shape])
  useEffect(() => {
    if (view.copiedAt && view.copiedAt !== lastCopy.current) setCopied(true)
    lastCopy.current = view.copiedAt
  }, [view.copiedAt])
  useLayoutEffect(() => {
    const node = scroll.current
    if (node) node.scrollTop = position.current.bottom ? node.scrollHeight : position.current.top
  }, [shape, view.result])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])
  const menu = (event: React.MouseEvent) => {
    event.preventDefault()
    if (shape === 'orb' || shape === 'bubble') send('menu')
  }
  const close = <Tool label={l.close} icon={X} action="close" />
  const listening = phase === 'listening'
  const chat = shape === 'answer'
  const controls = shape === 'menu' || shape === 'history' || shape === 'preview' || chat
  const title = shape === 'menu' ? a.title : shape === 'history' ? l.saved : a[action]
  const submit = () => {
    if (view.streaming || !draft.trim()) return
    send('followText', { text: draft })
    setDraft('')
  }
  return <>
    <ToastProvider closeLabel={l.close} />
    <main className="voice-surface" data-shape={shape} onContextMenu={menu} onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) dismiss()
    }}>
      {shape === 'orb' && <Button data-drag {...drag} variant="bare" size="sm"
        className="voice-orb" aria-label={inputEnabled ? a.input : a.title} style={{ opacity: view.opacity / 100 }}
        onClick={() => inputEnabled ? send('start', { task: 'input' }) : send('menu')}>
        {inputEnabled ? <Mic className="size-1/2" /> : <MessageCircleQuestion className="size-1/2" />}
      </Button>}
      {shape === 'bubble' && <div className="voice-pill" {...drag}>
        <Button data-drag variant="bare" className="min-w-0 flex-1" size="sm" aria-label={l.bubble} onClick={() => send('expand')}>
          {view.streaming ? <Spinner /> : <MessageCircleQuestion className="text-primary" />}
          <span className="truncate">{view.streaming ? l.thinking : l.bubble}</span>
        </Button>
        {inputEnabled && <Button size="icon-sm" className="voice-active rounded-full" aria-label={a.input} onClick={() => send('start', { task: 'input' })}><Mic /></Button>}
      </div>}
      {(shape === 'recording' || shape === 'progress' || shape === 'success') && <div className="voice-pill" {...drag}>
        {shape === 'success' ? <><Check className="size-5 text-primary" /><span role="status">{l[phase]}</span></> : <>
          <Tool label={l.cancel} icon={X} action="cancel" />
          <div className="voice-status" role="status">
            {shape === 'recording' && listening ? <Icon className="size-4 shrink-0 text-primary" /> : <Spinner />}
            <span className="truncate">{shape === 'recording' && listening ? action === 'translate' ? view.target : a[action] : l[phase]}</span>
          </div>
          {shape === 'recording' && <>
            <span className="voice-wave" aria-label={l.listening}>
              {Array.from({ length: 17 }, (_, i) => <i key={i} style={{ height: (12 + 88 * (view.levels[i] ?? 0)) + '%' }} />)}
            </span>
            <Tool label={l.finish} icon={Check} action="stop" active />
          </>}
        </>}
      </div>}
      {controls && <article className="voice-panel">
        <header {...drag}>
          {shape === 'history' ? <History /> : shape === 'menu' ? <Mic /> : <Icon />}
          <strong className="truncate flex-1">{title}</strong>
          {chat && <>
            {view.history && <Tool icon={History} label={l.saved} action="history" disabled={view.streaming} />}
            <Tool icon={Plus} label={l.newQuestion} action="new" />
            <Tool icon={view.pinned ? PinOff : Pin} label={view.pinned ? l.unpin : l.pin} action="pin" active={view.pinned} />
            <Tool icon={Minus} label={l.minimize} action="fold" />
          </>}
          {shape === 'history' && view.turns.length > 0 &&
            <Button size="sm" variant={confirm ? 'danger' : 'bare'} onClick={() => {
              if (confirm) send('clearHistory')
              setConfirm(!confirm)
            }}><Trash2 />{confirm ? l.confirm : l.clear}</Button>}
          {close}
        </header>
        {shape === 'menu' && <nav>
          {tasks.filter(task => view.enabledActions.includes(task)).map(task => {
            const Glyph = icons[task]
            return <Button key={task} variant="bare" size="sm" onClick={() => send('start', { task })}><Glyph />{a[task]}</Button>
          })}
          <hr />
          {view.history && <Button variant="bare" size="sm" onClick={() => send('history')}><History />{l.saved}</Button>}
          <Button variant="bare" size="sm" onClick={() => send('settings')}><Settings />{l.settings}</Button>
          <Button variant="bare" size="sm" onClick={() => send('hide')}><EyeOff />{l.hide}</Button>
        </nav>}
        {shape === 'history' && <nav>
          {!view.turns.length && <span className="type-muted m-auto">{l.noHistory}</span>}
          {view.turns.map((turn, index) => <Button key={index} size="sm" variant="bare" disabled={view.streaming}
            onClick={() => send('selectHistory', { index })}><span className="truncate">{turn.question}</span></Button>)}
        </nav>}
        {shape === 'preview' && <>
          <div className="voice-content whitespace-pre-wrap">{view.result}</div>
          <footer>
            {view.canRetry && <Tool icon={RotateCcw} label={l.retry} action="retry" />}
            <Button size="sm" className="ms-auto" onClick={() => send('copy')}><Copy />{a.copy}</Button>
          </footer>
        </>}
        {chat && <>
          <div className="voice-content" ref={scroll} onScroll={event => {
            const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
            position.current = { top: scrollTop, bottom: scrollHeight - clientHeight - scrollTop < 24 }
          }}>
            {view.turns.map((turn, i) => <Exchange key={i} {...turn} />)}
            {view.ocr && <span className="type-muted">{l.ocrData}</span>}
            <Exchange question={view.question} answer={view.result} />
            {!view.result && view.streaming && <div className="flex items-center gap-2 type-muted"><Spinner />{l.thinking}</div>}
            {view.result && <div className="flex items-center gap-1">
              <Button aria-label={a.copy} tooltip={copied ? l.copied : a.copy} variant="bare" size="icon-sm"
                onClick={() => send('copy')}>{copied ? <Check /> : <Copy />}</Button>
              <Tool icon={view.speaking ? VolumeX : Volume2} label={view.speaking ? l.stopSpeech : l.speakText} action="speak" disabled={view.streaming} />
              <Button size="sm" variant="bare" disabled={view.streaming} onClick={() => send('workbench')}><PanelRightOpen />{l.open}</Button>
            </div>}
          </div>
          <footer>
            <Input ref={input} value={draft} maxLength={8000} aria-label={l.follow} placeholder={l.follow}
              onPointerDown={() => {
                void invoke('desktop', { channel: 'assistant:focus', args: [] }).then(() => {
                  input.current?.focus()
                  send('focus')
                }).catch(console.error)
              }}
              onChange={event => setDraft(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) submit() }} />
            {view.streaming ? <Tool icon={Square} label={l.stopAnswer} action="stopAnswer" active />
              : draft.trim() ? <Button aria-label={l.send} size="icon-sm" className="voice-active rounded-full" onClick={submit}><ArrowUp /></Button>
              : <Tool icon={Mic} label={l.follow} action="follow" active />}
          </footer>
        </>}
      </article>}
    </main>
  </>
}

function Exchange({ question, answer }: { question: string; answer: string }) {
  return <>
    <div className="voice-question">{question}</div>
    <div className="voice-prose"><Markdown skipHtml disallowedElements={['img', 'a', 'input']} unwrapDisallowed>{answer}</Markdown></div>
  </>
}
