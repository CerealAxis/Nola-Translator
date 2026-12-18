import { invoke as native } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ScreenPipeline } from './screen-pipeline'
import { screenCommandSchema, screenConfigSchema, screenPresetSchema, screenRegionSetSchema,
  screenTranslationModel, translationEntryIssue, type ScreenConfig, type ScreenRegionSet,
  type ScreenSnapshot, type ScreenOcrResult, type ScreenError, type ScreenCaptureResult } from '../shared/screen-translation'
import type { ModelGatewaySnapshot } from '../shared/model-gateway'
import type { AppSettings } from '../shared/settings'
import { followGatewayBinding } from '../shared/model-policy'
import { normalizeThrownError } from '../shared/ipc-error'
import { protectTranslation, emptyWordRules, type WordRulesDocument } from '../shared/word-rules'
import { resolveGlossaryTerms } from '../shared/glossary-match'
import type { GlossaryDocument, GlossaryContext } from '../shared/glossary'
import type { TextProcessingConfig } from '../shared/text-processing'
import { textProcessing } from './text-prepare'
import { storeInvoke } from './stores/adapter'

export type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
export type Bounds = { id: string; name: string; identity: string; x: number; y: number; width: number; height: number
  focused: boolean; minimized: boolean; display: NonNullable<ScreenConfig['display']>; cursor: { x: number; y: number } }
export const desktop = <T = void>(channel: string, ...args: unknown[]) => native<T>('desktop', { channel, args })
const uuid = () => crypto.randomUUID()
const owner = () => getCurrentWindow().label === 'main'
export const transientGameId = '00000000-0000-4000-8000-000000000000'

export async function translation(invoke: Invoke, config: ScreenConfig, gameId?: string, type: 'text' | 'hook' | 'embedded' = 'text') {
  const [settings, gateway, rules, glossary, doc] = await Promise.all([
    storeInvoke('app:get-settings', [], invoke) as Promise<AppSettings>,
    invoke('model-gateway:status', []) as Promise<ModelGatewaySnapshot>,
    storeInvoke('word-rules:snapshot', [], invoke) as Promise<WordRulesDocument>,
    storeInvoke('glossary:snapshot', [], invoke) as Promise<GlossaryDocument>,
    storeInvoke('text-processing:snapshot', [], invoke) as Promise<TextProcessingConfig>,
  ])
  const model = screenTranslationModel(config, settings)
  const issue = translationEntryIssue(config, settings, gateway)
  if (issue) throw new Error(issue)
  const ocr = followGatewayBinding(settings, 'ocr')
  const source = config.sourceLanguage, target = config.targetLanguage
  const context: GlossaryContext = gameId
    ? { scenario: 'game', projectId: gameId === 'translation' ? transientGameId : gameId }
    : { scenario: 'screen' }
  const library = { ...glossary, libraries: glossary.libraries.filter(item => item.enabled) }
  const processing = textProcessing(invoke, doc)
  return {
    ocr, gateway, direct: settings.modelGateway.loadMode === 'direct',
    revision: [rules.revision, glossary.revision, doc.revision].join(':'),
    async infer(text: string, signal: AbortSignal) {
      const prepared = await processing.prepare(gameId ? 'game:' + gameId : 'screen', { model, source, target, text, kind: type }, signal)
      if (prepared.skip) return prepared.text || text
      const protection = protectTranslation(prepared.protect === false ? emptyWordRules() : rules,
        prepared.text, source, context, prepared.selection ?? config.excludedSelection)
      const terms = prepared.glossary === false ? [] : resolveGlossaryTerms(library, { text: protection.matchText,
        targetLanguage: target, context, selection: prepared.selection ?? config.glossarySelection }).terms
      signal.throwIfAborted()
      const result = await invoke('app:direct-model', [{ id: uuid(), kind: 'mt', model, taskMode: 'realtime',
        text: protection.text, source, target, glossary: terms }, false]) as { text: string }
      signal.throwIfAborted()
      return prepared.finish(protection.restore(result.text))
    },
  }
}

type Translator = Awaited<ReturnType<typeof translation>>
type Role = 'editor' | 'overlay' | 'regions' | 'toolbar'
type Operation = 'show' | 'close' | 'hide' | 'resize'
const surface = (role: Role, action: Operation, bounds?: Bounds, fields?: object) => desktop('screen:window', { ...fields, role, action, bounds })

class Controller {
  state: ScreenSnapshot = { status: 'ready', sessionId: uuid(), config: screenConfigSchema.parse({}), epoch: 0, blocks: [],
    presets: [], frames: 0, ocrMs: 0, translationMs: 0, shortcutError: false, overlayVisible: true }
  private pipeline?: ScreenPipeline
  private translator?: Translator
  private saved?: ScreenConfig
  private draft?: ScreenRegionSet
  private fixedArea?: Partial<ScreenConfig>
  private bounds?: Bounds
  private timer?: ReturnType<typeof setTimeout>
  private highlight?: ReturnType<typeof setTimeout>
  private recording = false
  private resumeEdit = false
  private manual = false
  private once = false
  private last = 0
  private lastCursor?: { x: number; y: number }
  private subscriptions = new Set<(s: ScreenSnapshot) => void>()
  private queue = Promise.resolve()
  constructor(private invoke: Invoke) {}

  async init() {
    const stored = await desktop<Record<string, any> | null>('screen:read')
    if (stored) {
      const parsed = screenConfigSchema.safeParse({ captureMode: 'regions', ...(stored.version === 2 ? stored.config : stored) })
      if (parsed.success) {
        this.state.config = parsed.data
        if (parsed.data.captureMode === 'window') Object.assign(this.state.config, { sourceId: '', sourceName: '', windowIdentity: '' })
        if (parsed.data.model.replace(/^resource:/, '') === 'm2m100-418m') this.state.config.model = 'resource:hy-mt2-1.8b-q3-k-m'
      }
      this.state.presets = screenPresetSchema.array().safeParse(stored.presets).data ?? []
      this.draft = screenRegionSetSchema.safeParse(stored.draft).data
      this.fixedArea = stored.fixedArea
    }
    await listen<{ id: string; command: unknown }>('screen:forward', async ({ payload }) => {
      try { await desktop('screen:result', { id: payload.id, result: await this.command(payload.command) }) }
      catch (error) { await desktop('screen:result', { id: payload.id, error: String(error) }) }
    })
    await listen<string>('screen:hotkey', ({ payload }) => {
      const key = { editShortcut: 'edit', stopShortcut: 'stop', showRegionsShortcut: 'showRegions',
        toggleShortcut: ['running', 'waiting'].includes(this.state.status) ? 'pause' : 'resume', cancelEdit: 'cancelEdit' }[payload]
      if (key) void this.command({ action: key }).catch(console.error)
    })
    for (const channel of ['word-rules:changed', 'glossary:changed', 'text-processing:changed']) {
      await listen(channel, () => {
        if (this.pipeline) void translation(this.invoke, this.state.config, this.state.gameId).then(next => {
          this.translator = next
          this.pipeline?.refreshRules()
        }).catch(console.error)
      })
    }
    await this.shortcuts()
    await this.publish()
    return this
  }

  subscribe(listener: (s: ScreenSnapshot) => void) { this.subscriptions.add(listener); return () => this.subscriptions.delete(listener) }
  private async shortcuts() {
    const ok = await desktop<boolean>('screen:shortcuts', this.recording ? {} : { ...this.state.config,
      cancelEdit: this.state.status === 'editing' ? 'Escape' : undefined })
    this.state.shortcutError = !ok
    this.state.shortcutErrorId = ok ? undefined : uuid()
  }
  private save() {
    return desktop('screen:write', { version: 2, config: this.saved ?? this.state.config, presets: this.state.presets,
      draft: this.draft, fixedArea: this.fixedArea })
  }
  private async publish() {
    const snapshot = structuredClone(this.state)
    await desktop('screen:publish', snapshot)
    for (const listener of this.subscriptions) listener(snapshot)
    if (this.pipeline) {
      const show = this.state.status === 'running' && this.bounds?.focused && this.state.overlayVisible &&
        this.state.blocks.some(block => block.status === 'ready' && block.translation)
      await surface('overlay', show ? 'show' : 'hide', this.bounds)
    }
    return snapshot
  }
  private invalidate() {
    this.state.epoch++
    this.pipeline?.stop()
    this.pipeline = undefined
    clearTimeout(this.timer)
    this.state.blocks = []
    this.last = 0
    this.lastCursor = undefined
  }
  private clearFailure() { delete this.state.error; delete this.state.errorId; delete this.state.failure }
  private failure(error: ScreenError, cause: unknown) {
    this.state.error = error
    this.state.errorId = uuid()
    this.state.failure = normalizeThrownError(cause ?? { code: error }, { correlationId: this.state.errorId })
  }
  private async stop() {
    this.invalidate()
    clearTimeout(this.highlight)
    const ocr = this.translator?.ocr
    if (ocr && !this.translator?.direct) await desktop('screen:release', { model: ocr }).catch(console.error)
    this.translator = undefined
    await Promise.all((['editor', 'overlay', 'toolbar', 'regions'] as Role[]).map(role => surface(role, 'close')))
    if (this.saved) this.state.config = this.saved
    this.saved = undefined
    this.bounds = undefined
    this.clearFailure()
    Object.assign(this.state, { gameId: undefined, status: 'ready', captureRegions: [], captureSize: undefined, regionsVisible: false, overlayVisible: true })
    this.manual = this.once = false
    await this.shortcuts()
  }
  private async locate() {
    const c = this.state.config
    if (c.captureMode === 'window' && !c.sourceId.startsWith('window:')) throw new Error('targetUnavailable')
    const next = await desktop<Bounds>('screen:target', c.captureMode === 'cursor' ? '' : c.sourceId)
    if (c.captureMode === 'window' && this.bounds?.id === next.id && this.bounds.identity !== next.identity) throw new Error('targetChanged')
    this.bounds = next
    this.state.captureSize = { width: next.width / next.display.scale, height: next.height / next.display.scale }
    return next
  }
  private async edit(resume: boolean) {
    this.invalidate()
    this.resumeEdit = resume
    const target = await this.locate()
    Object.assign(this.state.config, { display: target.display, sourceId: target.id, sourceName: target.name, windowIdentity: target.identity })
    this.state.status = 'editing'
    await this.publish()
    await surface('overlay', 'hide')
    await surface('editor', 'show', target)
    await this.shortcuts()
  }
  private async start(once = false) {
    this.invalidate()
    this.clearFailure()
    const state = this.state, c = state.config
    state.status = 'starting'
    await this.publish()
    if (c.sourceLanguage === c.targetLanguage) throw new Error('sameLanguage')
    this.translator = await translation(this.invoke, c, state.gameId)
    const { ocr, gateway, direct } = this.translator
    if (!ocr) throw new Error('ocrMissing')
    if (direct && gateway.state !== 'running') throw new Error('gatewayNotReady')
    if (!direct) await desktop('screen:load', { model: ocr })
    const target = await this.locate()
    if (c.captureMode !== 'cursor' && (c.reviewRequired || (c.captureMode === 'regions' && !c.regions.length)
      || (c.display && (c.display.width !== target.display.width || c.display.height !== target.display.height)))) {
      await this.edit(true)
      return
    }
    Object.assign(c, { sourceId: target.id, sourceName: target.name, display: target.display, windowIdentity: target.identity })
    this.manual = this.once = once
    state.captureRegions = c.captureMode !== 'cursor' && c.regions.length ? c.regions : [{ id: uuid(), x: 0, y: 0, width: 1, height: 1 }]
    state.sessionId = uuid()
    state.frames = 0
    state.status = 'running'
    this.pipeline = new ScreenPipeline(c, async (text, signal) => {
      const start = Date.now()
      const result = await this.translator!.infer(text, signal)
      state.translationMs = Date.now() - start
      return result
    }, () => {
      state.blocks = this.pipeline?.blocks() ?? []
      if (state.error === 'translationFailed' && state.blocks.every(b => b.status === 'ready')) this.clearFailure()
      void this.publish().catch(console.error)
    }, reason => { this.failure('translationFailed', reason); void this.publish().catch(console.error) }, () => this.translator?.revision ?? '')
    await this.publish()
    await surface('toolbar', 'show')
    void this.sample(state.epoch)
  }
  private async sample(epoch: number) {
    const s = this.state, c = s.config, pipeline = this.pipeline
    if (!pipeline || s.epoch !== epoch) return
    let stage: ScreenError = 'captureFailed'
    try {
      const previous = this.bounds
      const b = await this.locate()
      if (s.epoch !== epoch) return
      if (b.minimized || !b.width || !b.height) {
        if (s.status !== 'waiting') { s.status = 'waiting'; await this.publish() }
        return
      }
      if (s.status === 'waiting' || previous?.focused !== b.focused || previous?.width !== b.width || previous?.height !== b.height || previous?.x !== b.x || previous?.y !== b.y) {
        s.status = 'running'
        await this.publish()
      }
      if (c.captureMode === 'cursor') {
        const w = Math.min(480 * b.display.scale / b.width, 1), h = Math.min(220 * b.display.scale / b.height, 1)
        const x = (b.cursor.x - b.x) / b.width, y = (b.cursor.y - b.y) / b.height
        if (!this.lastCursor || previous?.id !== b.id || Math.abs(this.lastCursor.x - x) > w / 4 || Math.abs(this.lastCursor.y - y) > h / 4) {
          this.lastCursor = { x, y }
          s.captureRegions = [{ id: s.captureRegions?.[0]?.id ?? uuid(), x: Math.max(0, Math.min(1 - w, x - w / 2)),
            y: Math.max(0, Math.min(1 - h, y - h / 2)), width: w, height: h }]
          this.last = 0
        }
      }
      if (!this.manual && (this.once || c.ocrMode === 'trigger' || (c.ocrMode === 'period' && Date.now() - this.last < c.intervalMs))) return
      const regions = s.captureRegions!
      const manual = this.manual
      this.manual = false
      this.last = Date.now()
      const frames = await desktop<ScreenCaptureResult['frames']>('screen:capture', { id: b.id, identity: b.identity, regions, mode: c.ocrMode, manual })
      if (s.epoch !== epoch || !frames.length) return
      stage = 'ocrFailed'
      s.frames++
      for (const frame of frames) {
        const region = regions.find(r => r.id === frame.id)
        if (!region || s.epoch !== epoch) continue
        const start = Date.now()
        const ocr = await desktop<ScreenOcrResult>('screen:ocr', { model: this.translator!.ocr,
          input: { image: frame.image, overlay: true, language: c.sourceLanguage === 'zh-Hant' ? 'zh' : c.sourceLanguage } })
        if (s.epoch !== epoch) return
        s.ocrMs = Date.now() - start
        pipeline.update(region, ocr.blocks, ocr.width, ocr.height, manual || c.ocrMode === 'trigger')
      }
      await this.publish()
    } catch (error) {
      if (s.epoch !== epoch) return
      this.invalidate()
      this.failure(stage, error)
      s.status = 'error'
      await surface('overlay', 'hide')
      await this.publish()
    } finally {
      if (s.epoch === epoch) this.timer = setTimeout(() => void this.sample(epoch), 100)
    }
  }

  async game(gameId: string, config: ScreenConfig, edit: boolean, resume: boolean) {
    await this.stop()
    this.saved = this.state.config
    this.state.config = config
    this.state.gameId = gameId
    if (edit) await this.edit(resume)
    else await this.start()
    return this.publish()
  }

  // Serialize transient OCR with screen start/stop. Loading another variant would evict the active one.
  readWindow(model: string, image: string, signal: AbortSignal, direct: boolean) {
    const result = this.queue.then(async () => {
      signal.throwIfAborted()
      const current = this.translator?.ocr
      if (current && current !== model) throw new Error('ocr')
      const load = !current && !direct
      if (load) await desktop('screen:load', { model })
      try {
        signal.throwIfAborted()
        return await desktop<ScreenOcrResult>('screen:ocr', { model, input: { image, overlay: true, language: 'auto' } })
      } finally {
        if (load) await desktop('screen:release', { model }).catch(console.error)
      }
    })
    this.queue = result.then(() => {}, () => {})
    return result
  }

  command(raw: unknown): Promise<ScreenSnapshot> {
    const result = this.queue.then(() => this.apply(raw))
    this.queue = result.then(() => {}, () => {})
    return result
  }

  private async apply(raw: unknown) {
    const cmd = screenCommandSchema.parse(raw)
    const s = this.state, c = s.config
    const active = ['running', 'waiting'].includes(s.status)
    try {
      switch (cmd.action) {
        case 'configure':
          if (c.captureMode === 'regions') this.fixedArea = screenRegionSetSchema.parse(c)
          s.config = cmd.config
          if (c.captureMode !== 'regions' && cmd.config.captureMode === 'regions' && this.fixedArea && !cmd.config.regions.length) Object.assign(s.config, this.fixedArea)
          await this.save()
          await this.shortcuts()
          if (active) await this.start()
          break
        case 'shortcuts': Object.assign(c, cmd.shortcuts); await this.shortcuts(); await this.save(); break
        case 'shortcutRecording': this.recording = cmd.active; await this.shortcuts(); break
        case 'toolbarSize': await surface('toolbar', 'resize', undefined, cmd); break
        case 'showToolbar': if (active || s.status === 'paused') await surface('toolbar', 'show'); break
        case 'hideToolbar': await surface('toolbar', 'hide'); break
        case 'toggleOverlay': s.overlayVisible = !s.overlayVisible; break
        case 'readOnce': if (!active) await this.start(true); else this.manual = true; break
        case 'start':
        case 'resume': if (!active || this.once) await this.start(); break
        case 'pause': if (active) { this.invalidate(); s.status = 'paused'; await surface('overlay', 'hide') } break
        case 'stop': {
          const game = s.gameId
          await this.stop()
          if (game) s.toolbarStopConfirmationId = uuid()
          break
        }
        case 'edit': await this.edit(active); break
        case 'regions':
          c.regions = cmd.regions
          c.reviewRequired = false
          if (s.gameId && cmd.regions.length) s.regionConfirmationId = uuid()
          await this.save()
          // The editor is closed only after its confirmed region set is durable.
          await surface('editor', 'close')
          s.status = 'ready'
          await this.shortcuts()
          if (this.resumeEdit && c.regions.length) await this.start()
          break
        case 'cancelEdit': await surface('editor', 'close'); s.status = 'ready'; await this.shortcuts(); break
        case 'showRegions':
          clearTimeout(this.highlight)
          s.regionsVisible = !s.regionsVisible
          await surface('regions', s.regionsVisible ? 'show' : 'close', s.regionsVisible ? await this.locate() : undefined)
          if (s.regionsVisible) this.highlight = setTimeout(() => { if (s.regionsVisible) void this.command({ action: 'showRegions' }) }, 3000)
          break
        case 'savePreset': {
          const id = cmd.id ?? uuid()
          const preset = screenPresetSchema.parse({ ...c, id, name: cmd.name })
          s.presets = [...(s.presets ?? []).filter(p => p.id !== id), preset]
          c.presetId = id
          await this.save()
          break
        }
        case 'renamePreset':
          s.presets = s.presets?.map(p => p.id === cmd.id ? { ...p, name: cmd.name } : p)
          await this.save()
          break
        case 'deletePreset':
          s.presets = s.presets?.filter(p => p.id !== cmd.id)
          if (c.presetId === cmd.id) c.presetId = ''
          await this.save()
          break
        case 'loadPreset': {
          const item = cmd.id === 'draft' ? this.draft : s.presets?.find(p => p.id === cmd.id)
          if (!item) throw new Error('invalidConfig')
          if (!c.presetId) this.draft = screenRegionSetSchema.parse(c)
          Object.assign(c, screenRegionSetSchema.parse(item), { presetId: cmd.id === 'draft' ? '' : cmd.id })
          await this.save()
          if (active) await this.start()
          break
        }
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error)
      const known: ScreenError[] = ['sameLanguage', 'targetUnavailable', 'targetChanged', 'ocrNotReady', 'ocrMissing', 'gatewayNotReady',
        'translationModelMissing', 'translationModelNotReady', 'regionsMissing', 'invalidConfig', 'captureFailed']
      this.invalidate()
      this.failure(known.find(k => k === code) ?? 'startFailed', error)
      s.status = 'error'
      await surface('overlay', 'hide')
    }
    return this.publish()
  }
}
let controller: Promise<Controller> | undefined
export const screenController = (invoke: Invoke) => controller ??= new Controller(invoke).init()

export async function screenInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  if (!owner() || !['screen:snapshot', 'screen:command'].includes(channel)) return desktop(channel, ...args)
  const screen = await screenController(invoke)
  return channel === 'screen:snapshot' ? screen.state : screen.command(args[0])
}
