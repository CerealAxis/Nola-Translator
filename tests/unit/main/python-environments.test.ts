import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtemp, readFile, rm, writeFile, mkdir, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { vi } from 'vitest'
import { PythonEnvironments } from '../../../src/main/python-environments'

const mocks = vi.hoisted(() => ({ execFile: vi.fn(), probe: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: mocks.execFile, default: { execFile: mocks.execFile } }))
vi.mock('../../../src/main/local-runtimes', () => ({ probeLocalEngine: mocks.probe }))

it('exposes pip progress while running and keeps the failure log without applying a component', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nola-install-progress-'))
  const recipe = JSON.parse(await readFile(resolve('build/runtime-recipes.json'), 'utf8')).recipes.find((r: { id: string }) => r.id === 'torch-2-14-1-cpu')
  await writeFile(join(root, 'recipes.json'), JSON.stringify({ version: 1, recipes: [recipe] }))
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
  let finish: (error: Error | null, stdout: string, stderr: string) => void = () => undefined
  mocks.execFile.mockImplementation((_command, _args, _options, callback) => { finish = callback; return child })
  const manager = new PythonEnvironments(root, root, join(root, 'recipes.json'), async () => undefined, async () => recipe.wheel.sha256)
  try {
    await manager.initialize()
    const task = manager.install(recipe.id, false)
    const failed = task.catch(error => error as Error)
    await vi.waitFor(() => expect(mocks.execFile).toHaveBeenCalled(), { timeout: 2000 })
    child.stdout.write('Downloading tokenizers.whl\n')
    expect(manager.operation?.detail).toBe('Downloading tokenizers.whl')
    expect(manager.operation?.startedAt).toBeGreaterThan(0)
    const args = mocks.execFile.mock.calls[0][1] as string[]
    const options = mocks.execFile.mock.calls[0][2]
    expect(args).toContain('--no-compile')
    expect(options.env.TEMP).toBe(join(root, 'pip-temp'))
    expect(options.env.TMP).toBe(options.env.TEMP)
    child.stderr.write('ERROR: dependency unavailable\n')
    finish(new Error('pip failed'), '', 'ERROR: dependency unavailable')
    expect(await failed).toBeInstanceOf(Error)
    expect(args).toContain('--no-cache-dir')
    const log = await readFile(join(root, `install-${recipe.id}.log`), 'utf8')
    expect(log).toContain('Downloading tokenizers.whl')
    expect(log).toContain('ERROR: dependency unavailable')
    expect(manager.operation).toBeNull()
    expect(manager.states()[0].installed).toBe(false)
    expect(mocks.probe).not.toHaveBeenCalled()
    expect(await readdir(root)).not.toContain('wheel-cache')
    expect(await readdir(root)).not.toContain('pip-temp')
  } finally { await rm(root, { recursive: true, force: true }); vi.clearAllMocks() }
})

it('keeps a partially downloaded wheel when the download fails so the next install resumes it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nola-install-cleanup-'))
  const recipe = JSON.parse(await readFile(resolve('build/runtime-recipes.json'), 'utf8')).recipes[0]
  await writeFile(join(root, 'recipes.json'), JSON.stringify({ version: 1, recipes: [recipe] }))
  let manager: PythonEnvironments
  manager = new PythonEnvironments(root, root, join(root, 'recipes.json'), async (_item, path, signal) => {
    await writeFile(path, 'partial wheel')
    signal.throwIfAborted()
    throw new Error('network failed')
  }, async () => recipe.wheel.sha256)
  try {
    await manager.initialize()
    await expect(manager.install(recipe.id, false)).rejects.toThrow('network failed')
    expect(await readdir(root)).toContain('wheel-cache')
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('cleans partially downloaded wheels when the user cancels', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nola-install-cleanup-'))
  const recipe = JSON.parse(await readFile(resolve('build/runtime-recipes.json'), 'utf8')).recipes[0]
  await writeFile(join(root, 'recipes.json'), JSON.stringify({ version: 1, recipes: [recipe] }))
  let manager: PythonEnvironments
  manager = new PythonEnvironments(root, root, join(root, 'recipes.json'), async (_item, path, signal) => {
    await writeFile(path, 'partial wheel')
    manager.cancel()
    signal.throwIfAborted()
    throw new Error('network failed')
  }, async () => recipe.wheel.sha256)
  try {
    await manager.initialize()
    await expect(manager.install(recipe.id, false)).rejects.toThrow('取消')
    expect(await readdir(root)).toEqual(['recipes.json'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('cleans interrupted install artifacts on startup and preserves user directories', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nola-startup-cleanup-'))
  const recipe = JSON.parse(await readFile(resolve('build/runtime-recipes.json'), 'utf8')).recipes[0]
  await writeFile(join(root, 'recipes.json'), JSON.stringify({ version: 1, recipes: [recipe] }))
  for (const name of ['wheel-cache', 'pip-temp', `staging-${recipe.id}-12345678-1234-1234-1234-123456789abc`, 'my-models']) {
    await mkdir(join(root, name)); await writeFile(join(root, name, 'large.bin'), 'data')
  }
  const manager = new PythonEnvironments(root, root, join(root, 'recipes.json'), async () => undefined, async () => '')
  try {
    await manager.initialize()
    expect((await readdir(root)).sort()).toEqual(['my-models', 'recipes.json'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('repairs a v1.2.3 recipe marker by keeping Torch and installing only the current requirements', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nola-runtime-upgrade-'))
  const recipe = JSON.parse(await readFile(resolve('build/runtime-recipes.json'), 'utf8')).recipes.find((item: { id: string }) => item.id === 'torch-2-14-1-cpu')
  const destination = join(root, recipe.id)
  const download = vi.fn(async () => { throw new Error('Torch must not be downloaded during a dependency-only upgrade') })
  await writeFile(join(root, 'recipes.json'), JSON.stringify({ version: 1, recipes: [recipe] }))
  await mkdir(join(destination, 'torch'), { recursive: true })
  await writeFile(join(destination, 'torch', '__init__.py'), 'legacy torch')
  await writeFile(join(destination, 'runtime-installed.json'), JSON.stringify({
    id: recipe.id, kind: 'python', backend: recipe.backend, torch: recipe.torchVersion, pythonAbi: recipe.pythonAbi,
  }))
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
  let audits = 0
  mocks.execFile.mockImplementation((_command, args: string[], _options, callback) => {
    const output = args.some(value => value.includes('NOLA_DEPENDENCY_AUDIT'))
      ? JSON.stringify(audits++ === 0 ? { missing: ['soxr>=0.3.2'], blocked: [], invalid: [] } : { missing: [], blocked: [], invalid: [] }) : ''
    queueMicrotask(() => { callback(null, output, ''); child.emit('close') })
    return child
  })
  mocks.probe.mockResolvedValue({ status: 'ready', backend: recipe.backend, version: recipe.torchVersion,
    xformersVersion: recipe.xformersVersion ?? '', path: destination, gpuAvailable: false, reason: '',
    qwenTtsCompatible: true, compressedTensorsCompatible: true })
  const manager = new PythonEnvironments(root, root, join(root, 'recipes.json'), download, async () => recipe.wheel.sha256)
  try {
    await manager.initialize()
    expect(manager.states()[0].installed).toBe(false)
    await manager.install(recipe.id, false)
    expect(download).not.toHaveBeenCalled()
    const args = mocks.execFile.mock.calls[0][1] as string[]
    expect(args).toContain('--no-deps')
    expect(args).toContain('--upgrade')
    expect(args).not.toContain(recipe.wheel.filename)
    expect(mocks.execFile.mock.calls.some(call => (call[1] as string[]).includes('soxr>=0.3.2'))).toBe(true)
    expect(await readFile(join(destination, 'torch', '__init__.py'), 'utf8')).toBe('legacy torch')
    expect(JSON.parse(await readFile(join(destination, 'runtime-installed.json'), 'utf8')).requirementsFingerprint).toMatch(/^[a-f0-9]{64}$/)

    const restarted = new PythonEnvironments(root, root, join(root, 'recipes.json'), download, async () => recipe.wheel.sha256)
    await restarted.initialize()
    expect(restarted.states()[0].installed).toBe(true)
  } finally { child.emit('close'); await rm(root, { recursive: true, force: true }); vi.clearAllMocks() }
})

it('keeps the v1.2.3 directory and marker when the dependency repair cannot validate new capabilities', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nola-runtime-upgrade-failure-'))
  const recipe = JSON.parse(await readFile(resolve('build/runtime-recipes.json'), 'utf8')).recipes.find((item: { id: string }) => item.id === 'torch-2-14-1-cpu')
  const destination = join(root, recipe.id)
  const legacyMarker = JSON.stringify({ id: recipe.id, kind: 'python', backend: recipe.backend, torch: recipe.torchVersion, pythonAbi: recipe.pythonAbi })
  await writeFile(join(root, 'recipes.json'), JSON.stringify({ version: 1, recipes: [recipe] }))
  await mkdir(join(destination, 'torch'), { recursive: true })
  await writeFile(join(destination, 'torch', '__init__.py'), 'legacy torch')
  await writeFile(join(destination, 'runtime-installed.json'), legacyMarker)
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
  mocks.execFile.mockImplementation((_command, args: string[], _options, callback) => {
    const output = args.some(value => value.includes('NOLA_DEPENDENCY_AUDIT'))
      ? JSON.stringify({ missing: [], blocked: [], invalid: ['librosa==1.0.0'] }) : ''
    queueMicrotask(() => { callback(null, output, ''); child.emit('close') })
    return child
  })
  const ready = { status: 'ready', backend: recipe.backend, version: recipe.torchVersion, xformersVersion: '',
    path: destination, gpuAvailable: false, reason: '' }
  mocks.probe.mockResolvedValue(ready)
  const manager = new PythonEnvironments(root, root, join(root, 'recipes.json'), vi.fn(), async () => recipe.wheel.sha256)
  try {
    await manager.initialize()
    await expect(manager.install(recipe.id, false)).rejects.toThrow('能力包验证失败')
    expect(await readFile(join(destination, 'runtime-installed.json'), 'utf8')).toBe(legacyMarker)
    expect(await readFile(join(destination, 'torch', '__init__.py'), 'utf8')).toBe('legacy torch')
    expect(manager.states()[0].installed).toBe(false)
  } finally { child.emit('close'); await rm(root, { recursive: true, force: true }); vi.clearAllMocks() }
})

it.each([false, true])('waits for pip to close before cleaning a cancelled installation (offline: %s)', async offline => {
  const root = await mkdtemp(join(tmpdir(), 'nola-pip-cancel-'))
  const recipe = JSON.parse(await readFile(resolve('build/runtime-recipes.json'), 'utf8')).recipes.find((r: { id: string }) => r.id === 'torch-2-14-1-cpu')
  await writeFile(join(root, 'recipes.json'), JSON.stringify({ version: 1, recipes: [recipe] }))
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
  let finish: (error: Error) => void = () => undefined
  mocks.execFile.mockImplementation((_command, _args, _options, callback) => { finish = callback; return child })
  const manager = new PythonEnvironments(root, root, join(root, 'recipes.json'), async (_item, path) => { await writeFile(path, 'wheel') }, async () => recipe.wheel.sha256)
  try {
    await manager.initialize()
    const task = manager.install(recipe.id, false, offline ? {
      wheelhouse: join(root, 'offline-wheels'), requirements: join(root, 'requirements.lock'), signal: new AbortController().signal,
    } : undefined).catch(error => error as Error)
    await vi.waitFor(() => expect(mocks.execFile).toHaveBeenCalled())
    manager.cancel()
    finish(new Error('aborted'))
    await expect(Promise.race([
      task.then(() => 'finished'), new Promise(resolve => setTimeout(() => resolve('waiting'), 50)),
    ])).resolves.toBe('waiting')
    expect(manager.operation).not.toBeNull()
    expect((await readdir(root)).some(name => name.startsWith(`staging-${recipe.id}-`))).toBe(true)
    child.emit('close')
    expect(await task).toBeInstanceOf(Error)
    expect(await readdir(root)).not.toContain('wheel-cache')
    expect(await readdir(root)).not.toContain('pip-temp')
  } finally { child.emit('close'); await rm(root, { recursive: true, force: true }); vi.clearAllMocks() }
})
