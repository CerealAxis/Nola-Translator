import { afterEach, expect, it, vi } from 'vitest'
import { clipboard, dialog } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { GameTranslation } from '../../../src/main/game-translation'
import { ModelGateway } from '../../../src/main/model-gateway'
import { DEFAULT_SETTINGS } from '../../../src/shared/settings'
import { gameProfileSchema } from '../../../src/shared/game-translation'
import { screenConfigSchema, screenTranslationModel } from '../../../src/shared/screen-translation'
import type { ScreenTranslation } from '../../../src/main/screen-translation'
import type { GameHookEvent } from '../../../src/main/game-hook'
import type { GameSnapshot } from '../../../src/shared/game-translation'
import type { DirectModelRequest } from '../../../src/shared/agent-workspace'

vi.mock('electron', () => ({ clipboard: { readText: vi.fn(() => '') }, dialog: { showOpenDialog: vi.fn() } }))
vi.mock('../../../src/main/game-overlay', () => ({ GameSubtitleWindow: class {
  begin = vi.fn(); update = vi.fn(); close = vi.fn(); clearCurrent = vi.fn(); owns = vi.fn(() => false)
} }))
vi.mock('node:fs/promises', () => {
  const methods = { readFile: vi.fn(), stat: vi.fn(), writeFile: vi.fn(async () => {}), rename: vi.fn(async () => {}), mkdir: vi.fn(async () => {}) }
  return { ...methods, default: methods }
})
const game = gameProfileSchema.parse({ id: 'e6150071-1c14-4920-9419-79aff63a6472', name: 'Game', executable: 'C:/Games/game.exe', source: 'clipboard' })
const services: GameTranslation[] = []
afterEach(async () => { for (const service of services.splice(0)) await service.dispose(); vi.restoreAllMocks() })

function create(saved = JSON.stringify({ version: 1, revision: 0, profiles: [game] }), settings = DEFAULT_SETTINGS, gatewayState: 'running' | 'stopped' = 'running') {
  vi.mocked(readFile).mockResolvedValue(saved)
  const model = screenTranslationModel(screenConfigSchema.parse({}), settings)
  const inferModel = vi.fn(async (_request: DirectModelRequest, _signal: AbortSignal) => ({ text: '译文' }))
  const screen = { subscribe: vi.fn(() => () => {}), stop: vi.fn(async () => {}), sources: vi.fn(async () => []), startForGame: vi.fn(), pause: vi.fn(), resume: vi.fn() }
  const service = new GameTranslation({ mainDir: 'C:/Nola/out/main', configPath: 'C:/Nola/game.json', screen: screen as unknown as ScreenTranslation,
    settings: () => settings, gatewaySnapshot: async () => ({ state: gatewayState, availableModels: { mt: [{ binding: model, name: model, kind: 'mt', origin: 'cloud', free: true }] } }),
    inferModel, publish: vi.fn() })
  services.push(service)
  return { service, inferModel, screen }
}

it('reads clipboard only after explicit connect and fences a late translation after stop', async () => {
  const { service, inferModel } = create()
  let finish!: (result: { text: string }) => void
  inferModel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  vi.mocked(clipboard.readText).mockReturnValue('A game line')
  expect(inferModel).not.toHaveBeenCalled()
  await service.command({ action: 'connect', id: game.id })
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledOnce())
  await service.stop()
  finish({ text: '迟到译文' })
  await Promise.resolve(); await Promise.resolve()
  expect(await service.snapshot()).toMatchObject({ status: 'idle', lines: [] })
})

it.each(['on-demand', 'direct'] as const)('validates clipboard translation at the entry in %s mode', async loadMode => {
  const local = 'resource:hy-mt2-1.8b-q4-k-m'
  const { service, inferModel, screen } = create(undefined, { ...DEFAULT_SETTINGS,
    modelGateway: { ...DEFAULT_SETTINGS.modelGateway, mtModel: local, loadMode },
  }, 'stopped')
  vi.mocked(clipboard.readText).mockReturnValue('A game line')
  const connect = service.command({ action: 'connect', id: game.id })
  if (loadMode === 'direct') {
    await expect(connect).rejects.toThrow('gatewayNotReady')
    expect(inferModel).not.toHaveBeenCalled()
  } else {
    await connect
    await vi.waitFor(() => expect(inferModel).toHaveBeenCalledOnce())
  }
  expect(screen.stop).not.toHaveBeenCalled()
})

it('retains on-demand OCR during public gateway shutdown', async () => {
  const resourceId = 'pp-ocrv5-mobile-onnx'
  const settings = { ...DEFAULT_SETTINGS, modelGateway: { ...DEFAULT_SETTINGS.modelGateway, ocrModel: `resource:${resourceId}` } }
  const ocr = { load: vi.fn(async () => {}), release: vi.fn(async () => {}), infer: vi.fn(async () => ({ width: 1, height: 1, blocks: [] })) }
  const gateway = new ModelGateway({ getSettings: () => settings, ocr, directLaunch: vi.fn(), getKey: async () => '', setKey: async () => {},
    listResources: async () => [{ resourceId, kind: 'ocrModel', name: 'OCR', description: '', provider: 'pp-ocrv5',
      languages: ['zh'], installed: true, installedBytes: 1, state: 'idle', cancellable: false }],
  })
  const release = await gateway.acquireOcr('zh')
  try {
    await gateway.stop(true)
    expect(ocr.release).not.toHaveBeenCalled()
    await gateway.inferOcr({ image: 'frame', language: 'zh' }, new AbortController().signal)
    expect(ocr.load).toHaveBeenCalledExactlyOnceWith(resourceId)
    expect(ocr.infer).toHaveBeenCalledOnce()
  } finally {
    release()
    await gateway.dispose()
  }
})

it('routes Unity text through the shared game processing and gateway pipeline', async () => {
  const { service, inferModel } = create()
  const prepare = vi.fn(async () => undefined)
  const internal = service as unknown as { options: { textProcessing: { prepare: typeof prepare } } }
  internal.options.textProcessing = { prepare }
  const signal = new AbortController().signal
  expect(await service.inferUnityText('こんにちは', 'ja', 'zh', signal)).toBe('译文')
  expect(prepare).toHaveBeenCalledWith('game:translation', expect.objectContaining({ text: 'こんにちは', source: 'ja', target: 'zh', kind: 'text' }), signal)
  expect(inferModel).toHaveBeenCalledWith(expect.objectContaining({ kind: 'mt', text: 'こんにちは', source: 'ja', target: 'zh', taskMode: 'realtime' }), expect.any(AbortSignal))
  await expect(service.inferUnityText(' ', 'ja', 'zh', signal)).rejects.toThrow('invalidText')
  const aborted = new AbortController(); aborted.abort()
  await expect(service.inferUnityText('こんにちは', 'ja', 'zh', aborted.signal)).rejects.toThrow()
})

it('uses the caller cancellation signal for local game translation without a short deadline', async () => {
  const model = 'resource:hy-mt2-1.8b-q4-k-m'
  const { service, inferModel } = create(undefined, {
    ...DEFAULT_SETTINGS,
    modelGateway: { ...DEFAULT_SETTINGS.modelGateway, mtModel: model },
  })
  const controller = new AbortController()
  await expect(service.inferUnityText('Hello', 'en', 'zh', controller.signal)).resolves.toBe('译文')
  expect(inferModel).toHaveBeenCalledWith(expect.objectContaining({ model }), controller.signal)
})

it('drops buffered Hook text when paused and waits for fresh text after resume', async () => {
  const { service, inferModel } = create()
  await service.snapshot()
  const internal = service as unknown as { state: Omit<GameSnapshot, 'profiles' | 'revision' | 'version'>; hookChanged(event: GameHookEvent): void; flushHook(): void }
  internal.state = { status: 'running', activeGameId: game.id, source: 'hook', lines: [], threads: [], sessionId: crypto.randomUUID(), hookAvailable: true }
  internal.hookChanged({ type: 'thread', id: 'thread1', name: 'TextOutW', code: 'HW', embed: false })
  await service.command({ action: 'selectThreads', sessionId: internal.state.sessionId, ids: ['thread1'] })
  internal.hookChanged({ type: 'text', id: 'thread1', text: 'Before pause' })
  await service.command({ action: 'pause' })
  await service.command({ action: 'resume' })
  internal.flushHook()
  expect(inferModel).not.toHaveBeenCalled()
  expect((await service.snapshot()).lines).toEqual([])
  internal.hookChanged({ type: 'text', id: 'thread1', text: 'After resume' })
  internal.flushHook()
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledOnce())
  expect(inferModel.mock.calls[0][0].text).toBe('After resume')
})
