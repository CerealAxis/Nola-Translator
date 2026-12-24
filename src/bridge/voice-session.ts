import { desktop, type Invoke } from './screen'
import { track } from './activity'
import { AssistantRecording } from './voice-recording'
import { answer, binding, recognize, synthesize, transform, type Job, type Target, type Turn } from './voice-models'
import { actions, DEFAULT_ASSISTANT, voiceActionEnabled, type Action, type AssistantSettings } from '../shared/voice-assistant'
import type { AppSettings } from '../shared/settings'
import { resolveUiLanguage, languageName } from '../shared/languages'
import { voiceError } from '../shared/voice-labels'
import type { Shape, VoiceCommand, VoiceView } from '../shared/voice-surface'

interface Run extends Job {
  id: string
  action: Action
  abort: AbortController
  target: Target
  recording?: AssistantRecording
  follow: boolean
  spoken: string
  key?: number
}

export interface VoiceSessionActions {
  prepareVoiceHandoff: () => Promise<(turns: Turn[]) => void>
  saveSettings: (settings: AssistantSettings) => Promise<void>
}

const historyKey = 'nola.voice-assistant.history.v1'
const noTarget: Target = { window: '', editable: null, truncated: false }
const sizes = {
  menu: [246, 320], recording: [310, 72], progress: [280, 72], success: [180, 68],
  preview: [420, 300], answer: [480, 440], bubble: [208, 64], history: [420, 350], notice: [388, 124],
}

function savedTurns(): Turn[] {
  try {
    const stored = JSON.parse(localStorage.getItem(historyKey) ?? '[]')
    if (Array.isArray(stored)) return stored.filter(t => typeof t?.question === 'string' && typeof t.answer === 'string').slice(-50)
  } catch { return [] }
  return []
}

export class VoiceSession {
  private active?: Run
  private pendingAnswer?: Run
  private last?: Run
  private turns: Turn[] = []
  private chat?: { question: string; answer: string; ocr: boolean }
  private playback?: { abort: AbortController; audio?: HTMLAudioElement }
  private view: VoiceView
  private anchor: 'cursor' | 'keep' | 'saved' = 'saved'
  private geometry = ''
  private noticeId = 0
  private timer?: ReturnType<typeof setTimeout>
  private flush?: ReturnType<typeof setTimeout>
  private publishing = Promise.resolve()
  private gesturePending = false
  private focused = false
  private temporary = false

  constructor(private invoke: Invoke, private settings: AppSettings, private host: VoiceSessionActions) {
    this.view = {
      seq: Date.now() * 1000, shape: 'hidden', phase: 'preparing', locale: this.locale, theme: settings.theme,
      action: 'input', enabledActions: actions.filter(action => voiceActionEnabled(this.config, action)), size: 48, opacity: 100, levels: [], result: '', question: '', target: '',
      turns: [], streaming: false, speaking: false, pinned: false, history: false, ocr: false, canRetry: false,
    }
  }

  private get locale() { return resolveUiLanguage(this.settings.uiLanguage, navigator.language) }
  private get config() { return this.settings.voiceAssistant ?? DEFAULT_ASSISTANT }
  get recording() { return !!this.active?.recording }

  configure(next: AppSettings) {
    const previous = this.config
    this.settings = next
    const { orb, ask, assistantEnabled } = this.config
    const enabledActions = actions.filter(action => voiceActionEnabled(this.config, action))
    Object.assign(this.view, { locale: this.locale, theme: next.theme, appearance: next.appearance,
      size: orb.size, opacity: orb.opacity, history: assistantEnabled && ask.history, enabledActions })
    const disabledRun = this.active && !enabledActions.includes(this.active.action)
    const disabledResult = this.last && !enabledActions.includes(this.last.action)
    const disabledView = !enabledActions.includes(this.view.action) &&
      ['recording', 'progress', 'success', 'preview', 'answer', 'bubble', 'history'].includes(this.view.shape)
    if (disabledRun) this.cancel(this.active)
    if (!assistantEnabled) {
      this.cancel(this.pendingAnswer)
      this.stopSpeaking()
      this.chat = undefined
      this.turns = []
      this.view.pinned = false
    }
    if (previous.ask.history && !ask.history) {
      localStorage.removeItem(historyKey)
      if (this.view.shape === 'history') this.idle()
    }
    void desktop('assistant:gestures', enabledActions.length ? orb : {}).catch(console.error)
    if (!enabledActions.length || disabledRun || disabledResult || disabledView || this.view.shape === 'hidden' || this.view.shape === 'orb') this.idle()
    else this.paint()
  }

  private paint(shape: Shape = this.view.shape, anchor: typeof this.anchor = 'keep') {
    if (shape !== this.view.shape) {
      clearTimeout(this.timer)
      this.view.notice = undefined
      if (shape !== 'answer') this.focused = false
    }
    this.view.shape = shape
    this.view.streaming = !!this.pendingAnswer
    this.view.speaking = !!this.playback
    this.view.canRetry = !!this.last
    this.view.seq++
    const seq = this.view.seq
    if (anchor !== 'keep') this.anchor = anchor
    this.publishing = this.publishing.then(async () => {
      if (seq !== this.view.seq) return
      const [width, height] = shape === 'orb' || shape === 'hidden' ? [this.view.size + 16, this.view.size + 16] : sizes[shape]
      const geometry = [shape, width, height].join('/')
      if (geometry !== this.geometry || this.anchor !== 'keep') {
        const where = this.anchor
        this.anchor = 'keep'
        await desktop('assistant:surface', { shape, width, height, anchor: where })
        this.geometry = geometry
      }
      if (seq === this.view.seq) await desktop('assistant:publish', this.view)
    }).catch(error => { this.geometry = ''; console.error('[voice-assistant]', error) })
  }

  private idle() {
    clearTimeout(this.timer)
    this.last = undefined
    Object.assign(this.view, { result: '', question: '', turns: [], levels: [], notice: undefined })
    if (this.chat) this.paint('bubble')
    else {
      this.temporary = false
      this.paint(this.config.orb.enabled && this.view.enabledActions.length ? 'orb' : 'hidden', 'saved')
    }
  }

  resetPosition() { this.paint(this.view.shape, 'saved') }

  reveal() {
    if (!this.view.enabledActions.length || this.active) return
    if (this.chat) this.expand()
    else {
      this.temporary = !this.config.orb.enabled
      this.paint('menu', 'saved')
    }
  }

  fail(error: unknown) {
    if (!this.view.enabledActions.length) return
    const transient = ['hidden', 'orb', 'success', 'bubble', 'notice'].includes(this.view.shape)
    if (transient) this.paint('notice', this.view.shape === 'hidden' ? 'cursor' : 'keep')
    this.view.notice = { id: ++this.noticeId, message: voiceError(error, this.locale) }
    this.paint()
    if (transient) {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.idle(), 4200)
    }
  }

  private finish(run: Run) {
    if (run.recording) run.recording.stop()
    if (this.active === run) this.active = undefined
    if (this.pendingAnswer === run) this.pendingAnswer = undefined
    void desktop('assistant:release', { id: run.id }).catch(console.error)
    track(run.id, 'voice-assistant')
  }

  private cancel(run?: Run) {
    if (!run) return
    run.abort.abort()
    this.finish(run)
  }

  private async shutdown() {
    this.cancel(this.active)
    this.cancel(this.pendingAnswer)
    this.stopSpeaking()
    this.chat = undefined
    this.turns = []
    this.idle()
  }

  hotkey(action: Action, pressed: boolean, mode: 'toggle' | 'hold', key: number) {
    if (!voiceActionEnabled(this.config, action)) return
    if (!pressed) {
      if (mode === 'hold' && this.active?.key === key) this.stop()
      return
    }
    if (this.active) {
      if (this.active.key === key && mode === 'toggle') this.stop()
      else if (this.active.key !== key) this.fail('busy')
      return
    }
    const follow = this.focused && this.view.shape === 'answer' && action === 'ask'
    void this.start(action, { key, follow, cursor: !follow && this.config.orb.cursor })
  }

  async gesture(click: boolean) {
    if (!this.view.enabledActions.length || this.gesturePending || this.active || !['hidden', 'orb'].includes(this.view.shape)) return
    this.gesturePending = true
    try {
      const id = crypto.randomUUID()
      const context = await desktop<Target>('assistant:capture', { id, selection: false }).catch(() => undefined)
      await desktop('assistant:release', { id })
      if (!this.view.enabledActions.length || this.active || !context || (click && !context.editable)) return
      if (this.config.orb.direct && this.config.inputEnabled) void this.start('input', { cursor: true })
      else {
        this.temporary = true
        this.paint('orb', 'cursor')
        clearTimeout(this.timer)
        this.timer = setTimeout(() => { this.temporary = false; this.idle() }, 6000)
      }
    } finally { this.gesturePending = false }
  }

  private stop() {
    if (!this.active?.recording) return
    this.active.recording.stop()
    this.view.phase = 'recognizing'
    this.paint('progress')
  }

  private newRun(action: Action, follow = false): Run {
    const abort = new AbortController()
    const run: Run = { id: crypto.randomUUID(), action, follow, abort, signal: abort.signal,
      settings: this.settings, config: this.config, invoke: this.invoke, target: noTarget, spoken: '' }
    this.active = run
    track(run.id, 'voice-assistant', () => this.shutdown())
    return run
  }

  private async start(action: Action, options: { key?: number; follow?: boolean; cursor?: boolean } = {}) {
    if (!voiceActionEnabled(this.config, action)) return
    if (this.active || (action === 'ask' && this.pendingAnswer)) return this.fail('busy')
    this.stopSpeaking()
    const run = this.newRun(action, options.follow)
    const { id, config, signal } = run
    run.key = options.key
    this.last = undefined
    Object.assign(this.view, { turns: [], result: '', question: '', copiedAt: undefined })
    if (options.cursor) this.temporary = true
    const capture = run.follow ? Promise.resolve(noTarget) : desktop<Target>('assistant:capture', {
      id, selection: action === 'edit' || action === 'ask',
    }).catch(error => {
      if (['sensitive', 'accessibilityPermissionRequired'].includes(String(error))) throw error
      return noTarget
    })
    Object.assign(this.view, { phase: 'preparing', action, levels: [], notice: undefined,
      target: languageName(config.translate.target || run.settings.translation.targetLanguage, this.locale) })
    this.paint('recording', options.cursor ? 'cursor' : 'keep')
    const recorder = run.recording = new AssistantRecording()
    try {
      const audio = recorder.record(config.input.device, signal, () => {
        if (this.active !== run) return
        this.view.phase = 'listening'
        this.paint()
      }, levels => {
        if (this.active === run) { this.view.levels = levels; this.paint() }
      })
      const [data] = await Promise.all([audio, capture.then(target => {
        signal.throwIfAborted()
        run.target = target
        if (action === 'edit' && (target.truncated || !target.selected?.trim())) throw new Error(target.truncated ? 'incomplete' : 'select')
        binding(run.settings, 'asr', config.input.asr)
      })])
      signal.throwIfAborted()
      run.recording = undefined
      if (!data) { this.finish(run); this.idle(); return }
      this.view.phase = 'recognizing'
      this.paint('progress')
      run.spoken = await recognize(run, data, action)
      await this.execute(run)
    } catch (error) { this.failedRun(run, error) }
  }

  private failedRun(run: Run, error: unknown) {
    if (run.signal.aborted) return
    this.cancel(run)
    if (run.spoken) this.preview(run, run.spoken, true)
    else this.idle()
    this.fail(error)
  }

  private preview(run: Run, text: string, transcript = false) {
    this.last = run
    this.view.result = text
    if (transcript) this.view.action = 'input'
    this.paint('preview')
  }

  private async execute(run: Run, previewOnly = false) {
    const { target, config, signal, action } = run
    signal.throwIfAborted()
    if (!run.spoken.trim()) {
      this.finish(run)
      this.idle()
      return
    }
    if (action === 'ask') {
      if (this.pendingAnswer) throw new Error('busy')
      if (target.truncated) throw new Error('incomplete')
      this.active = undefined
      this.pendingAnswer = run
      await this.respond(run)
      return
    }
    this.view.phase = action === 'translate' ? 'translating' : 'editing'
    this.view.action = action
    if (action !== 'input' || config.input.polish) this.paint('progress')
    const result = await transform(run, action, run.spoken, target.selected)
    signal.throwIfAborted()
    const preview = action === 'edit'
      ? config.edit.preview || target.selected === result
      : !!target.selected
    const output = previewOnly || target.truncated || preview ? 'preview' : config.input.output
    if (output === 'preview' || (output === 'insert' && !target.editable)) {
      this.finish(run)
      this.preview(run, result)
      return
    }
    this.view.phase = 'writing'
    this.paint('progress')
    try {
      if (output === 'copy') await desktop('assistant:copy', result)
      else await desktop('assistant:deliver', { id: run.id, text: result })
    } catch (error) {
      if (signal.aborted) return
      this.finish(run)
      this.preview(run, result)
      this.fail(error)
      return
    }
    signal.throwIfAborted()
    this.finish(run)
    this.success(output === 'copy')
  }

  private success(copied: boolean) {
    this.view.phase = copied ? 'copied' : 'done'
    this.paint('success')
    this.timer = setTimeout(() => this.idle(), 1000)
  }

  private expand() {
    if (!this.chat) return this.idle()
    Object.assign(this.view, { question: this.chat.question, result: this.chat.answer, ocr: this.chat.ocr,
      action: 'ask', turns: this.turns, phase: 'thinking' })
    this.paint('answer')
  }

  private async respond(run: Run) {
    if (!run.follow) this.turns = []
    else if (this.chat?.answer) this.turns = [...this.turns, this.chat].slice(-10)
    const chat: NonNullable<typeof this.chat> = { question: run.spoken, answer: '', ocr: false }
    this.chat = chat
    const refresh = () => {
      if (run.signal.aborted || this.chat !== chat) return
      if (this.view.shape === 'answer') this.expand()
      else if (this.view.shape === 'bubble') this.paint()
    }
    this.expand()
    try {
      const image = run.follow ? undefined : async () => {
        if (!run.target.window) throw new Error('screenFailed')
        return desktop<string>('assistant:screenshot', { id: run.id }).catch(() => { throw new Error('screenFailed') })
      }
      chat.answer = await answer(run, run.spoken, run.target.selected, this.turns, text => {
        chat.answer = text
        if (this.flush === undefined) this.flush = setTimeout(() => { this.flush = undefined; refresh() }, 48)
      }, image, () => { chat.ocr = true; refresh() })
      run.signal.throwIfAborted()
      if (this.config.ask.history && run.config.ask.history) {
        try {
          const turns = [...savedTurns(), { question: chat.question, answer: chat.answer }].slice(-50)
          localStorage.setItem(historyKey, JSON.stringify(turns))
        } catch { this.fail('failed') }
      }
      this.finish(run)
      refresh()
      if (run.config.ask.speak && this.config.ask.speak && !this.active) void this.speak(chat.answer)
    } catch (error) {
      if (run.signal.aborted) return
      this.finish(run)
      if (this.view.shape === 'answer' && !chat.answer && !this.turns.length) {
        this.chat = undefined
        this.preview(run, run.spoken, true)
      } else refresh()
      this.fail(error)
    }
  }

  private stopSpeaking() {
    if (!this.playback) return
    this.playback.abort.abort()
    this.playback.audio?.pause()
    this.playback = undefined
    track('voice-read', 'voice-assistant')
    this.paint()
  }

  private async speak(text: string) {
    this.stopSpeaking()
    const abort = new AbortController()
    this.playback = { abort }
    track('voice-read', 'voice-assistant', () => this.shutdown())
    this.paint()
    try {
      const data = await synthesize({ invoke: this.invoke, settings: this.settings, config: this.config, signal: abort.signal }, text)
      if (abort.signal.aborted || !this.playback) return
      const audio = this.playback.audio = new Audio(data)
      audio.onended = () => { if (!abort.signal.aborted) this.stopSpeaking() }
      audio.onerror = () => { if (!abort.signal.aborted) { this.stopSpeaking(); this.fail('tts') } }
      await audio.play()
    } catch (error) {
      if (!abort.signal.aborted) { this.stopSpeaking(); this.fail(error) }
    }
  }

  async command(command: VoiceCommand) {
    if (!this.view.enabledActions.length) return
    const { action, task, text } = command
    if (action === 'stop') return this.stop()
    if (action === 'cancel' || action === 'close') {
      this.cancel(this.active)
      if (action === 'close' && ['answer', 'bubble'].includes(this.view.shape)) {
        this.cancel(this.pendingAnswer)
        this.stopSpeaking()
        this.chat = undefined
        this.turns = []
        this.view.pinned = false
      }
      this.temporary = false
      this.idle()
      return
    }
    if (action === 'moved') {
      if (!this.temporary) await desktop('assistant:position')
      return
    }
    if (this.active) return
    switch (action) {
      case 'start':
        if (task && actions.includes(task)) await this.start(task)
        break
      case 'menu': this.paint('menu'); break
      case 'pin': this.view.pinned = !this.view.pinned; this.paint(); break
      case 'focus': this.focused = this.view.shape === 'answer'; break
      case 'blur':
        this.focused = false
        if (this.view.shape === 'menu' || this.view.shape === 'history' ||
          (this.view.shape === 'answer' && !this.view.pinned && this.config.ask.fold)) this.idle()
        break
      case 'fold': this.idle(); break
      case 'expand': this.expand(); break
      case 'stopAnswer':
        this.cancel(this.pendingAnswer)
        this.expand()
        break
      case 'new':
        this.cancel(this.pendingAnswer)
        this.stopSpeaking()
        this.chat = undefined
        this.turns = []
        await this.start('ask')
        break
      case 'follow':
        if (this.chat) await this.start('ask', { follow: true })
        break
      case 'followText':
        if (this.config.assistantEnabled && this.chat && !this.pendingAnswer && text?.trim()) {
          this.stopSpeaking()
          const run = this.newRun('ask', true)
          run.spoken = text.trim()
          await this.execute(run).catch(error => this.failedRun(run, error))
        }
        break
      case 'retry': {
        if (!this.last || !voiceActionEnabled(this.config, this.last.action)) break
        const previous = this.last
        const run = this.newRun(previous.action, previous.follow)
        run.spoken = previous.spoken
        run.target = previous.target
        await this.execute(run, true).catch(error => this.failedRun(run, error))
        break
      }
      case 'copy':
        if (this.view.result) {
          const source = this.view.shape
          await desktop('assistant:copy', this.view.result)
          if (this.view.shape !== source) return
          if (source === 'preview') this.success(true)
          else {
            this.view.copiedAt = Date.now()
            this.paint()
          }
        }
        break
      case 'speak':
        if (!this.config.assistantEnabled) break
        if (this.playback) this.stopSpeaking()
        else if (this.view.result) await this.speak(this.view.result)
        break
      case 'history':
        if (!this.config.assistantEnabled || !this.config.ask.history || this.pendingAnswer) break
        this.stopSpeaking()
        this.view.turns = savedTurns().reverse()
        this.paint('history')
        break
      case 'clearHistory':
        if (!this.config.assistantEnabled) break
        localStorage.removeItem(historyKey)
        this.view.turns = []
        this.paint()
        break
      case 'selectHistory': {
        if (!this.config.assistantEnabled || this.pendingAnswer || this.view.shape !== 'history') return
        const item = this.view.turns[command.index ?? -1]
        if (item) { this.chat = { ...item, ocr: false }; this.turns = []; this.expand() }
        break
      }
      case 'workbench':
        if (this.chat?.answer) {
          const chat = this.chat
          const openVoiceThread = await this.host.prepareVoiceHandoff()
          if (this.chat !== chat || !this.config.assistantEnabled) break
          await desktop('assistant:show-main')
          openVoiceThread([...this.turns, chat].map(({ question, answer }) => ({ question, answer })))
          this.idle()
        }
        break
      case 'settings':
        this.idle()
        await desktop('assistant:show-main')
        location.hash = '#/voice-input/orb'
        break
      case 'hide': {
        this.temporary = false
        await this.host.saveSettings({ ...this.config, orb: { ...this.config.orb, enabled: false } })
        this.idle()
        break
      }
    }
  }
}
