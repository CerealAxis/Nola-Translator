import { useSyncExternalStore } from 'react'

export type DocumentEntry = {
  file: File
  range: string
  page: number
  translations: Record<number, string>
  drafts?: Record<string, Record<number, string>>
  completedRanges?: Record<string, string | undefined>
  complete?: boolean
}

type Session = {
  files: DocumentEntry[]
  selected: number
  source: string
  target: string
  model: string
  context: boolean
  original: boolean
  output: string
}

const listeners = new Set<() => void>()
let current: Session
let request: AbortController | null = null
let job: Pick<Session, 'source' | 'target'> & { files: File[] } | undefined
let saving: Promise<void> = Promise.resolve()
let initialized = false
let pause = false
let persistenceError = false
const fileKeys = new WeakMap<File, string>()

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

// Keep the browser File handles and their translations together. An aborted write leaves the old snapshot.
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

export async function restoreSession() {
  if (initialized) return
  initialized = true
  const initial = current
  const restored = await localSession()
  if (current === initial && restored?.files.length) {
    current = restored
    refresh()
  }
}

export function patchDocument(change: Partial<Session>, onError: () => void) {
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
    await localSession(state)
    persistenceError = false
  }).catch(() => {
    if (!persistenceError) onError()
    persistenceError = true
  })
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
    await localSession(removed)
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
