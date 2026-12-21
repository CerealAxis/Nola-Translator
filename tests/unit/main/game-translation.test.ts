import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../../src/shared/settings'
import { gameProfileSchema, type GameSnapshot } from '../../../src/shared/game-translation'
import { screenConfigSchema, screenTranslationModel } from '../../../src/shared/screen-translation'
import { emptyWordRules } from '../../../src/shared/word-rules'
import { emptyGlossary } from '../../../src/shared/glossary'
import { emptySceneRules } from '../../../src/shared/text-processing'

type Callback = (event: { payload: unknown }) => Promise<void> | void
const { native, handlers, store, prepare } = vi.hoisted(() => ({
  native: vi.fn(), handlers: new Map<string, Callback>(), store: vi.fn(), prepare: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: native }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (channel: string, cb: Callback) => handlers.set(channel, cb),
}))
vi.mock('../../../src/bridge/stores/adapter', () => ({ storeInvoke: store }))
vi.mock('../../../src/bridge/text-prepare', () => ({ textProcessing: () => ({ prepare }) }))
vi.mock('../../../src/bridge/voices', () => ({ voiceInvoke: vi.fn() }))

const profile = gameProfileSchema.parse({ id: 'e6150071-1c14-4920-9419-79aff63a6472', name: 'Game', executable: 'C:/Games/game.exe', source: 'clipboard' })
const local = 'resource:hy-mt2-1.8b-q4-k-m'
const ocr = 'resource:pp-ocrv5-mobile-onnx'
const event = (channel: string, payload: unknown) => handlers.get(channel)!({ payload })
let gatewayInvoke: typeof import('../../../src/bridge/gateway').gatewayInvoke
beforeEach(async () => {
  vi.resetModules()
  gatewayInvoke = (await import('../../../src/bridge/gateway')).gatewayInvoke
  vi.useFakeTimers()
  handlers.clear()
  prepare.mockImplementation(async (_scene, { text }) => ({
    text, glossary: { mode: 'selected', libraryIds: [] }, wordRules: emptySceneRules,
    finish: async (value: string) => value,
  }))
})
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

async function create(loadMode: 'on-demand' | 'direct' = 'on-demand', source: 'clipboard' | 'hook' = 'clipboard') {
  const { gameInvoke } = await import('../../../src/bridge/game')
  const settings = { ...DEFAULT_SETTINGS, modelGateway: { ...DEFAULT_SETTINGS.modelGateway, mtModel: local, ocr: true, ocrModel: ocr, loadMode } }
  const model = screenTranslationModel(screenConfigSchema.parse({}), settings)
  const infer = vi.fn(async (_request: unknown) => ({ text: '译文' }))
  const calls: string[] = []
  native.mockImplementation(async (_cmd, { channel, args }) => {
    calls.push(channel)
    switch (channel) {
      case 'game:read': return { version: 1, revision: 0, profiles: [{ ...profile, source }] }
      case 'game:helper-version': return 4
      case 'game:clipboard': return 'A game line'
      case 'screen:target': return { id: 'screen:1:0', identity: '', x: 0, y: 0, width: 1200, height: 800, display: { width: 1200, height: 800, scale: 1 }, cursor: { x: 250, y: 250 } }
      case 'screen:capture': return [{ id: args[0].regions[0].id, image: 'frame' }]
    }
  })
  store.mockImplementation(async channel => ({
    'app:get-settings': settings,
    'word-rules:snapshot': emptyWordRules(),
    'glossary:snapshot': emptyGlossary(),
    'text-processing:snapshot': { revision: 0, values: {} },
  } as Record<string, unknown>)[channel])
  const invoke = async (channel: string, args: unknown[]) => {
    if (channel === 'model-gateway:status') return { state: 'stopped', availableModels: { mt: [{ binding: model }], ocr: [{ binding: ocr }] } }
    calls.push(channel)
    if (channel === 'model-gateway:infer') {
      if ((args[0] as { kind: string }).kind === 'ocr') return { width: 1, height: 1, blocks: [] }
      return infer(args[0])
    }
  }
  const call = (channel: string, ...args: unknown[]) => gameInvoke(channel, args, invoke)
  const command = (cmd: unknown) => call('game:command', cmd) as Promise<GameSnapshot>
  const connect = () => command({ action: 'connect', id: profile.id })
  await call('game:snapshot')
  return { call, command, connect, calls, infer, invoke }
}

it('reads clipboard only after explicit connect and fences a late translation after stop', async () => {
  const { call, command, connect, calls, infer } = await create()
  let finish!: (result: { text: string }) => void
  infer.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await vi.advanceTimersByTimeAsync(200)
  expect(calls).not.toContain('game:clipboard')
  await connect()
  await vi.advanceTimersByTimeAsync(200)
  expect(infer).toHaveBeenCalledOnce()
  await command({ action: 'stop' })
  finish({ text: '迟到译文' })
  await vi.advanceTimersByTimeAsync(200)
  expect(await call('game:snapshot')).toMatchObject({ status: 'idle', lines: [] })
})

it.each(['on-demand', 'direct'] as const)('validates clipboard translation at the entry in %s mode', async mode => {
  const { connect, calls, infer } = await create(mode)
  if (mode === 'direct') await expect(connect()).rejects.toThrow('gatewayNotReady')
  else await connect()
  await vi.advanceTimersByTimeAsync(200)
  expect(infer).toHaveBeenCalledTimes(mode === 'direct' ? 0 : 1)
  expect(calls).not.toContain('model-gateway:ocr-release')
})

it('retains on-demand OCR during public gateway shutdown', async () => {
  const { command, calls, invoke } = await create()
  await command({ action: 'startOcr', config: { intervalMs: 100 } })
  await vi.advanceTimersByTimeAsync(50)
  await gatewayInvoke('model-gateway:stop', [], invoke)
  await vi.advanceTimersByTimeAsync(150)
  expect(calls.filter(c => c === 'model-gateway:ocr-load')).toHaveLength(1)
  expect(calls.lastIndexOf('model-gateway:infer')).toBeGreaterThan(calls.indexOf('model-gateway:stop'))
  expect(calls).not.toContain('model-gateway:ocr-release')
  await command({ action: 'stop' })
  expect(calls.filter(c => c === 'model-gateway:ocr-release')).toHaveLength(1)
})

async function unity() {
  const ctx = await create()
  await ctx.call('game:unity-connect', { path: 'Game', sourceLanguage: 'ja', targetLanguage: 'zh', ugui: true, textMeshPro: false, maxCharacters: 100 })
  await ctx.call('game:unity-control', { action: 'start' })
  return ctx
}

it('routes Unity text through the shared game processing and gateway pipeline', async () => {
  const { infer } = await unity()
  await event('game:unity-text', { id: 'a', text: 'こんにちは' })
  expect(prepare).toHaveBeenCalledWith('game:translation', expect.objectContaining({ text: 'こんにちは', source: 'ja', target: 'zh', kind: 'text' }), expect.any(AbortSignal))
  expect(infer).toHaveBeenCalledWith(expect.objectContaining({ kind: 'mt', model: local, text: 'こんにちは', source: 'ja', target: 'zh', taskMode: 'realtime' }))
  expect(native).toHaveBeenLastCalledWith('desktop', { channel: 'game:unity-result', args: [{ id: 'a', result: '译文' }] })
  await event('game:unity-text', { id: 'b', text: ' ' })
  expect(infer).toHaveBeenCalledOnce()
  expect(native).toHaveBeenLastCalledWith('desktop', { channel: 'game:unity-result', args: [{ id: 'b', error: 'translationFailed' }] })
})

it('uses the Unity session signal for local translation and cancels stale replies', async () => {
  const { call, infer } = await unity()
  let finish!: (result: { text: string }) => void
  infer.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const result = event('game:unity-text', { id: 'a', text: 'Hello' })
  await vi.advanceTimersByTimeAsync(30001)
  const signal = prepare.mock.calls[0][2] as AbortSignal
  expect(signal.aborted).toBe(false)
  await call('game:unity-control', { action: 'stop' })
  expect(signal.aborted).toBe(true)
  finish({ text: '迟到译文' })
  await result
  expect(native).toHaveBeenLastCalledWith('desktop', { channel: 'game:unity-result', args: [{ id: 'a', error: 'translationFailed' }] })
})

it('drops buffered Hook text when paused and waits for fresh text after resume', async () => {
  const { command, connect, infer } = await create('on-demand', 'hook')
  const { sessionId } = await connect()
  const subtitle = (message: unknown) => event('game:subtitle', { sessionId, event: message })
  await subtitle({ type: 'thread', id: 'thread1', name: 'TextOutW', code: 'HW', embed: false })
  await command({ action: 'selectThreads', sessionId, ids: ['thread1'] })
  await subtitle({ type: 'text', id: 'thread1', text: 'Before pause' })
  await command({ action: 'pause' })
  expect((await command({ action: 'resume' })).lines).toEqual([])
  await vi.advanceTimersByTimeAsync(200)
  expect(infer).not.toHaveBeenCalled()
  await subtitle({ type: 'text', id: 'thread1', text: 'After resume' })
  await vi.advanceTimersByTimeAsync(200)
  expect(infer).toHaveBeenCalledOnce()
  expect(infer).toHaveBeenCalledWith(expect.objectContaining({ text: 'After resume' }))
})
