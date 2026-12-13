import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { link, lstat, mkdir, open, readFile, readdir, readlink, realpath, rename, rmdir, unlink } from 'node:fs/promises'
import { promisify } from 'node:util'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { inspectUnityDirectory, isValidUnityDirectoryPath } from './game-unity-directory'

const variants = ['mono-x64', 'mono-x86', 'il2cpp-x64'] as const
const variantSchema = z.enum(variants)
type Variant = typeof variants[number]
type Status = 'absent' | 'installed' | 'partial' | 'conflict' | 'unsupported' | 'bundleUnavailable'
export interface UnityInstallation {
  status: Status
  variant?: Variant
  conflicts: string[]
}

const metadataDir = '.nola-unity'
const configFile = metadataDir + '/session.json'
const safePath = z.string().min(1).max(1000).refine(value =>
  value.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part) &&
    !/[<>:"|?*\\\x00-\x1f]/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) &&
  value.split('/')[0].toLowerCase() !== metadataDir)
const bundleFile = z.object({ path: safePath, sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict()
const manifest = z.object({ version: z.literal(1), variant: variantSchema, files: z.array(bundleFile).min(1).max(8192) }).strict()
const sessionConfig = z.object({
  baseUrl: z.string().regex(/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/[0-9a-f]{64}$/)
    .refine(value => { try { return !!new URL(value).port } catch { return false } }),
  ugui: z.boolean(), textMeshPro: z.boolean(), maxCharacters: z.number().int().min(1).max(2500),
}).strict()
export type UnitySessionConfig = z.infer<typeof sessionConfig>

const fileId = z.string().regex(/^\d+:\d+$/)
const fileDigest = z.object({ id: fileId, sha256: bundleFile.shape.sha256 })
const journalSchema = z.object({
  version: z.literal(1), phase: z.enum(['preparing', 'installed', 'restoring']),
  rootId: fileId, executable: z.string(), variant: variantSchema, transaction: z.string().uuid(),
  files: z.array(bundleFile.extend({ id: fileId.optional() })).max(8192),
  directories: z.array(z.object({ name: z.union([z.literal(metadataDir), safePath]), id: fileId })),
  metadataId: fileId.optional(), configFiles: z.array(fileDigest).max(2),
  configPending: fileDigest.partial({ id: true }).optional(),
}).strict()
type Journal = z.infer<typeof journalSchema>
interface Options {
  receiptsDirectory?: string
  isRunning?(executable: string): Promise<boolean>
}

const operations = new Map<string, Promise<unknown>>()
const pathKey = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value
function serialize<T>(directory: string, work: () => Promise<T>): Promise<T> {
  const key = pathKey(path.resolve(directory))
  const prior = operations.get(key) ?? Promise.resolve()
  const next = prior.catch(() => {}).then(work)
  operations.set(key, next)
  return next.finally(() => { if (operations.get(key) === next) operations.delete(key) })
}
function missing(error: unknown) { return (error as NodeJS.ErrnoException).code === 'ENOENT' }
function status(status: Status, variant?: Variant, conflicts: string[] = []): UnityInstallation { return { status, variant, conflicts } }
function hash(text: string) { return createHash('sha256').update(text).digest('hex') }
async function fileHash(file: string) {
  const digest = createHash('sha256')
  for await (const data of createReadStream(file)) digest.update(data)
  return digest.digest('hex')
}

async function info(file: string) {
  try { return await lstat(file, { bigint: true }) } catch (error) {
    if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error
  }
}
function identity(stat: { dev: bigint; ino: bigint }) { return stat.dev + ':' + stat.ino }
function parents(file: string) {
  const result = [file]
  while (path.dirname(result[0]) !== result[0]) result.unshift(path.dirname(result[0]))
  return result
}

function windowsCheck(script: string, payload: unknown): Promise<string> {
  const command = '[Console]::InputEncoding = [Text.Encoding]::UTF8; $ErrorActionPreference = "Stop"; ' +
    '$data = [Console]::In.ReadToEnd() | ConvertFrom-Json; ' + script
  return new Promise((resolve, reject) => {
    const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const child = execFile(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 20_000, maxBuffer: 64_000 }, (error, stdout) => error ? reject(error) : resolve(stdout.trim()))
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(payload))
  })
}

async function linkedPaths(files: string[]) {
  if (!files.length) return new Set<string>()
  const all = [...new Set(files.flatMap(parents))]
  if (process.platform !== 'win32') {
    const links = new Set<string>()
    for (const item of all) {
      if (links.has(path.dirname(item)) || (await info(item))?.isSymbolicLink()) links.add(item)
    }
    return links
  }
  const result = await windowsCheck(
    '$links = for ($i = 0; $i -lt $data.paths.Count; $i++) { $p = $data.paths[$i];' +
    ' if ([IO.File]::Exists($p) -or [IO.Directory]::Exists($p)) {' +
    ' if (([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) -ne 0) { $i } } }; $links -join ","', { paths: all })
  return new Set(result ? result.split(',').map(index => all[Number(index)]) : [])
}
async function checkPaths(files: string[]) {
  if ((await linkedPaths(files)).size) throw new Error('unityDirectoryLinked')
}

async function unixRunning(executable: string) {
  if (process.platform === 'darwin') {
    const { stdout } = await promisify(execFile)('/bin/ps', ['-Aww', '-o', 'comm='], { timeout: 5000 })
    return stdout.split('\n').some(name => name.trim() === executable)
  }
  for (const pid of await readdir('/proc')) {
    if (!/^\d+$/.test(pid)) continue
    try {
      if (await readlink('/proc/' + pid + '/exe') === executable) return true
    } catch (error) {
      // Other users' processes and processes that exited during enumeration.
      if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'EACCES') throw error
    }
  }
  return false
}

async function assertStopped(executable: string, options: Options) {
  const running = options.isRunning ? await options.isRunning(executable)
    : process.platform !== 'win32' ? await unixRunning(executable) : (await windowsCheck(
    '$name = [IO.Path]::GetFileNameWithoutExtension($data.exe); foreach ($p in [Diagnostics.Process]::GetProcessesByName($name)) {' +
    ' try { $actual = $p.MainModule.FileName; if (!$actual -or $actual -eq $data.exe) { "busy"; return } } catch { "busy"; return }' +
    ' finally { $p.Dispose() } }; "idle"', { exe: executable })) !== 'idle'
  if (running) throw new Error('unityGameRunning')
}

async function context(directory: string, options: Options) {
  if (!isValidUnityDirectoryPath(directory)) return
  const root = path.resolve(directory)
  const checked = await inspectUnityDirectory(root)
  if (checked.status !== 'recognized') return
  if (process.platform !== 'win32' && (checked.runtime !== 'mono' || checked.architecture !== 'x64')) return
  const parsed = variantSchema.safeParse(checked.runtime + '-' + checked.architecture)
  if (!parsed.success) return
  const dir = options.receiptsDirectory ?? path.join((await import('electron')).app.getPath('userData'), 'unity-installations')
  const receipt = path.join(dir, hash(pathKey(await realpath(root))) + '.json')
  const rootId = identity(await lstat(root, { bigint: true }))
  return { root, rootId, receipt, variant: parsed.data, checked }
}
type Context = NonNullable<Awaited<ReturnType<typeof context>>>

async function readJournal(ctx: Context): Promise<Journal | undefined> {
  let raw: string
  try { raw = await readFile(ctx.receipt, 'utf8') } catch (error) { if (missing(error)) return; throw error }
  const journal = journalSchema.parse(JSON.parse(raw))
  if (journal.rootId !== ctx.rootId ||
    pathKey(journal.executable) !== pathKey(ctx.checked.executable)) throw new Error('unityInstallationIdentityChanged')
  return journal
}

async function writeJournal(ctx: Context, journal: Journal, first = false) {
  await mkdir(path.dirname(ctx.receipt), { recursive: true })
  const temporary = ctx.receipt + '.' + randomUUID() + '.tmp'
  const handle = await open(temporary, 'wx')
  try { await handle.writeFile(JSON.stringify(journal)); await handle.sync() } finally { await handle.close() }
  try {
    if (first) await link(temporary, ctx.receipt)
    else await rename(temporary, ctx.receipt)
  } finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error }) }
}

async function readBundle(bundleRoot: string, variant: Variant) {
  const directory = path.resolve(bundleRoot, variant)
  const file = path.join(directory, 'manifest.json')
  const stat = await info(file)
  if (!stat) return
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 8_000_000n) throw new Error('unityBundleInvalid')
  const data = manifest.parse(JSON.parse(await readFile(file, 'utf8')))
  const names = new Set(data.files.map(item => item.path.toLowerCase()))
  const loader = process.platform === 'win32' ? ['winhttp.dll', 'doorstop_config.ini']
    : ['run_bepinex.sh', process.platform === 'darwin' ? 'libdoorstop.dylib' : 'libdoorstop.so']
  if (data.variant !== variant || names.size !== data.files.length || !names.has('bepinex/plugins/nola.gameunity.dll') ||
      !loader.every(name => names.has(name))) throw new Error('unityBundleInvalid')
  return { directory, files: data.files }
}

const stage = (ctx: Context, journal: Journal, index: number) =>
  path.join(ctx.root, metadataDir, journal.transaction + '-' + index + '.stage')

async function owned(file: string, entry: Journal['files'][number]) {
  const stat = await info(file)
  return !!stat && stat.isFile() && !stat.isSymbolicLink() && identity(stat) === entry.id && await fileHash(file) === entry.sha256
}

async function externalConflicts(ctx: Context, extra: string[] = []) {
  const conflicts: string[] = []
  const markers = new Set([...ctx.checked.components, ...extra, metadataDir])
  for (const name of markers) {
    if (name.toLowerCase() !== 'bepinex' && await info(path.join(ctx.root, name))) conflicts.push(name)
  }
  const bep = path.join(ctx.root, 'BepInEx')
  const stat = await info(bep)
  if (!stat) return conflicts
  if (!stat.isDirectory() || stat.isSymbolicLink() || (await linkedPaths([bep])).size) return [...conflicts, 'BepInEx']
  const children = await readdir(bep, { withFileTypes: true })
  const directories = []
  const inert = new Set(['config', 'cache', 'interop', 'unity-libs'])
  for (const entry of children) {
    const name = entry.name.toLowerCase()
    const relative = 'BepInEx/' + entry.name
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      if (['core', 'plugins', 'patchers'].includes(name)) directories.push(relative)
      else if (!inert.has(name)) conflicts.push(relative)
    } else if (!entry.isFile() || !/^(logoutput|errorlog)\.log(?:\.\d+)?$/.test(name)) conflicts.push(relative)
  }
  const links = await linkedPaths(children.map(child => path.join(bep, child.name)))
  for (const linked of links) conflicts.push(path.relative(ctx.root, linked))
  let level = directories
  let count = 0
  while (level.length && !conflicts.length) {
    const next: string[] = []
    for (const relative of level) {
      const entries = await readdir(path.join(ctx.root, relative), { withFileTypes: true })
      for (const entry of entries) {
        count++
        if (count > 2048) return [...conflicts, relative]
        const child = relative + '/' + entry.name
        if (entry.isDirectory() && !entry.isSymbolicLink()) next.push(child)
        else conflicts.push(child)
      }
    }
    if (next.length) {
      const nestedLinks = await linkedPaths(next.map(name => path.join(ctx.root, name)))
      for (const linked of nestedLinks) conflicts.push(path.relative(ctx.root, linked))
    }
    level = next
  }
  return conflicts
}

async function state(ctx: Context, bundleRoot?: string): Promise<UnityInstallation> {
  const journal = await readJournal(ctx)
  if (!journal) {
    const conflicts = await externalConflicts(ctx)
    if (conflicts.length) return status('conflict', ctx.variant, conflicts)
    if (bundleRoot && !(await readBundle(bundleRoot, ctx.variant))) return status('bundleUnavailable', ctx.variant)
    return status('absent', ctx.variant)
  }
  if (journal.variant !== ctx.variant) return status('partial', journal.variant)
  const links = await linkedPaths(journal.files.map(item => path.join(ctx.root, item.path)))
  if (parents(ctx.root).some(parent => links.has(parent))) throw new Error('unityDirectoryLinked')
  const conflicts: string[] = []
  for (const item of journal.files) {
    const target = path.join(ctx.root, item.path)
    if (parents(target).some(parent => links.has(parent)) || (journal.phase === 'installed' || await info(target)) && !(await owned(target, item))) conflicts.push(item.path)
  }
  return status(conflicts.length || journal.phase !== 'installed' ? 'partial' : 'installed', ctx.variant, conflicts)
}

export async function getUnityInstallation(directory: string, bundleRoot?: string, options: Options = {}): Promise<UnityInstallation> {
  return serialize(directory, async () => {
    const ctx = await context(directory, options)
    return ctx ? state(ctx, bundleRoot) : status('unsupported')
  })
}

async function removeConfig(ctx: Context, journal: Journal) {
  const file = path.join(ctx.root, configFile)
  const stat = await info(file)
  if (!stat) return true
  if (!stat.isFile() || stat.isSymbolicLink()) return false
  const digest = await fileHash(file)
  if (!journal.configFiles.some(entry => entry.id === identity(stat) && entry.sha256 === digest)) return false
  await unlink(file)
  return true
}

function configTemporary(ctx: Context, journal: Journal) { return path.join(ctx.root, metadataDir, journal.transaction + '.config.tmp') }

async function clearPendingConfig(ctx: Context, journal: Journal) {
  const file = configTemporary(ctx, journal)
  const stat = await info(file)
  if (stat) {
    const pending = journal.configPending
    if (!pending || !stat.isFile() || stat.isSymbolicLink() || (pending.id ? identity(stat) !== pending.id : stat.size !== 0n)) return false
    await unlink(file)
  }
  delete journal.configPending
  return true
}

async function rollback(ctx: Context, journal: Journal): Promise<UnityInstallation> {
  const paths = journal.files.map(item => path.join(ctx.root, item.path))
  const stages = journal.files.map((_, i) => stage(ctx, journal, i))
  const links = await linkedPaths([...paths, ...stages, path.join(ctx.root, configFile), configTemporary(ctx, journal)])
  const linked = (file: string) => parents(file).some(parent => links.has(parent))
  if (linked(ctx.root)) throw new Error('unityDirectoryLinked')
  journal.phase = 'restoring'
  await writeJournal(ctx, journal)
  const conflicts: string[] = []
  if (linked(configTemporary(ctx, journal)) || !(await clearPendingConfig(ctx, journal))) conflicts.push(path.relative(ctx.root, configTemporary(ctx, journal)))
  if (linked(path.join(ctx.root, configFile)) || !(await removeConfig(ctx, journal))) conflicts.push(configFile)
  for (let i = journal.files.length - 1; i >= 0; i--) {
    const file = journal.files[i]
    const target = paths[i]
    if (linked(target)) conflicts.push(file.path)
    else if (await info(target)) {
      if (await owned(target, file)) await unlink(target)
      else conflicts.push(file.path)
    }
    const temporary = stages[i]
    if (linked(temporary)) { conflicts.push(path.relative(ctx.root, temporary)); continue }
    const staged = await info(temporary)
    if (staged) {
      if (staged.isFile() && !staged.isSymbolicLink() && (file.id ? identity(staged) === file.id : staged.size === 0n)) await unlink(temporary)
      else conflicts.push(path.relative(ctx.root, temporary))
    }
  }
  for (const dir of [...journal.directories].reverse()) {
    const directory = path.join(ctx.root, dir.name)
    if (linked(directory)) continue
    const stat = await info(directory)
    if (!stat) continue
    if (!stat.isDirectory() || identity(stat) !== dir.id) { conflicts.push(dir.name); continue }
    try { await rmdir(directory) } catch (error) {
      if (!missing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error
    }
  }
  if (conflicts.length) return status('partial', ctx.variant, conflicts)
  await unlink(ctx.receipt)
  const remaining = await externalConflicts(ctx, journal.directories.map(item => item.name.split('/')[0]))
  return status(remaining.length ? 'conflict' : 'absent', ctx.variant, remaining)
}

export async function prepareUnityInstallation(directory: string, bundleRoot: string, options: Options = {}): Promise<UnityInstallation> {
  return serialize(directory, async () => {
    const ctx = await context(directory, options)
    if (!ctx) return status('unsupported')
    const initial = await state(ctx, bundleRoot)
    if (initial.status !== 'absent') return initial
    const bundle = await readBundle(bundleRoot, ctx.variant)
    if (!bundle) return status('bundleUnavailable', ctx.variant)
    const targets = bundle.files.map(item => path.join(ctx.root, item.path))
    const sources = bundle.files.map(item => path.join(bundle.directory, item.path))
    const top = new Set(bundle.files.map(item => item.path.split('/')[0]))
    const directories = new Set<string>([metadataDir])
    for (const file of bundle.files) {
      const parts = file.path.split('/')
      for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join('/'))
    }
    await checkPaths([...targets, ...sources, path.join(ctx.root, metadataDir), path.join(bundle.directory, 'manifest.json')])
    const conflicts: string[] = []
    for (const name of top) if (name.toLowerCase() !== 'bepinex' && await info(path.join(ctx.root, name))) conflicts.push(name)
    const reused = new Set<string>()
    for (const name of directories) {
      if (name.split('/')[0].toLowerCase() !== 'bepinex') continue
      const stat = await info(path.join(ctx.root, name))
      if (!stat) continue
      if (stat.isDirectory() && !stat.isSymbolicLink()) reused.add(name)
      else conflicts.push(name)
    }
    for (const file of bundle.files) {
      if (file.path.toLowerCase().startsWith('bepinex/') && await info(path.join(ctx.root, file.path))) conflicts.push(file.path)
    }
    if (conflicts.length) return status('conflict', ctx.variant, conflicts)
    await assertStopped(ctx.checked.executable, options)
    const journal: Journal = {
      version: 1, phase: 'preparing', rootId: ctx.rootId, executable: ctx.checked.executable, variant: ctx.variant,
      transaction: randomUUID(), files: bundle.files, directories: [], configFiles: [],
    }
    await writeJournal(ctx, journal, true)
    try {
      for (const name of directories) {
        if (reused.has(name)) continue
        await mkdir(path.join(ctx.root, name))
        const id = identity(await lstat(path.join(ctx.root, name), { bigint: true }))
        journal.directories.push({ name, id })
        if (name === metadataDir) journal.metadataId = id
        await writeJournal(ctx, journal)
      }
      for (let i = 0; i < journal.files.length; i++) {
        const temporary = stage(ctx, journal, i)
        const handle = await open(temporary, 'wx', journal.files[i].path === 'run_bepinex.sh' ? 0o755 : 0o644)
        try { journal.files[i].id = identity(await handle.stat({ bigint: true })) } finally { await handle.close() }
      }
      await writeJournal(ctx, journal)
      for (let i = 0; i < journal.files.length; i++) {
        const temporary = stage(ctx, journal, i)
        await pipeline(createReadStream(sources[i]), createWriteStream(temporary, { flags: 'r+' }))
        if (await fileHash(temporary) !== journal.files[i].sha256) throw new Error('unityBundleHashMismatch')
      }
      await assertStopped(ctx.checked.executable, options)
      for (let i = 0; i < targets.length; i++) await link(stage(ctx, journal, i), targets[i])
      for (let i = 0; i < targets.length; i++) await unlink(stage(ctx, journal, i))
      journal.phase = 'installed'
      await writeJournal(ctx, journal)
      return status('installed', ctx.variant)
    } catch (error) {
      await assertStopped(ctx.checked.executable, options)
      await rollback(ctx, journal)
      throw error
    }
  })
}

export async function restoreUnityInstallation(directory: string, options: Options = {}): Promise<UnityInstallation> {
  return serialize(directory, async () => {
    const ctx = await context(directory, options)
    if (!ctx) return status('unsupported')
    const journal = await readJournal(ctx)
    if (!journal) return state(ctx)
    await assertStopped(ctx.checked.executable, options)
    return rollback(ctx, journal)
  })
}

export async function writeUnitySessionConfig(directory: string, config: UnitySessionConfig | null, options: Options = {}): Promise<void> {
  return serialize(directory, async () => {
    const ctx = await context(directory, options)
    if (!ctx) throw new Error('unityInstallationUnavailable')
    const journal = await readJournal(ctx)
    if (journal?.phase !== 'installed') throw new Error('unityInstallationUnavailable')
    const file = path.join(ctx.root, configFile)
    const temporary = configTemporary(ctx, journal)
    await checkPaths([file, temporary])
    const metadata = await info(path.dirname(file))
    if (!metadata?.isDirectory() || identity(metadata) !== journal.metadataId || !(await clearPendingConfig(ctx, journal))) throw new Error('unitySessionConfigConflict')
    if (config === null) {
      if (!(await removeConfig(ctx, journal))) throw new Error('unitySessionConfigConflict')
      journal.configFiles = []
      await writeJournal(ctx, journal)
      return
    }
    const data = JSON.stringify(sessionConfig.parse(config))
    const stat = await info(file)
    if (stat) {
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('unitySessionConfigConflict')
      const digest = await fileHash(file)
      if (!journal.configFiles.some(entry => entry.sha256 === digest && entry.id === identity(stat))) throw new Error('unitySessionConfigConflict')
    }
    const nextHash = hash(data)
    journal.configPending = { sha256: nextHash }
    await writeJournal(ctx, journal)
    const handle = await open(temporary, 'wx', 0o600)
    let nextFile: { id: string; sha256: string }
    try {
      nextFile = { id: identity(await handle.stat({ bigint: true })), sha256: nextHash }
      journal.configPending = nextFile
      journal.configFiles = [...journal.configFiles.filter(entry => stat && entry.id === identity(stat)), nextFile]
      await writeJournal(ctx, journal)
      await handle.writeFile(data)
      await handle.sync()
    } finally { await handle.close() }
    try {
      if (stat) await rename(temporary, file)
      else await link(temporary, file)
      journal.configFiles = [nextFile]
      await clearPendingConfig(ctx, journal)
      await writeJournal(ctx, journal)
    } catch (error) {
      await clearPendingConfig(ctx, journal)
      throw error
    }
  })
}
