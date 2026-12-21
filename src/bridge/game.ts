import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { gameCommandSchema, gameProfileSchema, gameDocumentSchema, type GameDocument, type GameProfile, type GameSnapshot } from '../shared/game-translation'
import { unityConnectionSchema, unityControlSchema, unityPathSchema, type UnityConnection } from '../shared/game-unity'
import { screenConfigSchema, type ScreenSnapshot } from '../shared/screen-translation'
import { normalizeThrownError } from '../shared/ipc-error'
import { translationUnavailable } from './screen-pipeline'
import { desktop, screenController, translation, transientGameId as identity, type Invoke, type Bounds } from './screen'

type GameHookEvent =
  | { type: 'thread'; id: string; name: string; code: string; embed: boolean }
  | { type: 'remove'; id: string }
  | { type: 'text'; id: string; text: string }
  | { type: 'embedRequest'; id: string; token: string; text: string }
  | { type: 'candidate' | 'inserted' | 'insertFailed' | 'error'; code: string }
  | { type: 'searchDone' | 'connected' | 'disconnected' | 'ready' }

const uuid = () => crypto.randomUUID()
type Translator = Awaited<ReturnType<typeof translation>>
let unity: UnityConnection | undefined
let reader: Translator | undefined
let unitySession: AbortController | undefined

class Game {
  state: GameSnapshot = { version: 1, revision: 0, profiles: [], lines: [], status: 'idle', hookAvailable: false }
  private profile?: GameProfile
  private translator?: Translator
  private abort = new AbortController()
  private ticker?: ReturnType<typeof setInterval>
  private latest = ''
  private messages: string[] = []
  private translating = false
  private interval = 150
  private limit = 10000
  private flush?: ReturnType<typeof setTimeout>
  private target?: Bounds
  private queue = Promise.resolve()
  private screen!: Awaited<ReturnType<typeof screenController>>
  constructor(private invoke: Invoke) {}

  async init() {
    const [document, version, screen] = await Promise.all([desktop<GameDocument | null>('game:read'), desktop<number>('game:helper-version'), screenController(this.invoke)])
    this.screen = screen
    Object.assign(this.state, document ? gameDocumentSchema.parse(document) : {}, { hookAvailable: version >= 3, hookEncodingAvailable: version >= 4 })
    screen.subscribe(snapshot => {
      if (this.state.source === 'ocr') {
        this.ocr(snapshot)
        void this.publish().catch(console.error)
      }
    })
    await listen<{ sessionId: string; event: GameHookEvent }>('game:subtitle', ({ payload }) => {
      if (payload.sessionId === this.state.sessionId) void this.subtitle(payload.event).catch(console.error)
    })
    await listen<{ id: string; text: string }>('game:unity-text', async ({ payload }) => {
      try {
        if (!reader || !unity || !unitySession) throw new Error('unityConnectionRequired')
        if (!payload.text.trim() || payload.text.length > unity.maxCharacters) throw new Error('invalidText')
        const result = await reader.infer(payload.text, unitySession.signal)
        await desktop('game:unity-result', { id: payload.id, result })
      } catch { await desktop('game:unity-result', { id: payload.id, error: 'translationFailed' }) }
    })
    await this.publish()
    return this
  }
  private ocr(snapshot: ScreenSnapshot) {
    const s = this.state
    s.screen = snapshot
    s.status = snapshot.status === 'error' ? 'error' : snapshot.status === 'paused' ? 'paused'
      : snapshot.status === 'running' || snapshot.status === 'waiting' ? 'running' : 'idle'
    s.error = snapshot.error
    s.failure = snapshot.failure
    s.sessionId = snapshot.sessionId
    s.sourceId = snapshot.config.sourceId
    s.lines = snapshot.blocks.map(({ id, text, translation, status }) => ({ id, text, translation, status }))
  }
  private async publish() {
    const snapshot = structuredClone(this.state)
    await desktop('game:publish', snapshot)
    return snapshot
  }
  private async mutate(change: (doc: GameDocument) => void) {
    const { version, revision, profiles, recentHookSelections } = this.state
    const document = structuredClone({ version, revision: revision + 1, profiles, recentHookSelections })
    change(document)
    await desktop('game:save', gameDocumentSchema.parse(document))
    Object.assign(this.state, document)
  }
  private find(id: string) {
    const game = this.state.profiles.find(item => item.id === id)
    if (!game) throw new Error('gameMissing')
    return game
  }
  private reset() {
    this.abort.abort()
    this.abort = new AbortController()
    this.translating = false
    this.messages = []
    this.latest = ''
    clearTimeout(this.flush)
  }
  private async stop() {
    this.reset()
    clearInterval(this.ticker)
    const { source, profiles, version, revision, recentHookSelections, hookAvailable, hookEncodingAvailable, recordRevision = 0 } = this.state
    this.state = { profiles, version, revision, recentHookSelections, hookAvailable, hookEncodingAvailable, status: 'idle', lines: [], recordRevision }
    if (source === 'ocr') await this.screen.command({ action: 'stop' })
    if (source === 'hook') await desktop('game:helper-stop')
    if (await desktop<boolean>('game:record-stop')) this.state.recordRevision = recordRevision + 1
    await desktop('screen:window', { role: 'game-overlay', action: 'close' })
    this.profile = this.target = this.translator = undefined
  }
  private async overlay() {
    const s = this.state
    if (s.discovery || s.source === 'ocr') return
    if (s.status !== 'running' || !s.lines.some(line => line.status !== 'translating')) {
      await desktop('screen:window', { role: 'game-overlay', action: 'hide' })
      return
    }
    const b = await desktop<Bounds>('screen:target', s.sourceId ?? '')
    if (s !== this.state) return
    if (this.target?.identity && this.target.identity !== b.identity) throw new Error('targetChanged')
    this.target = b
    const width = Math.round(Math.min(900 * b.display.scale, b.width * .85))
    const height = Math.round(Math.min(220 * b.display.scale, b.height, Math.max(120 * b.display.scale, b.height * .3)))
    const bounds = { x: Math.round(b.x + (b.width - width) / 2), y: Math.round(b.y + b.height - height - Math.min(32, b.height * .05)), width, height }
    await desktop('screen:window', { role: 'game-overlay', action: b.focused && !b.minimized ? 'show' : 'hide', bounds, sessionId: s.sessionId })
  }
  private enqueue(text: string) {
    const value = text.trim().slice(0, this.limit)
    if (this.state.status !== 'running' || !value || value === this.latest || this.state.discovery) return
    this.latest = value
    clearTimeout(this.flush)
    this.flush = setTimeout(() => {
      if (this.messages.length >= 64) { this.messages.shift(); this.state.hookDropped = (this.state.hookDropped ?? 0) + 1 }
      this.messages.push(value)
      void this.drain().catch(console.error)
    }, this.state.source === 'clipboard' ? 0 : this.interval)
  }
  private async drain() {
    if (this.translating || !this.translator) return
    const signal = this.abort.signal, s = this.state
    this.translating = true
    try {
      while (this.messages.length && !signal.aborted) {
        const line: GameSnapshot['lines'][number] = { id: uuid(), text: this.messages.shift()!, status: 'translating' }
        s.lines = [...s.lines.slice(-199), line]
        s.hookQueued = this.messages.length
        await this.publish()
        try {
          line.translation = await this.translator.infer(line.text, signal)
          if (signal.aborted) return
          line.status = 'ready'
          if (s.error === 'translationFailed') s.failure = s.error = undefined
        } catch (error) {
          if (signal.aborted) return
          line.status = 'error'
          if (s.error !== 'translationFailed' && translationUnavailable(error)) {
            s.error = 'translationFailed'
            s.failure = normalizeThrownError(error)
          }
        }
        if (!signal.aborted) { await this.publish(); await this.overlay() }
      }
    } finally { if (!signal.aborted) this.translating = false }
  }
  private async subtitle(event: GameHookEvent) {
    const s = this.state, threads = s.threads ??= []
    if (event.type === 'thread') {
      if (threads.some(t => t.id === event.id)) return
      const selected = !!s.selectedThreadIds?.includes(event.id) || !!this.profile?.hookRules?.some(rule => rule.code === event.code && rule.name === event.name)
      threads.push({ id: event.id, code: event.code, name: event.name, preview: '', embedSupported: event.embed, selected })
    } else if (event.type === 'remove') s.threads = threads.filter(t => t.id !== event.id)
    else if (event.type === 'text') {
      const thread = threads.find(t => t.id === event.id)
      if (thread) {
        thread.preview = event.text.slice(-1024)
        if (thread.selected) this.enqueue(event.text)
      }
    } else if (event.type === 'embedRequest') {
      const p = this.profile
      if (s.status === 'running' && s.embedThreadId === event.id && p && p.embedStyle?.mode !== 'original' && !p.embedStyle?.clear) {
        const service = await translation(this.invoke, screenConfigSchema.parse(p), p.id, 'embedded')
        const result = await service.infer(event.text, this.abort.signal)
        const width = p.embedStyle?.lineLength
        const text = width ? result.split('\n').map(line => Array.from({ length: Math.ceil([...line].length / width) },
          (_, i) => [...line].slice(i * width, (i + 1) * width).join('')).join('\n')).join('\n') : result
        if (this.state === s) await desktop('game:helper-command', { action: 'reply', sessionId: s.sessionId, token: event.token, text })
      }
      return
    } else if (event.type === 'candidate') s.candidates = [...new Set([...(s.candidates ?? []), event.code])].slice(-100)
    else if (event.type === 'searchDone') s.searching = false
    else if (event.type === 'inserted' && event.code.split('@')[1]?.includes(':') && this.profile?.id !== identity) {
      await this.mutate(doc => {
        const game = doc.profiles.find(item => item.id === this.profile?.id)
        if (game) game.hookCodes = [...new Set([...(game.hookCodes ?? []), event.code])].slice(-32)
      })
    } else if (event.type === 'error' || event.type === 'disconnected' || event.type === 'insertFailed') {
      s.error = event.type === 'error' ? event.code : event.type === 'disconnected' ? 'targetUnavailable' : 'invalidHook'
      s.failure = normalizeThrownError({ code: s.error })
      if (event.type === 'disconnected') { s.status = 'error'; clearInterval(this.ticker); await this.overlay() }
    }
    await this.publish()
  }
  private async connect(profile: GameProfile, sourceId?: string, discovery = false, hookCodePage?: string) {
    await this.stop()
    const source = profile.source === 'auto' ? this.state.hookAvailable ? 'hook' : 'ocr' : profile.source
    const sessionId = uuid()
    Object.assign(this.state, { source, sourceId: source === 'clipboard' ? undefined : sourceId, activeGameId: profile.id,
      status: 'running', sessionId, discovery, threads: [] })
    this.profile = profile
    if (!discovery) {
      await this.mutate(doc => {
        const saved = doc.profiles.find(p => p.id === profile.id)
        if (saved) saved.lastOpenedAt = new Date().toISOString()
      })
      await desktop('game:record-start', profile.id)
    }
    if (source === 'ocr') {
      this.ocr(await this.screen.game(profile.id, screenConfigSchema.parse({ ...profile, sourceId, captureMode: 'window' }), false, true))
      return
    }
    if (!discovery) this.translator = await translation(this.invoke, screenConfigSchema.parse(profile), profile.id, source === 'hook' ? 'hook' : 'text')
    if (source === 'hook') {
      await desktop('game:helper-start', { sessionId, sourceId, executable: profile.executable, hookCodePage })
      for (const code of profile.hookCodes ?? []) await desktop('game:helper-command', { sessionId, action: 'insertHook', code })
    }
    this.ticker = setInterval(() => {
      if (this.state.sessionId !== sessionId || this.state.status !== 'running') return
      if (source === 'clipboard') void desktop<string>('game:clipboard').then(value => { if (this.state.sessionId === sessionId) this.enqueue(value) })
      if (this.state.lines.length) void this.overlay().catch(() => this.command({ action: 'stop' }))
    }, source === 'clipboard' ? 150 : 350)
  }
  command(raw: unknown) {
    const result = this.queue.then(() => this.apply(raw))
    this.queue = result.then(() => {}, () => {})
    return result
  }
  private async apply(raw: unknown) {
    const cmd = gameCommandSchema.parse(raw)
    const s = this.state
    if ('sessionId' in cmd && (cmd.sessionId !== s.sessionId || s.source !== 'hook')) throw new Error('staleSession')
    if ('expectedRevision' in cmd && cmd.expectedRevision !== s.revision) throw new Error('revisionConflict')
    try {
      switch (cmd.action) {
        case 'add': {
          const file = await desktop<{ name: string; executable: string } | null>('game:choose')
          if (file) await this.mutate(doc => {
            if (doc.profiles.some(p => p.executable?.toLowerCase() === file.executable.toLowerCase())) throw new Error('gameExists')
            doc.profiles.push(gameProfileSchema.parse({ ...file, id: uuid() }))
          })
          break
        }
        case 'saveProfile':
          this.find(cmd.profile.id)
          await this.mutate(doc => { doc.profiles = doc.profiles.map(p => p.id === cmd.profile.id ? cmd.profile : p) })
          break
        case 'deleteProfile':
          if (s.activeGameId === cmd.id && s.status !== 'idle' && s.status !== 'error') throw new Error('revisionConflict')
          await this.mutate(doc => { doc.profiles = doc.profiles.filter(p => p.id !== cmd.id) })
          break
        case 'launch': await desktop('game:launch', cmd.id); break
        case 'connect': await this.connect(this.find(cmd.id), cmd.sourceId); break
        case 'openHook':
          this.interval = cmd.hookDelay
          this.limit = cmd.hookMaxLength
          await this.connect(gameProfileSchema.parse({ id: identity, name: 'Game', source: 'hook', sourceLanguage: cmd.sourceLanguage,
            targetLanguage: cmd.targetLanguage }), cmd.sourceId, true, cmd.hookCodePage)
          break
        case 'startHook':
          if (!s.threads?.some(t => t.selected)) throw new Error('threadUnavailable')
          this.translator = await translation(this.invoke, screenConfigSchema.parse(this.profile), 'translation', 'hook')
          s.discovery = false
          break
        case 'selectThreads':
          s.selectedThreadIds = cmd.ids
          for (const thread of s.threads ?? []) thread.selected = cmd.ids.includes(thread.id)
          if (this.profile?.id !== identity) await this.mutate(doc => {
            const game = doc.profiles.find(p => p.id === s.activeGameId)
            if (game) game.hookRules = s.threads?.filter(t => t.selected).map(t => ({ code: t.code, name: t.name, context: t.id.split(':').at(-1)!.slice(-12) }))
          })
          break
        case 'searchHook':
        case 'cancelSearch':
        case 'embedHook':
        case 'insertHook':
          await desktop('game:helper-command', { ...cmd, style: this.profile?.embedStyle, wait: this.profile?.embedWaitMs })
          if (cmd.action === 'searchHook') { s.searching = true; s.candidates = [] }
          if (cmd.action === 'cancelSearch') s.searching = false
          if (cmd.action === 'embedHook') s.embedThreadId = cmd.id || undefined
          break
        case 'startOcr':
        case 'editOcr':
          await this.stop()
          Object.assign(this.state, { source: 'ocr', activeGameId: 'translation' })
          this.ocr(await this.screen.game('translation', cmd.config, cmd.action === 'editOcr', cmd.action === 'startOcr' || cmd.startAfterConfirm))
          break
        case 'readOcrOnce': this.ocr(await this.screen.command({ action: 'readOnce' })); break
        case 'pause':
        case 'resume':
          if (s.source === 'ocr') this.ocr(await this.screen.command(cmd))
          else { this.reset(); s.status = cmd.action === 'pause' ? 'paused' : 'running'; await this.overlay() }
          break
        case 'stop': await this.stop(); break
      }
    } catch (error) {
      if (['connect', 'openHook', 'startOcr', 'editOcr'].includes(cmd.action)) await this.stop()
      throw error
    }
    return this.publish()
  }
}
let controller: Promise<Game> | undefined
export async function gameInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  if (getCurrentWindow().label !== 'main' || channel.startsWith('game:offline-') || channel.startsWith('game:component-')) return desktop(channel, ...args)
  const game = await (controller ??= new Game(invoke).init())
  if (channel === 'game:snapshot') return game.state
  if (channel === 'game:command') return game.command(args[0])
  if (channel === 'game:unity-connect') {
    const config = unityConnectionSchema.parse(args[0])
    const result = await desktop(channel, config)
    unitySession?.abort()
    unitySession = undefined
    unity = config
    reader = undefined
    return result
  }
  if (channel === 'game:unity-control') {
    const cmd = unityControlSchema.parse(args[0])
    const next = cmd.action === 'start' && unity ? await translation(invoke, screenConfigSchema.parse(unity), 'translation') : reader
    const result = await desktop(channel, cmd)
    unitySession?.abort()
    reader = cmd.action === 'stop' ? undefined : next
    unitySession = reader && cmd.action !== 'pause' ? new AbortController() : undefined
    return result
  }
  if (['game:unity-prepare', 'game:unity-restore', 'game:inspect-unity-directory', 'game:unity-snapshot'].includes(channel)) {
    const path = unityPathSchema.parse(args[0])
    const result = await desktop(channel, path)
    if (channel === 'game:unity-restore' && unity?.path === path) {
      unitySession?.abort()
      unitySession = unity = reader = undefined
    }
    return result
  }
  return desktop(channel, ...args)
}
