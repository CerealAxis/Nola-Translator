import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { DocumentEntry } from '../renderer/features/document/document-session'

type LegacyFile = Pick<File, 'name' | 'size' | 'type' | 'lastModified'>
type LegacySession = { files: (Omit<DocumentEntry, 'file'> & { file: LegacyFile })[] }
type Snapshot = { storage: [string, string][]; session?: LegacySession; draftUnavailable?: boolean }

const marker = 'nola.electron-import.v1'
const migrate = <T>(operation: string, ...args: number[]) =>
  invoke<T>('desktop', { channel: 'migration:' + operation, args })

async function readFile(index: number, file: LegacyFile) {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  for (let offset = 0; offset < file.size; offset += 1024 * 1024) {
    const data = await migrate<string | false>('chunk', index, offset)
    if (!data) throw new Error('Document data unavailable')
    chunks.push(Uint8Array.from(atob(data), value => value.charCodeAt(0)))
  }
  const result = new File(chunks, file.name, { type: file.type, lastModified: file.lastModified })
  if (result.size !== file.size) throw new Error('Incomplete document data')
  return result
}

async function restoreDraft(session: LegacySession) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('nola-document-drafts', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('sessions')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  try {
    const exists = await new Promise<boolean>((resolve, reject) => {
      const count = db.transaction('sessions').objectStore('sessions').count('current')
      count.onsuccess = () => resolve(count.result > 0)
      count.onerror = () => reject(count.error)
    })
    if (exists) return
    const files: DocumentEntry[] = []
    for (const [index, entry] of session.files.entries()) {
      files.push({ ...entry, file: await readFile(index, entry.file) })
    }
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('sessions', 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
      transaction.objectStore('sessions').add({ ...session, files }, 'current')
    })
  } finally {
    db.close()
  }
}

async function importElectronData() {
  if (localStorage.getItem(marker)) return
  try {
    const snapshot = await migrate<Snapshot | false | null>('open')
    if (snapshot === false) throw new Error('Legacy storage unavailable')
    for (const [key, value] of snapshot?.storage ?? []) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
    }
    if (snapshot?.draftUnavailable) throw new Error('Legacy draft unavailable')
    if (snapshot?.session?.files.length) await restoreDraft(snapshot.session)
    localStorage.setItem(marker, '1')
  } finally {
    await migrate('close')
  }
}

if (getCurrentWindow().label === 'main') {
  await importElectronData().catch(() => console.warn('Electron data import incomplete. Retrying on next start.'))
}
