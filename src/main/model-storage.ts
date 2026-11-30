import { lstatSync, mkdirSync, unlinkSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rmdir, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { RECOGNITION_MODEL_IDS, type RecognitionModelId } from '../shared/settings'
import type { StoragePolicy } from '../shared/desktop-data'
import { releaseCacheInUse } from './github-updates'

export async function recoverLegacyCacheJournal(root: string): Promise<void> {
  const cache = join(root, 'cache')
  try {
    for (const path of [root, cache, join(cache, 'session-journal')]) {
      const info = await lstat(path)
      if (!info.isDirectory() || info.isSymbolicLink()) return
    }
    const journal = join(root, 'session-journal')
    const exists = await lstat(journal).then(() => true, error => {
      if (isMissing(error)) return false
      throw error
    })
    if (!exists) await rename(join(cache, 'session-journal'), journal)
  } catch (error) {
    if (!isMissing(error)) console.warn('legacy session journal recovery failed', error)
  }
}

/** Run before workers start. Only app-owned cache paths are disposable, never installed models. */
export async function cleanupStorageCaches(root: string, options: {
  preserveDotCache?: boolean
  preserveManagedCache?: boolean
} = {}): Promise<void> {
  if (!isAbsolute(root)) throw new Error('Storage path must be absolute')
  for (const parts of [['cache'], ['.cache'], ['models', '.downloads'], ['runtimes', 'wheel-cache'], ['runtimes', 'pip-temp']]) {
    if (options.preserveDotCache && parts.length === 1 && parts[0] === '.cache') continue
    if (options.preserveManagedCache && ['.cache', 'models'].includes(parts[0])) continue
    let target = normalize(root)
    try {
      // Check every parent as well as the target; a junction must not redirect recursive cleanup.
      for (const part of ['', ...parts]) {
        if (part) target = join(target, part)
        const entry = await lstat(target)
        if (entry.isSymbolicLink() || !entry.isDirectory()) { target = ''; break }
      }
      if (!target) continue
      const remove = (path: string) => rm(path, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 })
      if (parts[0] === 'cache') {
        const entries = await readdir(target, { withFileTypes: true })
        const legacyJournal = entries.find(entry => entry.name === 'session-journal')
        if (legacyJournal) {
          if (!options.preserveManagedCache) {
            for (const entry of entries) {
              if (entry.name !== legacyJournal.name) await remove(join(target, entry.name))
            }
            continue
          }
        }
        if (options.preserveManagedCache) {
          const tmp = entries.find(entry => entry.name === 'tmp' && entry.isDirectory())
          if (tmp) await remove(join(target, tmp.name))
          continue
        }
      }
      await remove(target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('storage cache cleanup failed', target, error)
    }
  }
}

type CacheSource = 'general' | 'release' | 'download'
interface CacheEntry { path: string; size: number; modified: number; source: CacheSource }
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'
const unavailable = (error: unknown) =>
  ['ENOENT', 'EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')

async function measureCacheEntry(path: string): Promise<Omit<CacheEntry, 'source'> | undefined> {
  const info = await lstat(path).catch(error => { if (!isMissing(error)) throw error })
  if (!info) return
  if (info.isFile()) return { path, size: info.size, modified: info.mtimeMs }
  if (!info.isDirectory() || info.isSymbolicLink()) return
  const entry = { path, size: 0, modified: info.mtimeMs }
  for (const name of await readdir(path).catch(error => { if (isMissing(error)) return []; throw error })) {
    const child = await measureCacheEntry(join(path, name))
    if (!child) continue
    entry.size += child.size
    entry.modified = Math.max(entry.modified, child.modified)
  }
  return entry
}

export async function managedCacheEntries(dataRoot: string, modelRoot: string): Promise<CacheEntry[]> {
  const entries = new Map<string, CacheEntry>()
  const sources: { root: string; parts: string[]; source: CacheSource; includes(name: string): boolean }[] = [
    ...[...new Set([dataRoot, modelRoot])].map(root => ({
      root, parts: ['cache'], source: 'general' as const, includes: (name: string) => !/^(tmp|session-journal)$/i.test(name),
    })),
    { root: dataRoot, parts: ['.cache'], source: 'release', includes: name => name === 'github-release.json' },
    { root: modelRoot, parts: ['models', '.downloads'], source: 'download', includes: name => /^[a-f0-9]{64}$/.test(name) },
  ]
  for (const { root, parts, source, includes } of sources) {
    let folder = resolve(root)
    for (const part of ['', ...parts]) {
      folder = join(folder, part)
      const info = await lstat(folder).catch(error => { if (!isMissing(error)) throw error })
      if (!info?.isDirectory() || info.isSymbolicLink()) { folder = ''; break }
    }
    if (!folder) continue
    for (const name of await readdir(folder).catch(error => { if (isMissing(error)) return []; throw error })) {
      if (!includes(name)) continue
      const path = join(folder, name)
      const key = process.platform === 'win32' ? path.toLowerCase() : path
      if (entries.has(key)) continue
      const entry = await measureCacheEntry(path)
      if (entry) entries.set(key, { ...entry, source })
    }
  }
  return [...entries.values()]
}

// Python's downloader uses the same per-entry SQLite transaction, including across processes.
function lockDownloadCache(path: string, create: boolean): DatabaseSync | true | undefined {
  const lockRoot = join(dirname(path), '.locks')
  const lockPath = join(lockRoot, `${basename(path)}.sqlite3`)
  let db: DatabaseSync | undefined
  try {
    if (create) mkdirSync(lockRoot, { recursive: true })
    const folder = lstatSync(lockRoot, { throwIfNoEntry: false })
    if (!folder) return create ? undefined : true
    if (!folder.isDirectory() || folder.isSymbolicLink()) return
    const file = lstatSync(lockPath, { throwIfNoEntry: false })
    if (file && !file.isFile()) return
    if (!file && !create) return true
    db = new DatabaseSync(lockPath)
    db.exec('BEGIN IMMEDIATE')
    return db
  } catch (error) {
    db?.close()
    if (unavailable(error) || (error as { errcode?: number }).errcode === 5
      || (error as { errcode?: number }).errcode === 6) return
    throw error
  }
}

export function cacheEntryAvailable(entry: CacheEntry): boolean {
  if (entry.source === 'release') return !releaseCacheInUse(entry.path)
  if (entry.source !== 'download') return true
  const lock = lockDownloadCache(entry.path, false)
  if (lock && lock !== true) lock.close()
  return !!lock
}

async function clearCacheFiles(path: string): Promise<number> {
  try {
    const info = lstatSync(path)
    if (info.isFile()) {
      unlinkSync(path)
      return info.size
    }
    if (!info.isDirectory() || info.isSymbolicLink()) return 0
    let freed = 0
    for (const name of await readdir(path)) freed += await clearCacheFiles(join(path, name))
    await rmdir(path).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY' && !unavailable(error)) throw error
    })
    return freed
  } catch (error) {
    if (unavailable(error)) return 0
    throw error
  }
}

export async function clearIdleCache(dataRoot: string, modelRoot: string): Promise<number> {
  let freed = 0
  for (const entry of await managedCacheEntries(dataRoot, modelRoot)) {
    if (entry.source === 'download') {
      const lock = lockDownloadCache(entry.path, true)
      if (!lock || lock === true) continue
      try { freed += await clearCacheFiles(entry.path) }
      finally { lock.close() }
      continue
    }
    if (!cacheEntryAvailable(entry)) continue
    // Release checks and unlinkSync share the main event loop, so a check cannot start between them.
    freed += await clearCacheFiles(entry.path)
  }
  return freed
}

/** Cache entries may contain resumable downloads. Prune whole entries with their writers stopped. */
export async function pruneManagedCache(
  dataRoot: string,
  modelRoot: string,
  policy: Pick<StoragePolicy, 'cacheDays' | 'cacheLimitGb'>,
): Promise<number> {
  const entries = await managedCacheEntries(dataRoot, modelRoot)
  const cutoff = Date.now() - policy.cacheDays * 86_400_000
  const limit = policy.cacheLimitGb ? policy.cacheLimitGb * 1024 ** 3 : Infinity
  let remaining = entries.reduce((sum, entry) => sum + entry.size, 0)
  const before = remaining
  for (const entry of entries.sort((a, b) => a.modified - b.modified)) {
    if (policy.cacheDays !== 0 && (policy.cacheDays < 0 || entry.modified >= cutoff) && remaining <= limit) continue
    const lock = entry.source === 'download' ? lockDownloadCache(entry.path, true) : true
    if (!lock) continue
    try {
      await rm(entry.path, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 })
      remaining -= entry.size
    } finally { if (lock !== true) lock.close() }
  }
  return before - remaining
}

// `dataRoot` is the app's single data root, not `userData`: models and cache default next to the
// rest of the app's data (see `data-root.ts`). A configured path still wins, but only when it is
// absolute — a relative or empty setting must not resolve against the process cwd.
export function modelStorageEnvironment(dataRoot: string, configuredPath = ''): Record<string, string> {
  const root = configuredPath && isAbsolute(configuredPath) ? normalize(configuredPath) : dataRoot
  return {
    NOLA_TRANSLATOR_MODEL_DIR: join(root, 'models'),
    TMP: join(root, 'cache', 'tmp'),
    TEMP: join(root, 'cache', 'tmp'),
    TMPDIR: join(root, 'cache', 'tmp'),
    // Belt-and-braces with the engine's `local_files_only=True`: a model that
    // is not on disk must fail rather than silently pull from the network.
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
  }
}

export type EngineRuntimeStatus = {
  recognition?: { modelId: RecognitionModelId; loaded: boolean; runtime: string }
  hymt2?: { device: string; ready: boolean }
}

export async function readEngineStatus(modelDir: string): Promise<EngineRuntimeStatus | null> {
  try {
    const raw: unknown = JSON.parse(await readFile(join(modelDir, '.runtime', 'engine-status.json'), 'utf8'))
    if (!raw || typeof raw !== 'object') return null
    const source = raw as Record<string, unknown>
    const status: EngineRuntimeStatus = {}
    const recognition = source.recognition
    if (recognition && typeof recognition === 'object') {
      const record = recognition as Record<string, unknown>
      const modelId = RECOGNITION_MODEL_IDS.find((id) => id === record.modelId)
      if (modelId && typeof record.loaded === 'boolean' && typeof record.runtime === 'string') {
        status.recognition = { modelId, loaded: record.loaded, runtime: record.runtime }
      }
    }
    const hymt2 = source.hymt2
    if (hymt2 && typeof hymt2 === 'object') {
      const record = hymt2 as Record<string, unknown>
      if (typeof record.device === 'string' && typeof record.ready === 'boolean') {
        status.hymt2 = { device: record.device, ready: record.ready }
      }
    }
    return status
  } catch {
    return null
  }
}

export async function validateModelStorageDirectory(path: string): Promise<string> {
  if (!isAbsolute(path)) throw new Error('Storage path must be absolute')
  const root = normalize(path)
  await mkdir(root, { recursive: true })
  // Probe with a real directory rather than Windows access-mode flags.
  const probe = await mkdtemp(join(root, '.nola-translator-write-check-'))
  await rmdir(probe)
  return root
}
