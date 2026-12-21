import { useSyncExternalStore } from 'react'
import type { I18nContextValue } from '@/i18n'
import { closeUndoToast, showUndoToast } from '../ui/toast'
import { notifyError } from './notify'

const undoBatch: Array<{ count: number; resolve: (commit: boolean) => void }> = []
let undoTimer: ReturnType<typeof setTimeout> | undefined
let batchGeneration = 0
let deadline = 0

function finishBatch(commit: boolean) {
  clearTimeout(undoTimer)
  const operations = undoBatch.splice(0)
  if (!operations.length) return
  closeUndoToast()
  operations.forEach(item => item.resolve(commit))
}

export function waitForDeleteUndo(t: I18nContextValue['t'], message: string, count: number, description?: string): Promise<boolean> {
  return new Promise(resolve => {
    if (!undoBatch.length) batchGeneration++
    const batch = batchGeneration
    undoBatch.push({ count, resolve })
    clearTimeout(undoTimer)
    const expires = performance.now() + 10000
    deadline = expires
    undoTimer = setTimeout(() => { if (deadline === expires) finishBatch(true) }, 10000)
    const text = undoBatch.length === 1
      ? [message, description].filter(Boolean).join('\n')
      : t('records.itemsDeleted', { count: undoBatch.reduce((sum, item) => sum + item.count, 0) })
    showUndoToast(text, {
      children: t('records.undoDelete'),
      onClick: () => { if (batchGeneration === batch) finishBatch(performance.now() >= deadline) },
    })
  })
}

const pending = new Map<string, ReadonlySet<string>>()
const writes = new Map<string, Promise<unknown>>()
const empty = new Set<string>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function publish(scope: string, ids: ReadonlySet<string>) {
  if (ids.size) pending.set(scope, ids)
  else pending.delete(scope)
  listeners.forEach(listener => listener())
}

export function useDeferredDelete(scope: string, t: I18nContextValue['t']) {
  const pendingIds = useSyncExternalStore(subscribe, () => pending.get(scope) ?? empty)

  async function deferDelete(ids: readonly string[], commit: () => Promise<unknown>, description?: string) {
    const current = pending.get(scope) ?? empty
    if (!ids.length || ids.some(id => current.has(id))) return
    publish(scope, new Set([...current, ...ids]))
    try {
      const message = t('records.itemDeleted')
      if (!await waitForDeleteUndo(t, message, ids.length, description)) return
      const write = (writes.get(scope) ?? Promise.resolve()).catch(() => undefined).then(commit)
      writes.set(scope, write)
      try {
        await write
      } finally {
        if (writes.get(scope) === write) writes.delete(scope)
      }
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    } finally {
      const next = new Set(pending.get(scope))
      ids.forEach(id => next.delete(id))
      publish(scope, next)
    }
  }

  return { pendingIds, deferDelete }
}
