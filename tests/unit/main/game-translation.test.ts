import { afterEach, expect, it, vi } from 'vitest'
import { clipboard, dialog } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { GameTranslation } from '../../../src/main/game-translation'
import { DEFAULT_SETTINGS } from '../../../src/shared/settings'
import { gameProfileSchema } from '../../../src/shared/game-translation'
import { screenConfigSchema, screenTranslationModel, type ScreenSnapshot } from '../../../src/shared/screen-translation'
import type { ScreenTranslation } from '../../../src/main/screen-translation'
import type { GameHookEvent } from '../../../src/main/game-hook'
import type { GameSnapshot } from '../../../src/shared/game-translation'
import type { DirectModelRequest } from '../../../src/shared/agent-workspace'
import { emptyGlossary, type GlossaryDocument } from '../../../src/shared/glossary'
import * as sessionLog from '../../../src/main/session-log'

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

function create(saved = JSON.stringify({ version: 1, revision: 0, profiles: [game] })) {
  vi.mocked(readFile).mockResolvedValue(saved)
  const model = screenTranslationModel(screenConfigSchema.parse({}), DEFAULT_SETTINGS)
  const inferModel = vi.fn(async (_request: DirectModelRequest, _signal: AbortSignal) => ({ text: '译文' }))
  const screen = { subscribe: vi.fn(() => () => {}), stop: vi.fn(async () => {}), sources: vi.fn(async () => []), startForGame: vi.fn(), pause: vi.fn(), resume: vi.fn() }
  const service = new GameTranslation({ mainDir: 'C:/Nola/out/main', configPath: 'C:/Nola/game.json', screen: screen as unknown as ScreenTranslation,
    settings: () => DEFAULT_SETTINGS, gatewaySnapshot: () => ({ state: 'running', availableModels: { mt: [{ binding: model, name: model, kind: 'mt', origin: 'cloud', free: true }] } }),
    inferModel, publish: vi.fn() })
  services.push(service)
  return { service, inferModel, screen }
}

async function transientTextSession() {
  const { service, screen, inferModel } = create()
  await service.snapshot()
  const internal = service as unknown as { state: { hookAvailable: boolean }; hook: { start(): Promise<void>; stop(): Promise<void> };
    hookChanged(event: GameHookEvent): void; flushHook(): void }
  internal.hook = { start: vi.fn(async () => {}), stop: vi.fn(async () => {}) }
  internal.state.hookAvailable = true
  screen.sources.mockResolvedValue([{ id: 'window:7:0', kind: 'window' }] as never[])
  const start = async () => {
    const { sessionId } = await service.command({ action: 'openHook', sourceId: 'window:7:0', sourceLanguage: 'ja', targetLanguage: 'zh',
      hookDelay: 500, hookMaxLength: 100, hookCodePage: 'auto' })
    internal.hookChanged({ type: 'thread', id: 'line', name: 'line', code: 'HW', embed: false })
    await service.command({ action: 'selectThreads', sessionId, ids: ['line'] })
    await service.command({ action: 'startHook', sessionId })
  }
  await start()
  return { service, inferModel, start, send(text: string) {
    internal.hookChanged({ type: 'text', id: 'line', text })
    internal.flushHook()
  } }
}

it('drains stable transient lines in order when inference lags and counts only capacity overflow', async () => {
  const { service, inferModel, send } = await transientTextSession()
  let release!: (value: { text: string }) => void
  inferModel.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  send('first')
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledOnce())
  const stable = Array.from({ length: 32 }, (_, i) => 'line ' + i)
  for (const text of stable) send(text)
  send('overflow')
  expect(await service.snapshot()).toMatchObject({ hookQueued: 32, hookDropped: 1 })
  release({ text: 'first translated' })
  await vi.waitFor(async () => expect((await service.snapshot()).lines.filter(line => line.status === 'ready')).toHaveLength(33))
  expect(inferModel.mock.calls.map(([request]) => request.text)).toEqual(['first', ...stable])
  expect(await service.snapshot()).toMatchObject({ hookQueued: 0, hookDropped: 1 })
})

it('publishes and logs the same HOOK failure once without either dialogue or raw error details', async () => {
  const { service, inferModel, send } = await transientTextSession()
  const diagnostics = vi.spyOn(sessionLog, 'logDiagnostic')
  const error = Object.assign(new Error('private provider details'), {
    engineCode: 'translationTimeout', backendRetryable: true, correlationId: 'backend-timeout',
  })
  inferModel.mockRejectedValueOnce(error).mockRejectedValueOnce(error)
  send('private first game line')
  await vi.waitFor(async () => expect((await service.snapshot()).failure).toMatchObject({
    supportCode: 'MT-011', correlationId: 'backend-timeout', retryable: true,
  }))
  send('private second game line')
  await vi.waitFor(async () => expect((await service.snapshot()).lines[1]?.status).toBe('error'))
  expect(diagnostics).toHaveBeenCalledExactlyOnceWith('game.failed', {
    source: 'hook', operation: 'translate', sessionId: expect.any(String), correlationId: 'backend-timeout',
    classification: (await service.snapshot()).failure,
  })
  send('next line')
  await vi.waitFor(async () => expect((await service.snapshot()).failure).toBeUndefined())
})

it('discards the old queue and permits a new session while an aborted model request is still returning', async () => {
  const { service, inferModel, start, send } = await transientTextSession()
  let release!: (value: { text: string }) => void
  inferModel.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  send('old')
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledOnce())
  send('old queued')
  expect(await service.snapshot()).toMatchObject({ hookQueued: 1 })
  await service.stop()
  expect(inferModel.mock.calls[0][1].aborted).toBe(true)
  expect(await service.snapshot()).not.toHaveProperty('hookQueued')
  await start()
  send('new')
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledTimes(2))
  release({ text: 'late translation' })
  await vi.waitFor(async () => expect((await service.snapshot()).lines).toEqual([expect.objectContaining({ text: 'new', status: 'ready' })]))
  expect(inferModel.mock.calls.map(([request]) => request.text)).toEqual(['old', 'new'])
  expect(await service.snapshot()).toMatchObject({ hookQueued: 0, hookDropped: 0 })
})

it('restores only unambiguous previously confirmed choices for the same executable, build and window title', async () => {
  let modified = 10n
  vi.mocked(stat).mockImplementation(async () => ({ size: 100n, mtimeNs: modified, isFile: () => true }) as never)
  async function connect(saved?: string) {
    const { service, inferModel, screen } = create(saved)
    await service.snapshot()
    const internal = service as unknown as { state: { hookAvailable: boolean }; hook: { start(): Promise<string>; stop(): Promise<void> };
      hookChanged(event: GameHookEvent): void }
    internal.state.hookAvailable = true
    internal.hook = { start: vi.fn(async () => 'D:/test/player.exe'), stop: vi.fn(async () => {}) }
    const open = async (title: string) => {
      screen.sources.mockResolvedValue([{ id: 'window:7:0', kind: 'window', name: title }] as never[])
      return (await service.command({ action: 'openHook', sourceId: 'window:7:0', sourceLanguage: 'en', targetLanguage: 'zh',
        hookDelay: 500, hookMaxLength: 100, hookCodePage: 'auto' })).sessionId!
    }
    const candidate = (id: string, code: string) => internal.hookChanged({ type: 'thread', id, code, name: 'Dialogue', embed: false })
    return { service, inferModel, open, candidate }
  }

  const oldChoices = Array.from({ length: 32 }, (_, i) => ({ target: i.toString(16).padStart(64, '0'), rules: ['f'.repeat(64)] }))
  const first = await connect(JSON.stringify({ version: 1, revision: 0, profiles: [game], recentHookSelections: oldChoices }))
  const sessionId = await first.open('Game A')
  first.candidate('1:1:a:1', 'T@first:module')
  first.candidate('1:2:b:2', 'T@second:module')
  first.candidate('1:3:c:3', 'T@absolute')
  await first.service.command({ action: 'selectThreads', sessionId, ids: ['1:2:b:2', '1:1:a:1', '1:3:c:3'] })
  const saved = String(vi.mocked(writeFile).mock.calls.at(-1)![1])
  const recent = JSON.parse(saved).recentHookSelections
  expect(recent).toHaveLength(32)
  expect(recent[0]).toEqual(oldChoices[1])
  expect(recent.at(-1).rules).toHaveLength(2)
  expect(saved).not.toContain('T@first')
  await first.service.stop()

  const reload = await connect(saved)
  await reload.open('Game A')
  reload.candidate('2:5:a:1', 'T@first:module')
  reload.candidate('2:6:b:2', 'T@second:module')
  reload.candidate('2:7:c:3', 'T@absolute')
  expect(await reload.service.snapshot()).toMatchObject({ profiles: [game], discovery: true, selectedThreadIds: ['2:6:b:2', '2:5:a:1'] })
  reload.candidate('2:8:b:2', 'T@second:module')
  expect((await reload.service.snapshot()).selectedThreadIds).toEqual(['2:5:a:1'])
  expect(reload.inferModel).not.toHaveBeenCalled()
  await reload.open('Game B')
  reload.candidate('3:1:a:1', 'T@first:module')
  expect((await reload.service.snapshot()).threads?.some(thread => thread.selected)).toBe(false)
  modified++
  await reload.open('Game A')
  reload.candidate('4:1:a:1', 'T@first:module')
  expect((await reload.service.snapshot()).threads?.some(thread => thread.selected)).toBe(false)
})

it('validates revisions and prevents renderer changes to native-selected executable paths', async () => {
  const { service } = create()
  await expect(service.command({ action: 'saveProfile', profile: { ...game, executable: 'C:/other.exe' }, expectedRevision: 0 })).rejects.toThrow('invalidExecutable')
  await service.command({ action: 'saveProfile', profile: { ...game, name: 'Renamed' }, expectedRevision: 0 })
  await expect(service.command({ action: 'deleteProfile', id: game.id, expectedRevision: 0 })).rejects.toThrow('revisionConflict')
  expect((await service.snapshot()).profiles[0].name).toBe('Renamed')
})

it('keeps persisted profile data unchanged when writing fails', async () => {
  const { service } = create()
  vi.mocked(writeFile).mockRejectedValueOnce(new Error('diskFull'))
  await expect(service.command({ action: 'saveProfile', profile: { ...game, name: 'Lost' }, expectedRevision: 0 })).rejects.toThrow('diskFull')
  expect((await service.snapshot()).profiles[0].name).toBe('Game')
  expect((await service.snapshot()).revision).toBe(0)
})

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

it('adds only the native picker selection and does not modify the library on cancel', async () => {
  const { service } = create()
  vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: true, filePaths: [] })
  await service.command({ action: 'add' })
  expect((await service.snapshot()).revision).toBe(0)
  vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: ['C:/Games/new.exe'] })
  await service.command({ action: 'add' })
  expect((await service.snapshot()).profiles[1]).toMatchObject({ executable: 'C:/Games/new.exe', source: 'auto' })
})

it('keeps unselected Hook candidates out of MT and fences selected work on stop', async () => {
  const { service, inferModel } = create()
  await service.snapshot()
  let finish!: (result: { text: string }) => void
  inferModel.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const sessionId = crypto.randomUUID()
  const internal = service as unknown as { state: Omit<GameSnapshot, 'profiles' | 'revision' | 'version'>; hookChanged(event: GameHookEvent): void; flushHook(): void }
  internal.state = { status: 'running', activeGameId: game.id, source: 'hook', lines: [], threads: [], sessionId, hookAvailable: true }
  internal.hookChanged({ type: 'thread', id: 'thread1', name: 'TextOutW', code: 'HW', embed: false })
  internal.hookChanged({ type: 'text', id: 'thread1', text: 'Candidate only' }); internal.flushHook()
  expect(inferModel).not.toHaveBeenCalled()
  await expect(service.command({ action: 'selectThreads', sessionId: crypto.randomUUID(), ids: ['thread1'] })).rejects.toThrow('staleSession')
  await service.command({ action: 'selectThreads', sessionId, ids: ['thread1'] })
  internal.hookChanged({ type: 'text', id: 'thread1', text: 'Selected text' }); internal.flushHook()
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledOnce())
  expect(inferModel.mock.calls[0]?.[0]).toMatchObject({ text: 'Selected text' })
  await service.stop(); finish({ text: 'Late translation' })
  await Promise.resolve(); await Promise.resolve()
  expect(await service.snapshot()).toMatchObject({ status: 'idle', lines: [] })
})

it('discovers transient Hook threads without translating or adding to the library', async () => {
  const { service, inferModel, screen } = create()
  await service.snapshot()
  const internal = service as unknown as { state: Omit<GameSnapshot, 'profiles' | 'revision' | 'version'>;
    hook: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }; hookChanged(event: GameHookEvent): void; flushHook(): void }
  internal.state.hookAvailable = true
  internal.hook = { start: vi.fn(async () => {}), stop: vi.fn(async () => {}) }
  screen.sources.mockResolvedValue([{ id: 'window:7:0', kind: 'window' }] as never[])
  const options = { action: 'openHook', sourceId: 'window:7:0', sourceLanguage: 'ja', targetLanguage: 'zh',
    hookDelay: 400, hookMaxLength: 8, hookCodePage: 'gbk' }
  const opened = await service.command(options)
  expect(opened).toMatchObject({ discovery: true, source: 'hook', sourceId: 'window:7:0', status: 'running', profiles: [game], revision: 0 })
  expect(internal.hook.start).toHaveBeenCalledWith('window:7:0', undefined, expect.any(Function), 'gbk')
  internal.hookChanged({ type: 'thread', id: 'a', name: 'A', code: 'HW', embed: false })
  internal.hookChanged({ type: 'thread', id: 'b', name: 'B', code: 'HW', embed: false })
  await service.command({ action: 'selectThreads', sessionId: opened.sessionId, ids: ['b', 'a'] })
  internal.hookChanged({ type: 'text', id: 'a', text: 'Before' }); internal.flushHook()
  expect(inferModel).not.toHaveBeenCalled()
  await expect(service.command({ action: 'startHook', sessionId: crypto.randomUUID() })).rejects.toThrow('staleSession')
  expect(await service.command({ action: 'startHook', sessionId: opened.sessionId })).toMatchObject({ discovery: false, sourceId: 'window:7:0' })
  internal.hookChanged({ type: 'text', id: 'a', text: 'A' })
  internal.hookChanged({ type: 'text', id: 'b', text: 'B' })
  internal.flushHook()
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledOnce())
  expect(inferModel.mock.calls[0][0].text).toBe('B\nA')
  internal.hookChanged({ type: 'text', id: 'a', text: 'Too long to send' }); internal.flushHook()
  expect(inferModel).toHaveBeenCalledOnce()
  await service.stop()
  expect(await service.snapshot()).toMatchObject({ status: 'idle', profiles: [game], revision: 0 })
  expect((await service.snapshot()).sourceId).toBeUndefined()
})

it('routes transient OCR editing and capture through the screen service', async () => {
  const { service, screen } = create()
  const internal = service as unknown as { screenChanged(snapshot: ScreenSnapshot): void }
  const capture = screenConfigSchema.parse({ captureMode: 'regions' })
  const snapshot: ScreenSnapshot = { gameId: 'translation', status: 'editing', config: capture, sessionId: crypto.randomUUID(), epoch: 0,
    blocks: [], shortcutError: false, frames: 0, ocrMs: 0, translationMs: 0 }
  const methods = screen as unknown as { editForGame: ReturnType<typeof vi.fn>; snapshot: ReturnType<typeof vi.fn>; readOnce: ReturnType<typeof vi.fn> }
  methods.editForGame = vi.fn(async () => {})
  methods.snapshot = vi.fn(() => snapshot)
  methods.readOnce = vi.fn(async () => {})
  const editing = await service.command({ action: 'editOcr', config: capture, startAfterConfirm: true })
  expect(methods.editForGame).toHaveBeenCalledWith('translation', capture, true)
  expect(editing.screen).toMatchObject({ status: 'editing', config: capture })
  const region = { id: crypto.randomUUID(), x: 0, y: 0, width: .5, height: .5 }
  internal.screenChanged({ ...snapshot, status: 'ready', config: { ...capture, regions: [region] } })
  expect((await service.snapshot()).screen?.config.regions).toEqual([region])
  internal.screenChanged({ ...snapshot, status: 'running', config: { ...capture, captureMode: 'window', sourceId: 'window:7:0' } })
  expect((await service.snapshot()).sourceId).toBe('window:7:0')
  internal.screenChanged({ ...snapshot, status: 'ready', config: capture })
  expect((await service.snapshot()).sourceId).toBeUndefined()
  await service.command({ action: 'readOcrOnce' })
  expect(methods.readOnce).toHaveBeenCalledOnce()
  await service.stop()
  await expect(service.command({ action: 'readOcrOnce' })).rejects.toThrow('staleSession')
})

it('uses the shared game text-processing scene for transient embedded Hook text', async () => {
  const { service } = create()
  const separatesEmbedded = vi.fn(() => true)
  const infer = vi.fn(async () => ({ text: '译文' }))
  const internal = service as unknown as {
    options: { textProcessing: { separatesEmbedded: typeof separatesEmbedded } }
    transientProfile: typeof game
    infer: typeof infer
    translate(text: string, profile: typeof game, signal: AbortSignal, embedded: boolean): Promise<{ text: string }>
  }
  internal.transientProfile = game
  internal.options.textProcessing = { separatesEmbedded }
  internal.infer = infer
  const signal = new AbortController().signal
  await internal.translate('原文', game, signal, true)
  expect(separatesEmbedded).toHaveBeenCalledWith('game:translation')
  expect(infer).toHaveBeenCalledWith('原文', game, signal, true)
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

it('retranslates the current clipboard text only when its matched glossary changes', async () => {
  const { service, inferModel } = create()
  const glossary = emptyGlossary()
  const internal = service as unknown as { options: { glossary(): Promise<GlossaryDocument> } }
  internal.options.glossary = async () => structuredClone(glossary)
  vi.mocked(clipboard.readText).mockReturnValue('Name')
  await service.command({ action: 'connect', id: game.id })
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledOnce())
  await service.refreshGlossary()
  expect(inferModel).toHaveBeenCalledOnce()
  glossary.revision = 1; glossary.matchingRevision = 1
  glossary.libraries.push({ id: crypto.randomUUID(), name: 'Names', description: '', enabled: true, scope: { mode: 'global' },
    entries: [{ id: crypto.randomUUID(), source: 'Name', target: '名称', targetLanguage: '*', caseSensitive: true, enabled: true }] })
  await service.refreshGlossary()
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledTimes(2))
  expect(inferModel.mock.calls[1][0].glossary).toMatchObject([{ source: 'Name', target: '名称' }])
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

it.each(['hook', 'ocr'] as const)('keeps the failed %s session associated with its game and completed reading history', async source => {
  const { service } = create()
  await service.snapshot()
  const internal = service as unknown as { state: Omit<GameSnapshot, 'profiles' | 'revision' | 'version'>; hookChanged(event: GameHookEvent): void; screenChanged(snapshot: ScreenSnapshot): void }
  const completed = { id: crypto.randomUUID(), text: 'Before disconnect', translation: '断开前', status: 'ready' as const }
  internal.state = { status: 'running', activeGameId: game.id, source, lines: [completed, { id: crypto.randomUUID(), text: 'Pending', status: 'translating' }], sessionId: crypto.randomUUID(), hookAvailable: true }
  if (source === 'hook') internal.hookChanged({ type: 'disconnected' })
  else internal.screenChanged({ status: 'error', error: 'targetUnavailable', blocks: [] } as unknown as ScreenSnapshot)
  await vi.waitFor(async () => {
    const snapshot = await service.snapshot()
    expect(snapshot).toMatchObject({ status: 'error', activeGameId: game.id, error: 'targetUnavailable', lines: [completed] })
    expect(snapshot.source).toBeUndefined()
    expect(snapshot.sessionId).toBeUndefined()
  })
})

it('restores the selected rule on a new PID and ASLR base without enabling embedding', async () => {
  const { service } = create()
  await service.snapshot()
  const internal = service as unknown as { state: Omit<GameSnapshot, 'profiles' | 'revision' | 'version'>; hookChanged(event: GameHookEvent): void }
  const sessionId = crypto.randomUUID()
  internal.state = { status: 'running', activeGameId: game.id, source: 'hook', lines: [], threads: [], sessionId, hookAvailable: true }
  const data = { type: 'thread' as const, name: 'Dialogue', code: 'HQ4@14:game.exe', embed: true }
  internal.hookChanged({ ...data, id: '42:100000:7ff11234:0' })
  await service.command({ action: 'selectThreads', sessionId, ids: ['42:100000:7ff11234:0'] })
  internal.state.threads = []
  internal.hookChanged({ ...data, id: '99:200000:7ee21235:0' })
  internal.hookChanged({ ...data, id: '99:300000:7ee21234:0' })
  expect(internal.state.threads.map(thread => thread.selected)).toEqual([false, true])
  expect(internal.state.embedThreadId).toBeUndefined()
})

it('holds the backup busy guard during window validation and ignores its completion after disposal', async () => {
  const { service, screen } = create()
  await service.command({ action: 'saveProfile', profile: { ...game, source: 'ocr' }, expectedRevision: 0 })
  let sources!: (items: never[]) => void
  screen.sources.mockImplementationOnce(() => new Promise(resolve => { sources = resolve }))
  const request = service.command({ action: 'connect', id: game.id, sourceId: 'window:7:0' })
  await vi.waitFor(() => expect(service.busy).toBe(true))
  await service.dispose()
  sources([{ id: 'window:7:0', kind: 'window' }] as never[])
  await request
  expect(service.busy).toBe(false)
  expect(screen.startForGame).not.toHaveBeenCalled()
})

it.each(['glossary refresh', 'deselect and reselect', 'thread removal and recreation'] as const)('fences pending embedding and shared inference after %s', async change => {
  const { service, inferModel } = create()
  await service.snapshot()
  const id = '7:abc:0:0', sessionId = crypto.randomUUID(), text = 'Shared dialogue'
  const reply = vi.fn(), enableEmbed = vi.fn()
  const internal = service as unknown as {
    state: Omit<GameSnapshot, 'profiles' | 'revision' | 'version'>
    hook: { reply: typeof reply; enableEmbed: typeof enableEmbed; stop(): Promise<void> }
    hookChanged(event: GameHookEvent): void
    flushHook(): void
    embedTranslation(event: Extract<GameHookEvent, { type: 'embedRequest' }>): Promise<void>
  }
  internal.hook = { reply, enableEmbed, stop: async () => {} }
  internal.state = { status: 'running', activeGameId: game.id, source: 'hook', lines: [], threads: [], sessionId, hookAvailable: true }
  const thread = { type: 'thread' as const, id, name: 'Dialogue', code: 'HQ4@15:game.exe', embed: true }
  internal.hookChanged(thread)
  const enable = (threadId: string) => service.command({ action: 'embedHook', id: threadId, sessionId })
  const embed = (token: string) => internal.embedTranslation({ type: 'embedRequest', token, id, text })
  await enable(id)
  let stale!: (value: { text: string }) => void, current!: (value: { text: string }) => void
  inferModel.mockImplementationOnce(() => new Promise(resolve => { stale = resolve }))
    .mockImplementationOnce(() => new Promise(resolve => { current = resolve }))
  const oldRequest = embed('1')
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledTimes(1))
  if (change === 'glossary refresh') await service.refreshGlossary()
  else {
    if (change === 'deselect and reselect') await enable('')
    else { internal.hookChanged({ type: 'remove', id }); internal.hookChanged(thread) }
    await enable(id)
  }
  const newRequest = embed('2')
  await vi.waitFor(() => expect(inferModel).toHaveBeenCalledTimes(2))
  stale({ text: 'Stale' }); await oldRequest
  expect(reply).not.toHaveBeenCalled()
  internal.state.threads![0].selected = true
  internal.hookChanged({ type: 'text', id, text }); internal.flushHook()
  current({ text: 'Current' }); await newRequest
  await vi.waitFor(() => expect(internal.state.lines.at(-1)).toMatchObject({ translation: 'Current' }))
  await embed('3')
  expect(inferModel).toHaveBeenCalledTimes(2)
  expect(reply.mock.calls).toEqual([['2', 'Current'], ['3', 'Current']])
})
