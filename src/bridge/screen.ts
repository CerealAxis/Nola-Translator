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
import { protectTranslation, type WordRulesDocument } from '../shared/word-rules'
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
const transientTranslationFailures = new Set(['ENG-004', 'MT-011', 'MT-014', 'MT-015', 'NET-008', 'NET-009'])
function ocrIssue(code: string): ScreenError | undefined {
  switch (code) {
    case 'modelNotLoaded': return 'ocrNotReady'
    case 'modelMissing': return 'ocrMissing'
    case 'modelCorrupt': return 'ocrCorrupt'
    case 'runtimeUnavailable': return 'ocrRuntimeUnavailable'
  }
}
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
  const processing = textProcessing(invoke, doc)
  return {
    ocr, gateway, direct: settings.modelGateway.loadMode === 'direct',
    revision: [rules.revision, glossary.revision, doc.revision].join(':'),
    async infer(text: string, signal: AbortSignal) {
      const prepared = await processing.prepare(gameId ? 'game:' + gameId : 'screen', { model, source, target, text, kind: type }, signal)
      if (prepared.skip) return prepared.text || text
      const protection = protectTranslation(rules, prepared.text, source, context, prepared.wordRules)
      const terms = resolveGlossaryTerms(glossary, { text: protection.matchText,
        targetLanguage: target, context, selection: prepared.glossary }).terms
      signal.throwIfAborted()
      const request = () => invoke('model-gateway:infer', [{ id: uuid(), kind: 'mt', model, taskMode: 'realtime',
        ...(context.scenario === 'game' ? { scenario: 'game' } : { textScene: 'screen' }),
        text: protection.text, source, target, glossary: terms }, false]) as Promise<{ text: string }>
      const result = await request().catch(error => {
        signal.throwIfAborted()
        const failure = normalizeThrownError(error)
        if (!failure.retryable || !transientTranslationFailures.has(failure.supportCode ?? '')) throw error
        return request()
      })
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
  private captureRequest?: AbortController
  private translator?: Translator
  private saved?: ScreenConfig
  private draft?: ScreenRegionSet
  private fixedArea?: Partial<ScreenConfig>
  private bounds?: Bounds
  private timer?: ReturnType<typeof setTimeout>
  private highlight?: ReturnType<typeof setTimeout>
  private recording = false
  private resumeEdit = false
  private manual?: { reported: boolean; retried?: boolean }
  private sampleFailures = 0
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
    this.state.shortcutErrorId = ok ? undefined : this.state.shortcutErrorId ?? uuid()
  }
  private save(config = this.saved ?? this.state.config, presets = this.state.presets) {
    return desktop('screen:write', { version: 2, config, presets,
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
    this.captureRequest?.abort()
    this.pipeline?.stop()
    this.pipeline = undefined
    clearTimeout(this.timer)
    this.state.blocks = []
    this.sampleFailures = 0
    this.manual = undefined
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
    if (ocr && !this.translator?.direct) await this.invoke('model-gateway:ocr-release', [{ model: ocr }]).catch(console.error)
    this.translator = undefined
    await Promise.all((['editor', 'overlay', 'toolbar', 'regions'] as Role[]).map(role => surface(role, 'close')))
    if (this.saved) this.state.config = this.saved
    this.saved = undefined
    this.bounds = undefined
    this.clearFailure()
    Object.assign(this.state, { gameId: undefined, status: 'ready', captureRegions: [], captureSize: undefined, regionsVisible: false, overlayVisible: true })
    this.once = false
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
    if (direct && ocr.startsWith('resource:') && gateway.state !== 'running') throw new Error('gatewayNotReady')
    if (!direct || ocr.startsWith('cloud:')) await this.invoke('model-gateway:ocr-load', [{ model: ocr }])
    const target = await this.locate()
    if (c.captureMode !== 'cursor' && (c.reviewRequired || (c.captureMode === 'regions' && !c.regions.length)
      || (c.display && (c.display.width !== target.display.width || c.display.height !== target.display.height)))) {
      await this.edit(true)
      return
    }
    Object.assign(c, { sourceId: target.id, sourceName: target.name, display: target.display, windowIdentity: target.identity })
    this.once = once
    if (once) this.manual = { reported: false }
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
    }, reason => this.failure('translationFailed', reason), () => this.translator?.revision ?? '')
    await this.publish()
    await surface('toolbar', 'show')
    void this.sample(state.epoch)
  }
  private async sample(epoch: number) {
    const s = this.state, c = s.config, pipeline = this.pipeline
    if (!pipeline || s.epoch !== epoch) return
    let stage: ScreenError = 'captureFailed'
    let loading = false
    let action = this.manual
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
      if (!this.manual && (this.once || c.ocrMode === 'trigger' || (!this.sampleFailures && c.ocrMode === 'period' && Date.now() - this.last < c.intervalMs))) return
      const regions = s.captureRegions!
      action = this.manual
      this.manual = undefined
      this.last = Date.now()
      // A failed OCR frame may already be in the native change detector's cache.
      const frames = await desktop<ScreenCaptureResult['frames']>('screen:capture', {
        id: b.id, identity: b.identity, regions, mode: c.ocrMode, sessionId: s.sessionId, manual: !!action || this.sampleFailures > 0,
      })
      if (s.epoch !== epoch || !frames.length) return
      stage = 'ocrFailed'
      s.frames++
      for (const frame of frames) {
        const region = regions.find(r => r.id === frame.id)
        if (!region || s.epoch !== epoch) continue
        const start = Date.now()
        const { ocr: model, direct } = this.translator!
        const controller = new AbortController()
        this.captureRequest = controller
        const recognize = () => this.recognize(model, frame.image, c.sourceLanguage, controller.signal)
        const ocr = await recognize().catch(async error => {
          if (s.epoch !== epoch || direct || (error instanceof Error ? error.message : String(error)) !== 'modelNotLoaded') throw error
          loading = true
          await this.invoke('model-gateway:ocr-load', [{ model }])
          loading = false
          if (s.epoch !== epoch) throw error
          return recognize()
        }).finally(() => {
          if (this.captureRequest === controller) this.captureRequest = undefined
        })
        if (s.epoch !== epoch) return
        s.ocrMs = Date.now() - start
        pipeline.update(region, ocr.blocks, ocr.width, ocr.height, action)
      }
      this.sampleFailures = 0
      if (s.error === 'captureFailed' || s.error === 'ocrFailed') this.clearFailure()
      await this.publish()
    } catch (error) {
      if (s.epoch !== epoch) return
      const code = error instanceof Error ? error.message : String(error)
      const fileError = !loading && (code === 'modelCorrupt' || code === 'modelMissing')
      const cloudOcr = stage === 'ocrFailed' && this.translator?.ocr.startsWith('cloud:')
      const unavailable = cloudOcr ? 'ocrFailed' : stage === 'ocrFailed' && !fileError ? ocrIssue(code) : undefined
      if (unavailable || code === 'targetChanged' || code === 'targetUnavailable' || code === 'permissionDenied') {
        this.invalidate()
        const reason = unavailable ?? (code === 'targetChanged' || code === 'targetUnavailable' ? code : 'captureFailed')
        this.failure(reason, cloudOcr ? error : new Error(reason))
        s.status = 'error'
        await surface('overlay', 'hide')
      } else {
        this.sampleFailures++
        if (!action) return
        if (this.manual === action) this.manual = undefined
        if (!action.retried) {
          action.retried = true
          this.manual ??= action
          return
        }
        if (action.reported) return
        action.reported = true
        this.failure(stage, fileError ? new Error(stage) : error)
      }
      await this.publish()
    } finally {
      if (s.epoch === epoch) {
        const delay = this.sampleFailures && !this.manual && !this.once && c.ocrMode !== 'trigger'
          ? Math.min(2000, 300 * 2 ** (this.sampleFailures - 1)) : 100
        this.timer = setTimeout(() => void this.sample(epoch), delay)
      }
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

  private async recognize(model: string, image: string, language: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const id = uuid()
    const cancel = () => { void this.invoke('model-gateway:cancel', [id]).catch(console.error) }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const input = { image, overlay: true, language: language === 'zh-Hant' ? 'zh' : language }
      return await this.invoke('model-gateway:infer', [{ id, kind: 'ocr', model, input }]) as ScreenOcrResult
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }

  // Serialize transient OCR with screen start/stop. Loading another variant would evict the active one.
  readWindow(model: string, image: string, signal: AbortSignal, direct: boolean) {
    const result = this.queue.then(async () => {
      signal.throwIfAborted()
      const current = this.translator?.ocr
      if (current && current !== model) throw new Error('ocr')
      const load = !current && !direct
      if (load) await this.invoke('model-gateway:ocr-load', [{ model }])
      try {
        signal.throwIfAborted()
        return await this.recognize(model, image, 'auto', signal)
      } finally {
        if (load) await this.invoke('model-gateway:ocr-release', [{ model }]).catch(console.error)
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
    if (cmd.action === 'deletePreset') {
      const presets = s.presets?.filter(preset => preset.id !== cmd.id)
      const previous = this.saved ?? c
      const config = previous.presetId === cmd.id ? { ...previous, presetId: '' } : previous
      await this.save(config, presets)
      if (this.saved) this.saved = config
      s.presets = presets
      if (c.presetId === cmd.id) c.presetId = ''
      return this.publish()
    }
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
        case 'readOnce': if (!active) await this.start(true); else this.manual = { reported: false }; break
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
      const issue = ocrIssue(code)
      this.failure(issue ?? known.find(k => k === code) ?? 'startFailed', issue ? new Error(issue) : error)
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
