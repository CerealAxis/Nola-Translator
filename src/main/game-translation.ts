import { createHash, randomUUID } from 'node:crypto'
import { readFile, mkdir, writeFile, rename, stat, open } from 'node:fs/promises'
import { basename, dirname, extname, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { clipboard, dialog, type BrowserWindow } from 'electron'
import { gameCommandSchema, gameDocumentSchema, gameProfileSchema, type GameCommand, type GameDocument, type GameSnapshot, type GameProfile } from '../shared/game-translation'
import { screenConfigSchema, screenTranslationModel, translationEntryIssue, type ScreenSnapshot } from '../shared/screen-translation'
import { resolveGlossaryTerms } from '../shared/glossary-match'
import { emptyGlossary, type GlossaryDocument } from '../shared/glossary'
import { emptyWordRules, protectTranslation, type WordRulesDocument } from '../shared/word-rules'
import type { AppSettings } from '../shared/settings'
import type { DirectModelRequest, DirectModelResult } from '../shared/agent-workspace'
import { bindingIsLocal, type ModelGatewaySnapshot } from '../shared/model-gateway'
import type { ScreenTranslation } from './screen-translation'
import type { FeatureActivity, FeatureLease } from './feature-activity'
import { GameHook, type GameHookEvent } from './game-hook'
import { GameSubtitleWindow } from './game-overlay'
import { diagnoseGameFailure } from './game-diagnostics'
import { windowProcessLabels } from './screen-target'

import type { MeetingStore } from './meeting-store'
import type { TextProcessing } from './text-processing'
import type { GameTextLine } from '../shared/game-translation'

async function validateGameExecutable(path: string) {
  if (process.platform === 'darwin') {
    if (extname(path).toLowerCase() !== '.app' || !(await stat(path)).isDirectory()) throw new Error('invalidExecutable')
  } else if (process.platform === 'linux') {
    const file = await stat(path)
    if (!file.isFile() || !(file.mode & 0o111)) throw new Error('invalidExecutable')
    const handle = await open(path, 'r')
    try {
      const magic = Buffer.alloc(4)
      await handle.read(magic, 0, magic.length, 0)
      if (magic.readUInt32BE() !== 0x7f454c46) throw new Error('invalidExecutable')
    } finally { await handle.close() }
  } else if (extname(path).toLowerCase() !== '.exe') throw new Error('invalidExecutable')
}

interface GameTranslationOptions {
  mainDir: string; configPath: string; screen: ScreenTranslation; settings(): AppSettings
  gatewaySnapshot(): Promise<Pick<ModelGatewaySnapshot, 'state' | 'availableModels'>>
  inferModel(request: DirectModelRequest, signal: AbortSignal): Promise<DirectModelResult>
  glossary?(): Promise<GlossaryDocument>; wordRules?(): Promise<WordRulesDocument>; publish(snapshot: GameSnapshot): void
  getMainWindow?(): BrowserWindow | null; activity?: FeatureActivity
  records?: MeetingStore
  textProcessing?: TextProcessing
  hookRoot?: string
}

function threadRule(thread: { id: string; code: string; name: string }) {
  const [, , ctx = '', sub = ''] = thread.id.split(':')
  return { code: thread.code, name: thread.name, context: `${ctx.slice(-4)}:${sub.slice(-4)}` }
}

const HOOK_QUEUE_LIMIT = 32

function preferenceKey(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }
function stableSelection(thread: { id: string; code: string; name: string }) {
  return thread.code.split('@')[1]?.includes(':') ? preferenceKey(threadRule(thread)) : undefined
}

export class GameTranslation {
  private document: GameDocument = { version: 1, revision: 0, profiles: [] }
  private state: Omit<GameSnapshot, keyof GameDocument> = { status: 'idle', lines: [], hookAvailable: false }
  private readonly ready: Promise<void>
  private writes = Promise.resolve()
  private epoch = 0
  private connection = 0
  private connectRequest = 0
  private disposed = false
  private pendingConnections = 0
  private recordRevision = 0
  private previewsChanged = false
  private abort = new AbortController()
  private timer?: ReturnType<typeof setInterval>
  private lastText = ''
  private pendingText?: string
  private readonly hookQueue: string[] = []
  private hookDropped = 0
  private drainingEpoch?: number
  private connecting = false
  private lease?: FeatureLease
  private readonly unsubscribe: () => void
  private readonly hook?: GameHook
  private readonly hookTexts = new Map<string, string>()
  private transientProfile?: GameProfile
  private transientTarget?: string
  private hookDelay = 150
  private hookMaxLength = 16000
  private selectedThreadIds?: string[]
  private targetFingerprint?: string
  private restoredRules?: string[]
  private record?: { failed: Set<string>; id: string; session: string; start: number; target: string; rows: Map<string, { signature: string; at: number; revision: number }> }
  private embedding?: symbol
  private inferences = new Map<string, Promise<DirectModelResult>>()
  private readonly embedCache = new Map<string, string>()
  private effectiveSignature = ''
  private readonly overlay: GameSubtitleWindow

  constructor(private readonly options: GameTranslationOptions) {
    this.overlay = new GameSubtitleWindow(options.mainDir, options.settings, () => this.loseTarget())
    this.hook = options.hookRoot ? new GameHook(options.hookRoot) : undefined
    this.ready = readFile(options.configPath, 'utf8').then(raw => { this.document = gameDocumentSchema.parse(JSON.parse(raw)) }).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }).then(async () => { this.state.hookAvailable = await this.hook?.available() ?? false })
    this.unsubscribe = options.screen.subscribe(snapshot => this.screenChanged(snapshot))
  }

  get busy(): boolean { return this.pendingConnections > 0 || this.state.status === 'running' || this.state.status === 'paused' }
  async snapshot(): Promise<GameSnapshot> { await this.ready; return this.currentSnapshot() }
  ownsOverlay(webContentsId: number): boolean { return this.overlay.owns(webContentsId) }
  async sources(includeProcessLabels = false) {
    const windows = (await this.options.screen.sources()).filter(source => source.kind === 'window')
    if (!includeProcessLabels) return windows
    const labels = await windowProcessLabels(windows.map(window => window.id))
    return windows.map(window => ({ ...window, processLabel: labels[window.id.split(':')[1]] }))
  }

  private recordFailure(operation: string, reason: string, cause?: unknown) {
    this.state.error = reason
    this.state.failure = diagnoseGameFailure(
      { source: this.state.source ?? 'hook', operation, sessionId: this.state.sessionId },
      reason, cause, this.state.failure,
    )
  }

  private loseTarget() {
    if (this.connecting) {
      this.state.status = 'error'
      this.state.error = 'targetUnavailable'
      return
    }
    this.recordFailure('target', 'targetUnavailable')
    const { activeGameId, failure } = this.state
    const lines = this.state.lines.filter(line => line.status !== 'translating')
    const cleanup = this.stop(), epoch = this.epoch
    void cleanup.finally(() => {
      if (epoch !== this.epoch) return
      this.state = { status: 'error', activeGameId, lines, error: 'targetUnavailable', failure, hookAvailable: this.state.hookAvailable }
      this.publish()
    }).catch(() => {})
  }

  private invalidateEmbedding(): void {
    this.embedding = undefined
    this.embedCache.clear()
    // Existing consumers can finish, but a new thread or glossary must start fresh inference.
    this.inferences = new Map()
  }

  async refreshGlossary(): Promise<void> {
    this.invalidateEmbedding()
    if (!this.lastText || !this.state.activeGameId || this.state.status !== 'running' || this.state.source === 'ocr') return
    const profile = this.profile(this.state.activeGameId), epoch = this.epoch
    const processing = this.options.textProcessing?.snapshot()
    const scene = this.transientProfile?.id === profile.id ? 'game:translation' : 'game:' + profile.id
    const selection = processing?.values['scene:' + scene] === true ? { mode: 'auto' as const } : undefined
    const match = resolveGlossaryTerms(await this.options.glossary?.() ?? emptyGlossary(), { text: this.lastText, targetLanguage: profile.targetLanguage,
      context: { scenario: 'game', projectId: profile.id }, selection: selection ?? profile.glossarySelection })
    const protection = protectTranslation(await this.options.wordRules?.() ?? emptyWordRules(), this.lastText, profile.sourceLanguage,
      { scenario: 'game', projectId: profile.id }, selection ?? profile.excludedSelection)
    const signature = (processing?.revision ?? 0) + ':' + match.signature + protection.signature
    if (epoch !== this.epoch || signature === this.effectiveSignature) return
    this.abort.abort(); this.abort = new AbortController(); ++this.epoch
    this.effectiveSignature = signature
    const interrupted = this.state.lines.find(line => line.status === 'translating')
    this.pendingText = this.transientProfile && this.hookQueue.length ? interrupted?.text : this.lastText
    this.state.lines = this.state.lines.filter(line => line.text !== this.pendingText && line.status !== 'translating')
    this.publish(); void this.drain()
  }

  async refreshWordRules(): Promise<void> { await this.refreshGlossary() }

  async checkTranslationModel(): Promise<void> {
    const gateway = await this.options.gatewaySnapshot()
    const settings = this.options.settings()
    const issue = translationEntryIssue(screenTranslationModel(screenConfigSchema.parse({}), settings), settings, gateway)
    if (issue) throw new Error(issue === 'translationModelMissing' ? 'translationModelNotReady' : issue)
  }

  async inferUnityText(text: string, sourceLanguage: string, targetLanguage: string, signal: AbortSignal): Promise<string> {
    if (typeof text !== 'string' || !text.trim() || text.length > 16000) throw new Error('invalidText')
    const direction = screenConfigSchema.parse({ sourceLanguage, targetLanguage })
    const profile = gameProfileSchema.parse({ id: '00000000-0000-4000-8000-000000000000', name: 'Unity', source: 'hook',
      sourceLanguage: direction.sourceLanguage, targetLanguage: direction.targetLanguage })
    return (await this.infer(text, profile, signal, false, true)).text
  }

  async command(raw: unknown): Promise<GameSnapshot> {
    await this.ready
    if (this.disposed) throw new Error('staleSession')
    const command = gameCommandSchema.parse(raw)
    if (command.action === 'add') {
      const parent = this.options.getMainWindow?.()
      const options: Electron.OpenDialogOptions = { properties: ['openFile'] }
      if (process.platform === 'win32') options.filters = [{ name: 'Windows executable', extensions: ['exe'] }]
      if (process.platform === 'darwin') options.filters = [{ name: 'macOS', extensions: ['app'] }]
      const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
      if (this.disposed) throw new Error('staleSession')
      if (!result.canceled && result.filePaths[0]) {
        const executable = result.filePaths[0]
        await validateGameExecutable(executable)
        await this.mutate(document => {
          if (document.profiles.some(profile => process.platform === 'linux' ? profile.executable === executable
            : profile.executable?.toLowerCase() === executable.toLowerCase())) throw new Error('gameExists')
          document.profiles.push(gameProfileSchema.parse({ id: randomUUID(), name: basename(executable, extname(executable)).slice(0, 80), executable }))
        })
      }
    } else if (command.action === 'saveProfile') {
      await this.mutate(document => {
        if (document.revision !== command.expectedRevision) throw new Error('revisionConflict')
        const index = document.profiles.findIndex(profile => profile.id === command.profile.id)
        if (index < 0) throw new Error('gameNotFound')
        if (document.profiles[index].executable !== command.profile.executable) throw new Error('invalidExecutable')
        const { hookRules, hookCodes } = document.profiles[index]
        const retainedCodes = hookCodes?.filter(code => command.profile.hookCodes?.includes(code))
        document.profiles[index] = { ...command.profile, hookRules, hookCodes: retainedCodes }
      })
      if (this.state.activeGameId === command.profile.id) await this.stop()
    } else if (command.action === 'deleteProfile') {
      await this.mutate(document => {
        if (document.revision !== command.expectedRevision) throw new Error('revisionConflict')
        document.profiles = document.profiles.filter(profile => profile.id !== command.id)
      })
      if (this.state.activeGameId === command.id) await this.stop()
    } else if (command.action === 'selectThreads') {
      if (command.sessionId !== this.state.sessionId || this.state.source !== 'hook') throw new Error('staleSession')
      if (command.ids.some(id => !this.state.threads?.some(thread => thread.id === id))) throw new Error('threadUnavailable')
      const ids = [...new Set(command.ids)]
      const selected = ids.map(id => this.state.threads!.find(item => item.id === id)!)
      const rules = selected.filter(item => item.code.split('@')[1]?.includes(':')).map(threadRule)
      const gameId = this.state.activeGameId
      if (!this.transientProfile) await this.mutate(doc => { const game = doc.profiles.find(item => item.id === gameId); if (game) game.hookRules = rules })
      else if (this.targetFingerprint) {
        const target = this.targetFingerprint
        const keys = [...new Set(selected.map(stableSelection).filter((key): key is string => !!key))]
        const previous = this.document.recentHookSelections?.find(item => item.target === target)
        if (JSON.stringify(previous?.rules ?? []) !== JSON.stringify(keys)) await this.mutate(doc => {
          const recent = (doc.recentHookSelections ?? []).filter(item => item.target !== target)
          if (keys.length) recent.push({ target, rules: keys })
          doc.recentHookSelections = recent.slice(-32)
        })
      }
      if (this.state.sessionId !== command.sessionId) return this.snapshot()
      this.abort.abort(); this.abort = new AbortController(); ++this.epoch; this.pendingText = undefined; this.hookTexts.clear()
      this.hookQueue.length = 0
      this.lastText = ''
      this.restoredRules = undefined
      this.selectedThreadIds = ids
      this.overlay.clearCurrent(); this.invalidateEmbedding()
      this.state.threads = this.state.threads?.map(thread => ({ ...thread, selected: command.ids.includes(thread.id) }))
      this.state.lines = this.state.lines.filter(line => line.status !== 'translating'); this.publish()
    } else if (command.action === 'searchHook' || command.action === 'cancelSearch' || command.action === 'embedHook') {
      if (!this.state.activeGameId || command.sessionId !== this.state.sessionId || this.state.source !== 'hook' || !this.hook) throw new Error('staleSession')
      if (command.action === 'searchHook') {
        if (this.state.searching) throw new Error('invalidHook')
        this.hook.search(command.text, command.seconds); this.state.searching = true; this.state.candidates = []
      } else if (command.action === 'cancelSearch') this.hook.cancelSearch()
      else {
        if (command.id && !this.state.threads?.some(item => item.id === command.id && item.embedSupported)) throw new Error('threadUnavailable')
        this.hook.enableEmbed(command.id, this.profile(this.state.activeGameId).embedWaitMs ?? 500, this.profile(this.state.activeGameId).embedStyle)
        this.invalidateEmbedding()
        this.state.embedThreadId = command.id || undefined
      }
      this.publish()
    } else if (command.action === 'insertHook') {
      if (command.sessionId !== this.state.sessionId || this.state.source !== 'hook') throw new Error('staleSession')
      const code = await this.hook?.insert(command.code)
      const id = this.state.activeGameId
      // Raw process addresses expire on restart. Only replay module-relative or JIT codes.
      if (code?.split('@')[1]?.includes(':') && command.sessionId === this.state.sessionId) {
        await this.mutate(doc => { const item = doc.profiles.find(game => game.id === id); if (item) item.hookCodes = [...new Set([...(item.hookCodes ?? []), code])].slice(-32) })
      }
    } else if (command.action === 'openHook') {
      this.pendingConnections++
      try { await this.openHook(command) }
      finally { this.pendingConnections-- }
    } else if (command.action === 'startHook') {
      if (command.sessionId !== this.state.sessionId || this.state.source !== 'hook' || this.state.status !== 'running' || !this.state.discovery) throw new Error('staleSession')
      if (!this.state.threads?.some(thread => thread.selected)) throw new Error('threadUnavailable')
      await this.checkTranslationModel()
      if (command.sessionId !== this.state.sessionId || this.state.status !== 'running' || !this.state.discovery) throw new Error('staleSession')
      this.hookTexts.clear(); this.lastText = ''
      this.state.discovery = false
      this.overlay.begin(this.state.sessionId!, this.transientTarget)
      this.publish()
    } else if (command.action === 'startOcr' || command.action === 'editOcr') {
      this.pendingConnections++
      try { await this.openOcr(command) }
      finally { this.pendingConnections-- }
    } else if (command.action === 'readOcrOnce') {
      if (this.state.source !== 'ocr' || !this.state.activeGameId) throw new Error('staleSession')
      await this.options.screen.readOnce()
    } else if (command.action === 'connect') {
      this.pendingConnections++
      try { await this.connect(command.id, command.sourceId) }
      finally { this.pendingConnections-- }
    } else if (command.action === 'launch') {
      const profile = this.profile(command.id)
      if (!profile.executable) throw new Error('invalidExecutable')
      const executable = profile.executable
      await validateGameExecutable(executable)
      await new Promise<void>((resolve, reject) => {
        const mac = process.platform === 'darwin'
        const child = spawn(mac ? '/usr/bin/open' : executable, mac ? [executable] : [],
          { cwd: dirname(executable), detached: true, stdio: 'ignore', shell: false })
        child.once('error', reject); child.once('spawn', () => { child.unref(); resolve() })
      })
    } else if (command.action === 'pause') {
      if (this.state.embedThreadId) { this.hook?.enableEmbed('', 0); this.invalidateEmbedding() }
      this.overlay.clearCurrent()
      this.abort.abort(); this.abort = new AbortController(); ++this.epoch; this.pendingText = undefined
      this.hookQueue.length = 0
      this.hookTexts.clear()
      this.state.lines = this.state.lines.filter(line => line.status !== 'translating')
      if (this.state.source === 'ocr') await this.options.screen.pause()
      this.state.status = 'paused'; this.publish()
    } else if (command.action === 'resume') {
      if (this.state.embedThreadId && this.state.activeGameId) this.hook?.enableEmbed(this.state.embedThreadId, this.profile(this.state.activeGameId).embedWaitMs ?? 500, this.profile(this.state.activeGameId).embedStyle)
      if (this.state.source === 'ocr') await this.options.screen.resume()
      if (this.state.activeGameId) { this.state.status = 'running'; this.lastText = ''; this.publish() }
    } else await this.stop()
    return this.snapshot()
  }

  private profile(id: string): GameProfile {
    const profile = this.transientProfile?.id === id ? this.transientProfile : this.document.profiles.find(item => item.id === id)
    if (!profile) throw new Error('gameNotFound')
    return profile
  }

  private async openHook(command: Extract<GameCommand, { action: 'openHook' }>): Promise<void> {
    const requested = ++this.connectRequest
    if (!this.state.hookAvailable || !this.hook) throw new Error('hookUnavailable')
    const source = (await this.sources()).find(source => source.id === command.sourceId)
    if (!source) throw new Error('targetUnavailable')
    if (requested !== this.connectRequest || this.disposed) return
    const stopping = this.stop(), epoch = this.epoch, connection = this.connection
    await stopping
    if (epoch !== this.epoch || connection !== this.connection || this.disposed) return
    const profile = gameProfileSchema.parse({ id: randomUUID(), name: 'Game', source: 'hook',
      sourceLanguage: command.sourceLanguage, targetLanguage: command.targetLanguage })
    this.transientProfile = profile
    this.transientTarget = command.sourceId
    this.hookDelay = command.hookDelay
    this.hookMaxLength = command.hookMaxLength
    this.state = { status: 'running', discovery: true, source: 'hook', sourceId: command.sourceId, activeGameId: profile.id,
      sessionId: randomUUID(), lines: [], threads: [], hookAvailable: this.state.hookAvailable }
    this.connecting = true
    try {
      this.lease = this.options.activity?.acquire('game-translation', () => this.stop())
      const executable = await this.hook.start(command.sourceId, undefined, event => { if (connection === this.connection) this.hookChanged(event) }, command.hookCodePage)
      const file = executable && source.name ? await stat(executable, { bigint: true }).catch(() => undefined) : undefined
      if (connection !== this.connection || epoch !== this.epoch) return
      if (this.state.status === 'error') throw new Error(this.state.error ?? 'targetUnavailable')
      if (executable && file?.isFile()) {
        this.targetFingerprint = preferenceKey([resolve(executable).toLowerCase(), file.size.toString(), file.mtimeNs.toString(), source.name])
        this.restoredRules = this.document.recentHookSelections?.find(item => item.target === this.targetFingerprint)?.rules
        this.restoreThreadSelection()
      }
      this.lease?.running()
      this.timer = setInterval(() => this.flushHook(), Math.max(15, command.hookDelay))
      this.publish()
    } catch (error) {
      if (connection !== this.connection) return
      await this.stop()
      throw error
    } finally { this.connecting = false }
  }

  private async openOcr(command: Extract<GameCommand, { action: 'startOcr' | 'editOcr' }>): Promise<void> {
    const stopping = this.stop(), epoch = this.epoch, connection = this.connection
    await stopping
    if (epoch !== this.epoch || connection !== this.connection || this.disposed) return
    const gameId = 'translation'
    this.state = { status: 'idle', source: 'ocr', activeGameId: gameId, lines: [], hookAvailable: this.state.hookAvailable }
    this.connecting = true
    try {
      if (command.action === 'editOcr' || command.config.captureMode === 'regions' && (!command.config.regions.length || command.config.reviewRequired)) {
        await this.options.screen.editForGame(gameId, command.config, command.action === 'startOcr' || command.startAfterConfirm)
      } else await this.options.screen.startForGame(gameId, command.config)
    } catch (error) {
      if (connection === this.connection) await this.stop()
      throw error
    } finally { this.connecting = false }
    if (connection === this.connection) this.screenChanged(this.options.screen.snapshot())
  }

  private async connect(id: string, sourceId?: string): Promise<void> {
    let profile = this.profile(id)
    const requested = ++this.connectRequest
    if (profile.source === 'hook' && !this.state.hookAvailable) throw new Error('hookUnavailable')
    if (profile.source === 'clipboard' || this.state.hookAvailable && (profile.source === 'hook' || profile.source === 'auto')) await this.checkTranslationModel()
    if (profile.source !== 'clipboard' && !(await this.sources()).some(source => source.id === sourceId)) throw new Error('targetUnavailable')
    if (requested !== this.connectRequest || this.disposed) return
    const stopping = this.stop(), epoch = this.epoch, connection = this.connection
    await stopping
    if (epoch !== this.epoch || connection !== this.connection) return
    profile = this.profile(id)
    this.state = { status: 'running', lines: [], threads: [], sessionId: randomUUID(), hookAvailable: this.state.hookAvailable, activeGameId: id,
      sourceId: profile.source === 'clipboard' ? undefined : sourceId,
      source: profile.source === 'clipboard' ? 'clipboard' : this.state.hookAvailable && (profile.source === 'hook' || profile.source === 'auto') ? 'hook' : 'ocr' }
    await this.mutate(document => { const item = document.profiles.find(item => item.id === id); if (!item) throw new Error('gameNotFound'); item.lastOpenedAt = new Date().toISOString() })
    if (epoch !== this.epoch) return
    if (this.options.records) {
      const session = this.state.sessionId!
      const meta = await this.options.records.begin({ game: profile, sourceLanguage: profile.sourceLanguage, targetLanguage: profile.targetLanguage, recordAudio: false }).catch(() => {
        if (connection === this.connection) { this.state.status = 'error'; this.state.error = 'recordWriteFailed'; this.publish() }
        throw new Error('recordWriteFailed')
      })
      if (connection !== this.connection) { await this.options.records.abandon(meta.meetingId); return }
      this.options.records.attach(meta.meetingId, session)
      this.record = { failed: new Set(), id: meta.meetingId, session, start: meta.startedAtMs, target: profile.targetLanguage, rows: new Map() }
    }
    if (this.state.source === 'hook') {
      this.connecting = true
      try { await this.hook!.start(sourceId!, profile.executable, event => { if (connection === this.connection) this.hookChanged(event) }) }
      catch (error) {
        if (connection !== this.connection) return
        await this.hook?.stop()
        if (epoch !== this.epoch) return
        if (profile.source !== 'auto' || error instanceof Error && error.message === 'targetMismatch') {
          await this.closeRecord()
          if (connection !== this.connection) return
          this.state.status = 'error'
          this.recordFailure('connect', error instanceof Error ? error.message : 'hookUnavailable', error)
          this.publish()
          return
        }
        this.state.source = 'ocr'; this.state.error = undefined; this.state.failure = undefined
      }
      finally { this.connecting = false }
      if (epoch !== this.epoch) return
    }
    if (this.state.source === 'ocr') {
      this.connecting = true
      try { await this.options.screen.startForGame(id, screenConfigSchema.parse({ ...profile, captureMode: 'window', sourceId })) }
      finally { this.connecting = false }
      this.screenChanged(this.options.screen.snapshot())
    } else {
      this.lease = this.options.activity?.acquire('game-translation', () => this.stop())
      this.lease?.running()
      this.overlay.begin(this.state.sessionId!, this.state.source === 'hook' ? sourceId : undefined)
      this.lastText = ''
      this.timer = setInterval(() => this.state.source === 'clipboard' ? this.readClipboard() : this.flushHook(), 150)
      if (this.state.source === 'clipboard') this.readClipboard()
    }
    this.publish()
  }

  private readClipboard(): void {
    if (this.state.status !== 'running' || this.state.source !== 'clipboard') return
    const text = clipboard.readText().trim()
    if (!text || text === this.lastText) return
    this.overlay.clearCurrent()
    this.lastText = text
    if (text.length > 16000) { this.recordFailure('read', 'textTooLong'); this.publish(); return }
    this.pendingText = text
    void this.drain()
  }

  private hookChanged(event: GameHookEvent): void {
    if (this.state.source !== 'hook') return
    const threads = this.state.threads ?? []
    if (event.type === 'connected') {
      const sessionId = this.state.sessionId
      const profile = this.state.activeGameId ? this.profile(this.state.activeGameId) : undefined
      const codes = profile?.executable ? profile.hookCodes : []
      void (async () => {
        for (const code of codes ?? []) {
          if (sessionId !== this.state.sessionId) return
          try { await this.hook?.insert(code) }
          catch (error) { if (sessionId === this.state.sessionId) { this.recordFailure('restoreHook', 'invalidHook', error); this.publish() } }
        }
      })()
    } else if (event.type === 'candidate') {
      if (this.state.searching && (this.state.candidates?.length ?? 0) < 64) this.state.candidates = [...this.state.candidates ?? [], event.code]
    } else if (event.type === 'searchDone') this.state.searching = false
    else if (event.type === 'embedRequest') { void this.embedTranslation(event); return }
    else if (event.type === 'inserted') return
    else if (event.type === 'thread') {
      if (threads.some(thread => thread.id === event.id)) return
      if (threads.length >= 256) { this.recordFailure('discover', 'hookThreadLimit'); this.publish(); return }
      const rule = threadRule(event)
      const selected = !!this.state.activeGameId && threads.filter(item => item.selected).length < 8 &&
        !!this.profile(this.state.activeGameId).executable && !!this.profile(this.state.activeGameId).hookRules?.some(saved => saved.code === rule.code && saved.name === rule.name && saved.context === rule.context)
      this.state.threads = [...threads, { id: event.id, name: event.name, code: event.code, preview: '', selected, embedSupported: event.embed }]
      this.restoreThreadSelection()
    } else if (event.type === 'text') {
      const thread = threads.find(thread => thread.id === event.id)
      if (!thread) return
      thread.preview = event.text; this.previewsChanged = true
      if (thread.selected && this.state.status === 'running' && !this.state.discovery && Array.from(event.text).length <= this.hookMaxLength) this.hookTexts.set(thread.id, event.text)
      return
    } else if (event.type === 'remove') {
      if (this.state.embedThreadId === event.id) { this.state.embedThreadId = undefined; this.invalidateEmbedding() }
      this.state.threads = threads.filter(thread => thread.id !== event.id); this.hookTexts.delete(event.id)
      this.selectedThreadIds = this.selectedThreadIds?.filter(id => id !== event.id)
      this.restoreThreadSelection()
    } else if (event.type === 'error') {
      if (this.connecting) return
      this.recordFailure('hook', event.code)
    } else if (event.type === 'disconnected') { this.loseTarget(); return }
    this.publish()
  }

  private restoreThreadSelection(): void {
    if (!this.restoredRules || !this.state.threads) return
    const candidates = this.state.threads.map(thread => ({ thread, key: stableSelection(thread) }))
    this.selectedThreadIds = this.restoredRules.flatMap(key => {
      const matching = candidates.filter(candidate => candidate.key === key)
      return matching.length === 1 ? [matching[0].thread.id] : []
    })
    for (const { thread } of candidates) thread.selected = this.selectedThreadIds.includes(thread.id)
  }

  private flushHook(): void {
    if (this.previewsChanged) { this.previewsChanged = false; this.publish() }
    if (this.state.status !== 'running' || this.state.discovery || !this.hookTexts.size) return
    const ids = this.selectedThreadIds ?? this.state.threads?.filter(thread => thread.selected).map(thread => thread.id) ?? []
    const text = ids.map(id => this.hookTexts.get(id)).filter(Boolean).join('\n')
    this.hookTexts.clear()
    if (!text || text === this.lastText) return
    this.lastText = text
    if (this.transientProfile) {
      if (this.hookQueue.length >= HOOK_QUEUE_LIMIT) {
        this.hookDropped++
        this.publish()
        return
      }
      this.hookQueue.push(text)
      if (this.drainingEpoch === this.epoch) this.publish()
    } else this.pendingText = text
    this.overlay.clearCurrent()
    void this.drain()
  }

  private translate(text: string, profile: GameProfile, signal: AbortSignal, embedded = false) {
    const scene = this.transientProfile?.id === profile.id ? 'game:translation' : 'game:' + profile.id
    const separate = embedded && this.options.textProcessing?.separatesEmbedded(scene, screenTranslationModel(screenConfigSchema.parse({}), this.options.settings())) === true
    const key = JSON.stringify([this.epoch, separate, text])
    const inferences = this.inferences
    const existing = inferences.get(key)
    if (existing) return existing
    const pending = this.infer(text, profile, signal, separate).finally(() => inferences.delete(key))
    inferences.set(key, pending)
    return pending
  }

  private async infer(text: string, profile: GameProfile, signal: AbortSignal, embedded: boolean, independent = false) {
    const processing = this.options.textProcessing
    const scene = independent || this.transientProfile?.id === profile.id ? 'game:translation' : 'game:' + profile.id
    const model = screenTranslationModel(screenConfigSchema.parse({}), this.options.settings())
    const prepared = await processing?.prepare(scene, {
      model, text, source: profile.sourceLanguage, target: profile.targetLanguage,
      kind: embedded ? 'embedded' : !independent && this.state.source === 'hook' ? 'hook' : 'text',
    }, signal)
    if (prepared?.skip) return { text: prepared.text || text }
    if (!model) throw new Error('translationModelNotReady')
    const inferences = this.inferences
    const input = prepared?.text ?? text
    const library = await this.options.glossary?.() ?? emptyGlossary()
    const words = await this.options.wordRules?.() ?? emptyWordRules()
    const protection = protectTranslation(prepared?.protect === false ? emptyWordRules() : words, input, profile.sourceLanguage,
      { scenario: 'game', projectId: profile.id }, prepared?.selection ?? profile.excludedSelection)
    const glossary = resolveGlossaryTerms(prepared?.glossary === false ? emptyGlossary() : library, { text: protection.matchText, targetLanguage: profile.targetLanguage,
      context: { scenario: 'game', projectId: profile.id }, selection: prepared?.selection ?? profile.glossarySelection })
    signal.throwIfAborted()
    if (!independent && !embedded && inferences === this.inferences && text === this.lastText) {
      const originalGlossary = resolveGlossaryTerms(library, { text, targetLanguage: profile.targetLanguage,
        context: { scenario: 'game', projectId: profile.id }, selection: prepared?.selection ?? profile.glossarySelection })
      const originalProtection = protectTranslation(words, text, profile.sourceLanguage, { scenario: 'game', projectId: profile.id },
        prepared?.selection ?? profile.excludedSelection)
      this.effectiveSignature = (processing?.snapshot().revision ?? 0) + ':' + originalGlossary.signature + originalProtection.signature
    }
    const inferenceSignal = bindingIsLocal(model) ? signal : AbortSignal.any([signal, AbortSignal.timeout(25_000)])
    const result = await this.options.inferModel({ id: randomUUID(), kind: 'mt', model, text: protection.text, source: profile.sourceLanguage, target: profile.targetLanguage,
      taskMode: 'realtime', glossary: glossary.terms }, inferenceSignal)
    const output = protection.restore(result.text)
    return { ...result, text: prepared ? await prepared.finish(output) : output }
  }

  private async embedTranslation(event: Extract<GameHookEvent, { type: 'embedRequest' }>): Promise<void> {
    if (this.state.status !== 'running' || event.id !== this.state.embedThreadId || !this.state.activeGameId) return
    const cached = this.embedCache.get(event.text)
    if (cached) { this.hook?.reply(event.token, cached); return }
    const profile = this.profile(this.state.activeGameId), epoch = this.epoch
    if (this.embedding || profile.embedWaitMs === 0 || profile.embedStyle?.mode === 'original' || profile.embedStyle?.clear) return
    const job = Symbol(); this.embedding = job
    try {
      const result = await this.translate(event.text, profile, this.abort.signal, true)
      if (this.embedding !== job || epoch !== this.epoch || event.id !== this.state.embedThreadId || !result.text.trim() || result.text.length >= 1000) return
      if (this.embedCache.size >= 256) this.embedCache.delete(this.embedCache.keys().next().value!)
      const width = profile.embedStyle?.lineLength
      const translated = width ? result.text.split('\n').map(line => {
        const chars = [...line], lines = []
        for (let offset = 0; offset < chars.length; offset += width) lines.push(chars.slice(offset, offset + width).join(''))
        return lines.join('\n')
      }).join('\n') : result.text
      this.embedCache.set(event.text, translated)
      this.hook?.reply(event.token, translated)
    } catch { /* The target resumes with its original text on timeout. */ }
    finally { if (this.embedding === job) this.embedding = undefined }
  }

  private async drain(): Promise<void> {
    if (this.drainingEpoch === this.epoch || !this.state.activeGameId) return
    const text = this.pendingText ?? this.hookQueue.shift()
    if (!text) return
    this.drainingEpoch = this.epoch
    this.pendingText = undefined
    const epoch = this.epoch, signal = this.abort.signal, profile = this.profile(this.state.activeGameId)
    const line = { id: randomUUID(), text, status: 'translating' as const }
    this.state.lines = [...this.state.lines.slice(-199), line]; this.publish()
    try {
      const result = await this.translate(text, profile, signal)
      if (epoch !== this.epoch || signal.aborted) return
      if (!result.text.trim()) throw new Error('translationFailed')
      this.state.lines = this.state.lines.map(item => item.id === line.id ? { ...item, translation: result.text, status: 'ready' } : item)
      this.persistLines(this.state.lines.filter(item => item.id === line.id))
      this.state.error = undefined
      this.state.failure = undefined
    } catch (error) {
      if (epoch !== this.epoch || signal.aborted) return
      this.state.lines = this.state.lines.map(item => item.id === line.id ? { ...item, status: 'error' } : item)
      this.persistLines(this.state.lines.filter(item => item.id === line.id))
      this.recordFailure('translate', error instanceof Error && ['translationModelNotReady', 'gatewayNotReady'].includes(error.message)
        ? error.message : 'translationFailed', error)
    } finally {
      if (this.drainingEpoch === epoch) {
        this.drainingEpoch = undefined
        if (epoch === this.epoch) this.publish()
        if (this.state.status === 'running') void this.drain()
      }
    }
  }

  private screenChanged(snapshot: ScreenSnapshot): void {
    if (this.connecting || !this.state.activeGameId || this.state.source !== 'ocr') return
    if (snapshot.gameId !== this.state.activeGameId) {
      void this.closeRecord()
      this.state = { status: snapshot.status === 'error' ? 'error' : 'idle',
        activeGameId: snapshot.status === 'error' ? this.state.activeGameId : undefined,
        lines: snapshot.status === 'error' ? this.state.lines.filter(line => line.status !== 'translating') : [], error: snapshot.error,
        failure: snapshot.failure,
        screen: snapshot.status === 'error' ? snapshot : undefined, hookAvailable: this.state.hookAvailable }
      this.publish()
      return
    }
    this.state.status = snapshot.status === 'error' ? 'error' : snapshot.status === 'paused' ? 'paused' : snapshot.status === 'ready' ? 'idle' : 'running'
    this.state.screen = snapshot
    this.state.sourceId = snapshot.config.captureMode === 'window' ? snapshot.config.sourceId : undefined
    this.state.error = snapshot.error
    this.state.failure = snapshot.failure
    this.state.lines = snapshot.blocks.map(block => ({ id: block.id, text: block.text, translation: block.translation,
      status: block.status === 'ready' ? 'ready' : block.status === 'error' ? 'error' : 'translating' }))
    this.persistLines(this.state.lines.map((line, index) => ({ ...line, id: `${line.id}:${snapshot.blocks[index].revision}` })))
    this.publish()
  }

  private persistLines(lines: GameTextLine[]): void {
    const record = this.record, store = this.options.records
    if (!record || !store) return
    for (const line of lines) {
      if (line.status === 'translating') continue
      const signature = JSON.stringify([line.text, line.translation])
      const previous = record.rows.get(line.id)
      if (signature === previous?.signature) continue
      const row = { signature, at: previous?.at ?? Date.now() - record.start, revision: (previous?.revision ?? -1) + 1 }
      record.rows.set(line.id, row)
      void store.append(record.session, { segmentId: line.id, revision: row.revision, startedAtMs: row.at, sourceText: line.text, isFinal: true,
        translations: line.translation ? [{ targetLanguage: record.target, text: line.translation, state: 'complete', provider: 'game' }] : [] }).then(() => { record.failed.delete(line.id) }).catch(() => {
        if (record.rows.get(line.id) === row) {
          record.failed.add(line.id); record.rows.delete(line.id)
          if (record === this.record) { this.state.error = 'recordWriteFailed'; this.publish() }
        }
      })
    }
  }

  private async closeRecord(): Promise<void> {
    const record = this.record, store = this.options.records
    this.record = undefined
    if (!record || !store) return
    try {
      await store.flush()
      if (record.failed.size) throw new Error('recordWriteFailed')
      if (record.rows.size) await store.finish(record.session)
      else await store.abandon(record.id)
      ++this.recordRevision; this.publish()
    } catch {
      this.state.error = 'recordWriteFailed'; this.publish()
      if (this.disposed) throw new Error('recordWriteFailed')
    }
  }

  async stop(): Promise<void> {
    ++this.connectRequest; ++this.connection; ++this.epoch; this.previewsChanged = false; this.abort.abort(); this.abort = new AbortController()
    this.overlay.close()
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined; this.pendingText = undefined; this.lastText = ''
    this.hookQueue.length = 0; this.hookDropped = 0
    this.effectiveSignature = ''
    this.invalidateEmbedding()
    this.hookTexts.clear()
    this.transientProfile = undefined; this.transientTarget = undefined
    this.targetFingerprint = undefined; this.restoredRules = undefined
    this.hookDelay = 150; this.hookMaxLength = 16000; this.selectedThreadIds = undefined
    const wasOcr = this.state.source === 'ocr'
    const lease = this.lease; this.lease = undefined
    lease?.stopping()
    this.state = { status: 'idle', lines: [], hookAvailable: this.state.hookAvailable }
    try {
      await Promise.all([this.closeRecord(), this.hook?.stop(), wasOcr ? this.options.screen.stop() : undefined])
    } finally { lease?.release() }
    this.publish()
  }

  async dispose(): Promise<void> { this.disposed = true; await this.stop(); this.unsubscribe(); await this.writes.catch(() => {}) }

  private async mutate(change: (document: GameDocument) => void): Promise<void> {
    const next = this.writes.catch(() => {}).then(async () => {
      const document = structuredClone(this.document)
      change(document); document.revision++
      gameDocumentSchema.parse(document)
      await mkdir(dirname(this.options.configPath), { recursive: true })
      await writeFile(`${this.options.configPath}.tmp`, JSON.stringify(document), 'utf8')
      await rename(`${this.options.configPath}.tmp`, this.options.configPath)
      this.document = document; this.publish()
    })
    this.writes = next
    await next
  }

  private currentSnapshot(): GameSnapshot {
    const { version, revision, profiles } = this.document
    return structuredClone({ version, revision, profiles, ...this.state, hookEncodingAvailable: this.hook?.encodingAvailable ?? false, recordRevision: this.recordRevision,
      ...(this.transientProfile ? { hookQueued: this.hookQueue.length, hookDropped: this.hookDropped, selectedThreadIds: this.selectedThreadIds } : {}) })
  }

  private publish(): void {
    const snapshot = this.currentSnapshot()
    this.overlay.update(snapshot)
    this.options.publish(snapshot)
  }
}
