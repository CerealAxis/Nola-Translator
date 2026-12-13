import { cleanupRuntimeArtifacts, removeRuntimeArtifact, renameRuntimeDirectory } from './runtime-files'
import { logDiagnostic, processFailure } from './session-log'
import { createHash, randomUUID } from 'node:crypto'
import { access, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { finished } from 'node:stream/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { z } from 'zod'
import { compatibleRuntimeWheel, platformRuntimes, runtimeRecipeSchema, type RuntimeRecipe, type RuntimeRecipeState, type RuntimeSnapshot } from '../shared/compute'
import type { NetworkSettings } from '../shared/settings'
import { pypiIndexUrls, pytorchWheelUrls, PYPI_MIRROR_OFF, PYTORCH_WHEEL_MIRROR_OFF } from '../shared/pypi-mirrors'
import { isMainlandChina } from './network-region'
import { probeLocalEngine, pythonModules } from './local-runtimes'
import { pythonExecutable } from './python-runtime-paths'
import { offlinePipArguments } from './offline-runtimes'

const PYPI_INDEX = 'https://pypi.org/simple/'
const WHEEL_DOWNLOAD_ATTEMPTS = 3
const PIP_INSTALL_TIMEOUT_MS = 60 * 60_000
const recipesSchema = z.object({ version: z.literal(1), recipes: z.array(runtimeRecipeSchema).max(256) })
const dependencyAuditSchema = z.object({ missing: z.array(z.string()), blocked: z.array(z.string()), invalid: z.array(z.string()) })
const DEPENDENCY_AUDIT = `# NOLA_DEPENDENCY_AUDIT
import json, sys
from importlib.metadata import distributions
from pip._vendor.packaging.requirements import Requirement
from pip._vendor.packaging.utils import canonicalize_name
paths, roots = json.loads(sys.argv[1]), json.loads(sys.argv[2])
sys.path[:0] = paths
installed = {}
for dist in distributions(path=paths):
    name = canonicalize_name(dist.metadata.get('Name', ''))
    if name and name not in installed:
        installed[name] = dist
protected = {'torch', 'torchvision', 'torchaudio', 'torch-directml', 'xformers'}
missing, blocked, seen = set(), set(), {}
queue = [(Requirement(value), {''}) for value in roots]
while queue:
    requirement, parent_extras = queue.pop()
    if requirement.marker and not any(requirement.marker.evaluate({'extra': extra}) for extra in parent_extras):
        continue
    name = canonicalize_name(requirement.name)
    dist = installed.get(name)
    if dist is None or requirement.specifier and not requirement.specifier.contains(dist.version, prereleases=True):
        (blocked if name in protected else missing).add(str(requirement))
        continue
    active_extras = {''} | set(requirement.extras)
    new_extras = active_extras - seen.get(name, set())
    if not new_extras:
        continue
    seen.setdefault(name, set()).update(new_extras)
    for value in dist.requires or []:
        queue.append((Requirement(value), new_extras))
invalid = []
if not missing and not blocked:
    checks = [('librosa', 'librosa', '1.0.0')]
    if any(canonicalize_name(Requirement(value).name) == 'compressed-tensors' for value in roots):
        checks.append(('compressed_tensors', 'compressed-tensors', '0.19.0'))
    for module, package, expected in checks:
        try:
            __import__(module)
            if installed[package].version != expected:
                invalid.append(f'{package}=={expected}')
        except Exception:
            invalid.append(f'{package}=={expected}')
print(json.dumps({'missing': sorted(missing), 'blocked': sorted(blocked), 'invalid': sorted(invalid)}))`
type Download = (wheel: RuntimeRecipe['wheel'], path: string, signal: AbortSignal, progress: (bytes: number) => void) => Promise<void>
type Verify = (path: string, signal: AbortSignal) => Promise<string>
type Wheel = RuntimeRecipe['wheel']
/** `bytes` is the size the manifest declares, so a mirror answering with an HTML portal page is rejected. */
type Probe = (url: string, bytes: number, signal: AbortSignal) => Promise<boolean>

function indexVisionDigest(recipe: RuntimeRecipe): string | undefined {
  if (!recipe.requirements.some(requirement => requirement.startsWith('compressed-tensors=='))) return undefined
  return recipe.companions.find(wheel => wheel.filename.startsWith('torchvision-'))?.sha256
}

function requirementsFingerprint(recipe: RuntimeRecipe): string {
  const requirements = [...recipe.requirements]
  const vision = indexVisionDigest(recipe)
  if (vision) requirements.push(`torchvision:${vision}`)
  return createHash('sha256').update(requirements.sort().join('\n')).digest('hex')
}

/** Install only libraries; every combination shares the app's Python 3.12 interpreter. */
export class PythonEnvironments {
  recipes: RuntimeRecipe[] = []
  operation: RuntimeSnapshot['operation'] = null
  lastError: string | null = null
  private installedIds = new Set<string>()
  private controller: AbortController | null = null
  constructor(private readonly directory: string, private readonly baseDirectory: string,
    private readonly recipesPath: string, private readonly download: Download, private readonly digest: Verify,
    private readonly network?: () => NetworkSettings, private readonly probe?: Probe) {}
  private inside(name: string): string {
    const target = resolve(this.directory, name)
    const path = relative(resolve(this.directory), target)
    if (!path || path.startsWith('..') || isAbsolute(path)) throw new Error('组件路径无效')
    return target
  }
  async initialize(): Promise<void> {
    const source = platformRuntimes ? { version: 1, recipes: platformRuntimes.recipes }
      : JSON.parse((await readFile(this.recipesPath, 'utf8')).replace(/^\uFEFF/, ''))
    this.recipes = recipesSchema.parse(source).recipes.filter(recipe =>
      [recipe.wheel, ...recipe.companions].every(item => compatibleRuntimeWheel(item.filename)))
    const names = await readdir(this.directory).catch(() => [] as string[])
    for (const recipe of this.recipes) {
      const destination = this.inside(recipe.id)
      if (!await access(destination).then(() => true, () => false)) {
        for (const name of names.filter(n => n.startsWith(`backup-${recipe.id}-`))) {
          try {
            const backup = this.inside(name)
            const marker = JSON.parse(await readFile(join(backup, 'runtime-installed.json'), 'utf8'))
            if (marker.id !== recipe.id || marker.kind !== 'python') continue
            await renameRuntimeDirectory(backup, destination)
            break
          } catch { /* Leave unrecognized legacy installations untouched. */ }
        }
      }
      try {
        const marker = JSON.parse(await readFile(join(destination, 'runtime-installed.json'), 'utf8'))
        if (marker.id === recipe.id && marker.kind === 'python' && marker.requirementsFingerprint === requirementsFingerprint(recipe)) {
          this.installedIds.add(recipe.id)
        }
      } catch { /* Installation records, rather than folder names, grant repair ownership. */ }
    }
    await cleanupRuntimeArtifacts(this.directory, this.recipes.map(recipe => recipe.id), true)
  }
  states(): RuntimeRecipeState[] {
    return this.recipes.map(recipe => ({ ...recipe, installed: this.installedIds.has(recipe.id), available: true, reason: '' }))
  }
  has(id: string): boolean { return this.recipes.some(r => r.id === id) }
  isInstalled(id: string): boolean { return this.installedIds.has(id) }
  directoryFor(id: string): string { return this.inside(id) }
  async uninstall(id: string): Promise<void> {
    if (!this.has(id)) throw new Error('安装组合不存在')
    await removeRuntimeArtifact(this.directory, this.inside(id))
    this.installedIds.delete(id)
  }
  cancel(): void { this.controller?.abort() }
  async install(id: string, repair: boolean, offline?: { wheelhouse: string; requirements: string; signal: AbortSignal },
    onOutput?: (chunk: string) => void): Promise<void> {
    if (this.operation) throw new Error('已有组件安装任务')
    const state = this.states().find(r => r.id === id)
    if (!state) throw new Error('安装组合不存在')
    if (state.installed && !repair) return
    const destination = this.inside(id)
    const requirementsOnly = await this.canRepairRequirements(state, destination)
    const controller = new AbortController()
    const abort = (): void => controller.abort()
    offline?.signal.throwIfAborted()
    offline?.signal.addEventListener('abort', abort, { once: true })
    this.controller = controller
    this.lastError = null
    const wheels = requirementsOnly ? [] : [state.wheel, ...state.companions]
    this.operation = { id, phase: 'download', bytes: 0, totalBytes: wheels.reduce((n, w) => n + w.bytes, 0), startedAt: Date.now() }
    const cache = this.inside('wheel-cache')
    const staging = this.inside(`staging-${id}-${randomUUID()}`)
    const backup = this.inside(`backup-${id}-${randomUUID()}`)
    let movedOld = false
    let partialWheel = false
    try {
      const network = this.network?.()
      let artifacts: string[]
      if (offline) {
        artifacts = []
      } else {
        await mkdir(cache, { recursive: true })
        artifacts = []
        let completed = 0
        for (const item of wheels) {
          // Different CUDA builds of xFormers may share a filename; their hashes identify the cache.
          const folder = join(cache, item.sha256)
          await mkdir(folder, { recursive: true })
          const wheel = join(folder, item.filename)
          // Resolved once so every retry resumes the same partial file instead of restarting on another source.
          const url = await this.resolveWheelUrl(item, network, controller.signal)
          for (let attempt = 1; ; attempt++) {
            try {
              await this.download({ ...item, url }, wheel, controller.signal, bytes => { if (this.operation) this.operation.bytes = completed + bytes })
              break
            } catch (error) {
              // A cancelled download leaves a fragment nobody asked to resume; an exhausted one is
              // worth keeping so the next install continues from the bytes already on disk.
              if (!controller.signal.aborted && attempt >= WHEEL_DOWNLOAD_ATTEMPTS) partialWheel = true
              if (controller.signal.aborted || attempt >= WHEEL_DOWNLOAD_ATTEMPTS) throw error
              logDiagnostic('runtime.python-wheel-download.retry', { url, attempt, ...processFailure(error) })
            }
          }
          this.operation.phase = 'verify'
          if (await this.digest(wheel, controller.signal) !== item.sha256) {
            await rm(wheel, { force: true })
            throw new Error('组件下载校验失败，请重试安装')
          }
          artifacts.push(wheel)
          completed += item.bytes
          this.operation.phase = 'download'
        }
      }
      if (requirementsOnly) await cp(destination, staging, { recursive: true, force: false, errorOnExist: true })
      else await mkdir(staging, { recursive: true })
      this.operation.phase = 'prepare'
      if (offline) {
        let childClosed: Promise<void> | undefined
        try {
          await new Promise<void>((resolveInstall, reject) => {
            const child = execFile(pythonExecutable(this.baseDirectory), [...offlinePipArguments('install', offline.wheelhouse, offline.requirements, staging),
              ...(requirementsOnly ? ['--upgrade'] : [])],
              { windowsHide: true, signal: controller.signal, timeout: 30 * 60_000, maxBuffer: 4 * 1024 * 1024,
                env: { ...process.env, PYTHONUTF8: '1', PIP_CONFIG_FILE: process.platform === 'win32' ? 'nul' : '/dev/null' } }, error => error ? reject(error) : resolveInstall())
            childClosed = new Promise<void>(resolveClosed => { child.once('close', () => resolveClosed()) })
            if (onOutput) {
              for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', onOutput)
            }
          })
        } finally {
          if (controller.signal.aborted) await childClosed
        }
      } else await this.installLibraries(state, artifacts, staging, controller.signal, requirementsOnly, onOutput)
      this.operation.phase = 'check'
      const actual = await probeLocalEngine(pythonExecutable(this.baseDirectory), staging)
      if (actual.status !== 'ready' || actual.backend !== state.backend || actual.version.split('+')[0] !== state.torchVersion ||
        (state.xformersVersion && actual.xformersVersion !== state.xformersVersion) ||
        (indexVisionDigest(state) && actual.indexTranslateCompatible !== true)) {
        throw new Error(actual.reason || '安装后的组件版本或后端与所选组合不一致')
      }
      if (requirementsOnly && process.platform === 'win32' && (actual.qwenTtsCompatible !== true || state.requirements.includes('compressed-tensors==0.19.0')
        && actual.compressedTensorsCompatible !== true)) throw new Error('升级后的组件依赖验证失败')
      controller.signal.throwIfAborted()
      await writeFile(join(staging, 'runtime-installed.json'), JSON.stringify({ id, kind: 'python', backend: state.backend,
        torch: actual.version, xformersVersion: actual.xformersVersion, pythonAbi: state.pythonAbi,
        requirementsFingerprint: requirementsFingerprint(state) }), 'utf8')
      try {
        await access(destination)
        const marker = JSON.parse(await readFile(join(destination, 'runtime-installed.json'), 'utf8'))
        if (marker.id !== id || marker.kind !== 'python') throw new Error('目标目录不属于软件安装的组件，不能覆盖')
        await renameRuntimeDirectory(destination, backup)
        movedOld = true
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      try { await renameRuntimeDirectory(staging, destination) }
      catch (error) { if (movedOld) await renameRuntimeDirectory(backup, destination); throw error }
      this.installedIds.add(id)
      if (movedOld) await rm(backup, { recursive: true, force: true }).catch(() => undefined)
    } catch (error) {
      logDiagnostic('runtime.python-install.failed', { id, phase: this.operation?.phase, cancelled: controller.signal.aborted, ...processFailure(error) })
      const pipTimedOut = this.operation?.phase === 'prepare' && isProcessTimeout(error)
      this.lastError = controller.signal.aborted ? '安装已取消'
        : pipTimedOut ? `PYTORCH_DEPENDENCY_TIMEOUT: ${error instanceof Error ? error.message : String(error)}`
          : String(error)
      throw new Error(this.lastError)
    } finally {
      // Startup removes wheel-cache through cleanupRuntimeArtifacts, so a retained fragment never
      // outlives the session that produced it.
      const temporary = partialWheel ? [staging, this.inside('pip-temp')] : [staging, cache, this.inside('pip-temp')]
      for (const artifact of temporary) {
        await removeRuntimeArtifact(this.directory, artifact).catch(error => {
          this.lastError = `${this.lastError ? `${this.lastError}；` : ''}安装临时文件清理失败：${String(error)}`
        })
      }
      this.operation = null
      this.controller = null
      offline?.signal.removeEventListener('abort', abort)
    }
  }

  private async canRepairRequirements(state: RuntimeRecipe, destination: string): Promise<boolean> {
    try {
      const marker = JSON.parse(await readFile(join(destination, 'runtime-installed.json'), 'utf8'))
      if (marker.id !== state.id || marker.kind !== 'python' || marker.requirementsFingerprint === requirementsFingerprint(state)) return false
      const actual = await probeLocalEngine(pythonExecutable(this.baseDirectory), destination)
      return actual.status === 'ready' && actual.backend === state.backend && actual.version.split('+')[0] === state.torchVersion
        && (!state.xformersVersion || actual.xformersVersion === state.xformersVersion)
        && (!indexVisionDigest(state) || actual.indexTranslateCompatible === true)
    } catch { return false }
  }

  private async installLibraries(state: RuntimeRecipe, artifacts: string[], staging: string, signal: AbortSignal,
    requirementsOnly = false, onOutput?: (chunk: string) => void): Promise<void> {
    const temporary = this.inside('pip-temp')
    await mkdir(temporary, { recursive: true })
    const log = createWriteStream(this.inside(`install-${state.id}.log`))
    const logDone = finished(log).catch((error: unknown) => error)
    // `--isolated` together with PIP_CONFIG_FILE set to the null device discards whatever pip.conf the machine
    // carries, so the flag below is the only route a configured proxy can take into pip.
    const network = this.network?.()
    const pypiMirror = network?.pypiMirrorUrl ?? PYPI_MIRROR_OFF
    const useMirrors = pypiMirror !== PYPI_MIRROR_OFF
      && (pypiMirror !== 'auto' || await isMainlandChina())
    const indexes = useMirrors ? pypiIndexUrls(pypiMirror) : [PYPI_INDEX]
    const proxy = network?.proxyForPip ? network.proxyUrl.trim() : ''
    const installDeadline = Date.now() + PIP_INSTALL_TIMEOUT_MS
    let childClosed: Promise<void> | undefined
    const runPip = (pipIndex: string, packages: string[], includeArtifacts: boolean): Promise<void> => new Promise((resolveInstall, reject) => {
        // Same-volume temporary files avoid copying the whole CUDA package a second time.
        // Compile only imported modules at runtime, rather than every dependency during installation.
        const child = execFile(pythonExecutable(this.baseDirectory), ['-I', '-u', '-m', 'pip', '--isolated', 'install',
          '--disable-pip-version-check', '--no-warn-script-location', '--no-cache-dir', '--no-compile', '--progress-bar', 'off', '--retries', '10', '--timeout', '120', '--target', staging,
          ...(requirementsOnly ? ['--no-deps', '--upgrade'] : []),
          '--index-url', pipIndex,
          ...(proxy ? ['--proxy', proxy] : []),
          ...(includeArtifacts ? artifacts : []), ...packages], {
          // Dependency wheels can take hours on a slow but active connection; the old 30-minute
          // wall clock killed pip regardless of its own retry behavior.
          cwd: this.baseDirectory, windowsHide: true, signal, timeout: Math.max(1, installDeadline - Date.now()), maxBuffer: 4 * 1024 * 1024,
          env: { ...process.env, PYTHONUTF8: '1', PIP_CONFIG_FILE: process.platform === 'win32' ? 'nul' : '/dev/null', TEMP: temporary, TMP: temporary, TMPDIR: temporary },
        }, error => error ? reject(error) : resolveInstall())
        childClosed = new Promise<void>(resolveClosed => { child.once('close', () => resolveClosed()) })
        for (const stream of [child.stdout, child.stderr]) {
          stream?.pipe(log, { end: false })
          stream?.setEncoding('utf8')
          stream?.on('data', (chunk: string) => {
            onOutput?.(chunk)
            logDiagnostic('runtime.pip-output', { id: state.id, output: chunk })
            const line = chunk.split(/[\r\n]+/).map(value => value.trim()).filter(Boolean).at(-1)
            if (line && this.operation) this.operation.detail = line.slice(0, 512)
          })
        }
      })
    try {
      const install = async (packages: string[], includeArtifacts: boolean): Promise<void> => {
        let lastError: unknown
        for (const [indexPosition, index] of indexes.entries()) {
          try {
            await runPip(index, packages, includeArtifacts)
            lastError = undefined
            break
          } catch (error) {
            lastError = error
            if (indexPosition === indexes.length - 1) break
            await childClosed
            signal.throwIfAborted()
            await rm(staging, { recursive: true, force: true })
            if (requirementsOnly) await cp(this.inside(state.id), staging, { recursive: true, force: false, errorOnExist: true })
            else await mkdir(staging, { recursive: true })
          }
        }
        if (lastError !== undefined) throw lastError
      }
      await install(state.requirements, true)
      if (requirementsOnly) {
        let previous = ''
        for (let round = 0; round < 10; round += 1) {
          const audit = await this.dependencyAudit(state, staging, signal)
          if (audit.blocked.length) throw new Error(`运行时核心组件版本不兼容：${audit.blocked.join(', ')}`)
          if (!audit.missing.length) {
            if (audit.invalid.length) throw new Error(`运行时能力包验证失败：${audit.invalid.join(', ')}`)
            break
          }
          const current = JSON.stringify(audit.missing)
          if (current === previous || round === 9) throw new Error(`运行时依赖未能补齐：${audit.missing.join(', ')}`)
          previous = current
          await install(audit.missing, false)
        }
      }
    } finally {
      // Abort callbacks can run before close; cleanup must wait until pip releases its files.
      if (signal.aborted) await childClosed
      log.end()
      const error = await logDone
      if (error instanceof Error) throw error
    }
  }

  private async dependencyAudit(state: RuntimeRecipe, target: string, signal: AbortSignal): Promise<z.infer<typeof dependencyAuditSchema>> {
    const paths = [target, pythonModules(this.baseDirectory)]
    const stdout = await new Promise<string>((resolveAudit, reject) => {
      execFile(pythonExecutable(this.baseDirectory), ['-I', '-c', DEPENDENCY_AUDIT, JSON.stringify(paths), JSON.stringify(state.requirements)],
        { windowsHide: true, signal, timeout: 60_000, maxBuffer: 1024 * 1024, encoding: 'utf8',
          env: { ...process.env, PYTHONUTF8: '1', PIP_CONFIG_FILE: process.platform === 'win32' ? 'nul' : '/dev/null' } },
        (error, output) => error ? reject(error) : resolveAudit(output))
    })
    return dependencyAuditSchema.parse(JSON.parse(stdout))
  }

  /** Picks the first mirror that answers for this wheel's declared size, keeping the official address last. */
  private async resolveWheelUrl(item: Wheel, network: NetworkSettings | undefined, signal: AbortSignal): Promise<string> {
    if (!network || network.pytorchWheelMirrorUrl === PYTORCH_WHEEL_MIRROR_OFF || !this.probe) return item.url
    if (network.pytorchWheelMirrorUrl === 'auto' && !await isMainlandChina()) return item.url
    const candidates = pytorchWheelUrls(item.url, network.pytorchWheelMirrorUrl)
    for (const candidate of candidates.slice(0, -1)) {
      if (await this.probe(candidate, item.bytes, signal)) return candidate
    }
    return candidates.at(-1) ?? item.url
  }
}

function isProcessTimeout(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const processError = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string }
  return processError.code === 'ETIMEDOUT' || processError.killed === true && processError.signal === 'SIGTERM'
}
