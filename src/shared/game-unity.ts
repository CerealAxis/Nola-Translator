import { z } from 'zod'
import type { AppErrorShape } from './ipc-error'

export const unityPathSchema = z.string().trim().min(1).max(4096)
export const unityConnectionSchema = z.object({
  path: unityPathSchema,
  sourceLanguage: z.string().min(1).max(32),
  targetLanguage: z.string().min(1).max(32),
  ugui: z.boolean(),
  textMeshPro: z.boolean(),
  maxCharacters: z.number().int().min(1).max(2500),
}).strict().refine(value => value.ugui || value.textMeshPro)
export const unityControlSchema = z.union([
  z.object({ action: z.enum(['start', 'pause', 'resume', 'stop']) }).strict(),
  z.object({ action: z.literal('showOriginal'), enabled: z.boolean() }).strict(),
])
export type UnityConnection = z.infer<typeof unityConnectionSchema>
export type UnityControl = z.infer<typeof unityControlSchema>

export interface UnityInstallation {
  status: 'absent' | 'installed' | 'partial' | 'conflict' | 'unsupported' | 'bundleUnavailable'
  variant?: string
  conflicts: string[]
}

export interface GameUnitySnapshot {
  path: string
  installation: UnityInstallation
  connection: 'idle' | 'waiting' | 'connected'
  status: 'idle' | 'running' | 'paused'
  showOriginal: boolean
  translated: number
  applied: number
  error?: 'unityRestoreUnconfirmed' | 'unityConnectionLost'
  failure?: AppErrorShape
}

export interface GameUnityBridge {
  snapshot(path: string): Promise<GameUnitySnapshot>
  prepare(path: string): Promise<GameUnitySnapshot>
  restore(path: string): Promise<GameUnitySnapshot>
  connect(options: UnityConnection): Promise<GameUnitySnapshot>
  control(control: UnityControl): Promise<GameUnitySnapshot>
  onChanged(listener: (snapshot: GameUnitySnapshot) => void): () => void
}
