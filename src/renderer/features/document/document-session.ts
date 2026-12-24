import { useSyncExternalStore } from 'react'
import { getBridge } from '@/store'
import type { DocumentDraftSession, DocumentDraftStorage, DocumentEntry, StoredDocumentFile } from '../../../shared/document-draft'

type Session = DocumentDraftSession

const listeners = new Set<() => void>()
let current: Session
let request: AbortController | null = null
let job: Pick<Session, 'source' | 'target'> & { files: File[] } | undefined
let saving: Promise<void> = Promise.resolve()
let initialized = false
let restoring: Promise<void> | undefined
let pause = false
let persistenceError = false
const fileKeys = new WeakMap<File, string>()
const stored = new WeakMap<File, StoredDocumentFile>()
let savedFiles = new Set<File>()
const chunkSize = 1024 * 1024

export function documentEntryKey(file: File) {
  const key = fileKeys.get(file) ?? crypto.randomUUID()
  fileKeys.set(file, key)
  return key
}
const refresh = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const snapshot = () => current

// Earlier versions kept the entire draft in the WebView profile.
function localSession(state?: Session): Promise<Session | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('nola-document-drafts', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('sessions')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('sessions', state ? 'readwrite' : 'readonly')
      const store = transaction.objectStore('sessions')
      const operation = !state ? store.get('current') : state.files.length ? store.put(state, 'current') : store.delete('current')
      transaction.oncomplete = () => { db.close(); resolve(state ? undefined : operation.result) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  })
}

async function loadFile(api: DocumentDraftStorage, saved: StoredDocumentFile) {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  for (let offset = 0; offset < saved.size;) {
    const chunk = Uint8Array.from(atob(await api.readFile(saved.id, offset)), char => char.charCodeAt(0))
    if (!chunk.length || offset + chunk.length > saved.size) throw new Error('DATA_BACKUP_INVALID')
    chunks.push(chunk)
    offset += chunk.length
  }
  const file = new File(chunks, saved.name, { type: saved.type, lastModified: saved.lastModified })
  stored.set(file, saved)
  return file
}

async function saveSession(state: Session) {
  const api = getBridge()?.documentDrafts
  if (!api) {
    await localSession(state)
    return
  }
  const files: DocumentEntry<StoredDocumentFile>[] = []
  for (const { file, ...entry } of state.files) {
    let saved = stored.get(file)
    if (!saved) {
      const id = crypto.randomUUID()
      for (let offset = 0; offset < Math.max(file.size, 1); offset += chunkSize) {
        const data = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer())
        let binary = ''
        for (let index = 0; index < data.length; index += 8192) {
          binary += String.fromCharCode(...data.subarray(index, index + 8192))
        }
        await api.writeFile(id, file.size, offset, btoa(binary))
      }
      saved = { id, name: file.name, size: file.size, type: file.type, lastModified: file.lastModified }
      stored.set(file, saved)
    }
    files.push({ ...entry, file: saved })
  }
  await api.save({ ...state, files })
  const next = new Set(state.files.map(entry => entry.file))
  for (const file of savedFiles) if (!next.has(file)) stored.delete(file)
  savedFiles = next
}

async function loadSession(): Promise<Session | undefined> {
  const api = getBridge()?.documentDrafts
  const saved = await api?.load()
  if (api && saved) {
    if (!('selected' in saved) || !saved.files.length) return undefined
    const files: DocumentEntry[] = []
    for (const entry of saved.files) files.push({ ...entry, file: await loadFile(api, entry.file) })
    savedFiles = new Set(files.map(entry => entry.file))
    return { ...saved, files }
  }
  const legacy = await localSession()
  if (api && legacy?.files.length) await saveSession(legacy)
  return legacy
}

export async function restoreSession() {
  if (initialized) return
  restoring ??= loadSession().then(restored => {
    initialized = true
    if (restored?.files.length) {
      current = restored
      refresh()
    }
  }).finally(() => { restoring = undefined })
  await restoring
}

export async function flushDocumentSession() {
  await prepareDocumentStorage()
  for (;;) {
    const pending = saving
    await pending
    if (pending !== saving) continue
    if (!persistenceError) return

    const retry = saveSession(current).then(() => { persistenceError = false })
    saving = retry.catch(() => {})
    await retry
  }
}

export async function prepareDocumentStorage(): Promise<void> {
  if (restoring || initialized) return restoring
  const api = getBridge()?.documentDrafts
  if (api && !await api.load()) return restoreSession()
  return restoring
}

export function patchDocument(change: Partial<Session>, onError: () => void) {
  if (!initialized) {
    void restoreSession().then(() => patchDocument(change, onError), onError)
    return
  }
  const source = change.source ?? current.source
  const target = change.target ?? current.target
  if (source !== current.source || target !== current.target) {
    const oldKey = current.source + '/' + current.target
    const nextKey = source + '/' + target
    change.files = current.files.map(entry => ({
      ...entry, complete: entry.completedRanges?.[nextKey] === entry.range,
      completedRanges: { ...entry.completedRanges, [oldKey]: entry.complete ? entry.range : undefined },
      drafts: { ...entry.drafts, [oldKey]: entry.translations },
      translations: entry.drafts?.[nextKey] ?? {},
    }))
  }
  current = { ...current, ...change }
  refresh()
  const state = current
  saving = saving.then(async () => {
    if (current !== state) return
    await saveSession(state)
    persistenceError = false
  }).catch(() => {
    if (!persistenceError) onError()
    persistenceError = true
  })
}

export async function addDocuments(files: File[], onError: () => void) {
  try {
    await restoreSession()
    const incoming = files.map(file => ({ file, range: '', page: 0, translations: {} }))
    patchDocument({ files: [...current.files, ...incoming], selected: current.files.length }, onError)
  } catch {
    onError()
  }
}

export function updateDocument(file: File, change: Partial<DocumentEntry>, onError: () => void) {
  patchDocument({ files: current.files.map(item => item.file === file ? { ...item, ...change } : item) }, onError)
}

export function removeDocument(file: File, onError: () => void) {
  const withoutFile = (session: Session) => {
    const index = session.files.findIndex(entry => entry.file === file)
    if (index < 0) return session
    const files = session.files.filter(entry => entry.file !== file)
    const selected = Math.min(session.selected - Number(index < session.selected), Math.max(0, files.length - 1))
    return { ...session, files, selected }
  }
  const operation = saving.then(async () => {
    if (job?.files.includes(file)) throw new Error('Document translation is active')
    const before = current
    const removed = withoutFile(before)
    if (before === removed) return
    await saveSession(removed)
    if (current !== before) {
      patchDocument(withoutFile(current), onError)
      return
    }
    current = removed
    persistenceError = false
    refresh()
  })
  saving = operation.catch(onError)
  return saving
}

// A language change opens another draft while the original translation keeps running.
export function publishDocument(item: DocumentEntry, change: Partial<DocumentEntry>, onError: () => void) {
  const entry = current.files.find(value => value.file === item.file)
  if (!entry || !job) return
  if (job.source === current.source && job.target === current.target) {
    if (change.complete && item.range !== entry.range) change.complete = false
    updateDocument(item.file, change, onError)
    return
  }
  const key = job.source + '/' + job.target
  updateDocument(item.file, {
    ...(change.translations && { drafts: { ...entry.drafts, [key]: change.translations } }),
    ...(change.complete !== undefined && { completedRanges: { ...entry.completedRanges, [key]: change.complete ? item.range : undefined } }),
  }, onError)
}

export function useDocumentSession(target: string) {
  current ??= { files: [], selected: 0, source: 'auto', target, model: '', context: true, original: true, output: 'target' }
  const state = useSyncExternalStore(subscribe, snapshot)
  const busy = useSyncExternalStore(subscribe, () => !!request)
  const paused = useSyncExternalStore(subscribe, () => pause)
  return { state, busy, paused, job }
}

export const documentQueue = {
  start(files: File[]) {
    if (request) return
    job = { files, source: current.source, target: current.target }
    request = new AbortController()
    pause = false
    refresh()
    return request
  },
  pause() { pause = !pause; refresh() },
  async ready(signal: AbortSignal) {
    while (pause && !signal.aborted) await new Promise(resolve => setTimeout(resolve, 100))
    signal.throwIfAborted()
  },
  cancel() { request?.abort() },
  finish() { request = null; job = undefined; pause = false; refresh() },
  get active() { return !!request },
}
