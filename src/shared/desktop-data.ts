import { z } from 'zod'

export const desktopDataKinds = ['configuration', 'content', 'audio', 'models', 'runtime', 'credentials', 'cache', 'logs'] as const
export type DesktopDataKind = typeof desktopDataKinds[number]
export const cacheLimitsGb = [0, 1, 5, 10, 20] as const
export const cacheRetentionDays = [0, 7, 30, 90, -1] as const
export const logRetentionLaunches = [0, 4, 9, 19] as const
export const storagePolicyShape = {
  cacheLimitGb: z.literal(cacheLimitsGb),
  cacheDays: z.literal(cacheRetentionDays),
  logLaunches: z.literal(logRetentionLaunches),
}
export const storagePolicySchema = z.object(storagePolicyShape)
export type StoragePolicy = z.infer<typeof storagePolicySchema>
export const DEFAULT_STORAGE_POLICY: StoragePolicy = { cacheLimitGb: 0, cacheDays: 0, logLaunches: 4 }
export interface DesktopDataEntry { name: string; kind: DesktopDataKind }
export const DESKTOP_DATA_ENTRIES: readonly DesktopDataEntry[] = [
  ...['settings.json', 'screen-translation.json', 'glossary.json', 'word-rules.json', 'text-processing.json', 'game-translation.json', 'workspace-window.json'].map(name => ({ name, kind: 'configuration' as const })),
  ...['history.jsonl', 'meetings', 'video-projects', 'comics', 'local-call', 'document-drafts'].map(name => ({ name, kind: 'content' as const })),
  { name: 'voices.sqlite3', kind: 'content' }, { name: 'voices', kind: 'audio' },
  { name: 'credentials.json', kind: 'credentials' }, { name: 'session-journal', kind: 'runtime' },
  { name: 'models', kind: 'models' }, { name: 'runtimes', kind: 'models' },
  { name: 'cache', kind: 'cache' }, { name: 'logs', kind: 'logs' },
]
export const backupOptionsSchema = z.object({ audio: z.boolean(), models: z.boolean(),
  password: z.string().max(1024).optional() }).strict()
export type DesktopBackupOptions = z.infer<typeof backupOptionsSchema>
export interface DesktopDataResult { action: 'backup' | 'restore'; state: 'completed' | 'failed'; path?: string; error?: string; at: string }
export interface DesktopDataSnapshot {
  root: string
  usage: Partial<Record<DesktopDataKind, number>>
  clearable?: { cache: number; logs: number }
  lastResult?: DesktopDataResult
}
export interface DesktopDataApi {
  snapshot(): Promise<DesktopDataSnapshot>
  clearCache(before: number): Promise<number>
  clearLogs(before: number): Promise<number>
  backup(options: DesktopBackupOptions): Promise<boolean>
  restore(password?: string): Promise<boolean>
}
