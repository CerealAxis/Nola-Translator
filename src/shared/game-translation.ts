import { z } from 'zod'
import type { GameUnityBridge } from './game-unity'
import type { AppErrorShape } from './ipc-error'
import { glossarySelectionSchema } from './glossary'
import { screenConfigSchema, type ScreenSnapshot, type ScreenSource } from './screen-translation'

export const gameProfileSchema = z.object({
  id: z.string().uuid(), name: z.string().trim().min(1).max(80),
  executable: z.string().max(4096).optional(),
  sourceLanguage: z.string().min(1).max(32).default('auto'), targetLanguage: z.string().min(1).max(32).default('zh'),
  source: z.enum(['auto', 'ocr', 'clipboard', 'hook']).default('auto'),
  strategy: z.enum(['auto', 'speed', 'quality']).default('auto'),
  glossarySelection: glossarySelectionSchema.default({ mode: 'auto' }),
  excludedSelection: glossarySelectionSchema.optional(),
  hookRules: z.array(z.object({ code: z.string().max(1024), name: z.string().max(1024), context: z.string().max(12) })).max(8).optional(),
  hookCodes: z.array(z.string().min(1).max(400)).max(32).optional(),
  embedStyle: z.object({
    mode: z.enum(['translation', 'bilingual', 'original']).optional(),
    family: z.string().max(90).regex(/^[^\x00-\x1f]*$/).optional(),
    scale: z.number().int().min(50).max(200).optional(),
    lineLength: z.number().int().min(5).max(200).optional(),
    charset: z.enum(['game', 'shiftJis', 'gbk', 'big5', 'hangul']).optional(),
    clear: z.boolean().optional(),
  }).strict().optional(),
  embedWaitMs: z.number().int().min(0).max(3000).optional(),
  lastOpenedAt: z.string().optional(),
}).strict()
export type GameProfile = z.infer<typeof gameProfileSchema>
const selectorHash = z.string().regex(/^[0-9a-f]{64}$/)
export const gameDocumentSchema = z.object({ version: z.literal(1), revision: z.number().int().nonnegative(), profiles: z.array(gameProfileSchema).max(1000),
  recentHookSelections: z.array(z.object({ target: selectorHash, rules: z.array(selectorHash).min(1).max(8) }).strict()).max(32).optional(),
}).strict()
export type GameDocument = z.infer<typeof gameDocumentSchema>
export interface GameTextLine { id: string; text: string; translation?: string; status: 'translating' | 'ready' | 'error' }
export interface GameHookThread { id: string; name: string; code: string; preview: string; selected: boolean; embedSupported: boolean }
export interface GameSnapshot extends GameDocument {
  sourceId?: string
  activeGameId?: string; status: 'idle' | 'running' | 'paused' | 'error';
  source?: 'ocr' | 'clipboard' | 'hook'; lines: GameTextLine[]; error?: string; failure?: AppErrorShape;
  hookAvailable: boolean; hookEncodingAvailable?: boolean;
  recordRevision?: number; searching?: boolean; candidates?: string[]; embedThreadId?: string;
  sessionId?: string; threads?: GameHookThread[];
  discovery?: boolean; screen?: ScreenSnapshot;
  hookQueued?: number; hookDropped?: number;
  selectedThreadIds?: string[];
}
export const gameCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('openHook'), sourceId: z.string().min(1).max(256),
    sourceLanguage: z.string().min(1).max(32), targetLanguage: z.string().min(1).max(32),
    hookDelay: z.number().int().min(0).max(5000), hookMaxLength: z.number().int().min(1).max(10000),
    hookCodePage: z.enum(['auto', 'shift_jis', 'gbk', 'big5', 'utf-8']) }).strict(),
  z.object({ action: z.literal('startHook'), sessionId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('startOcr'), config: screenConfigSchema }).strict(),
  z.object({ action: z.literal('editOcr'), config: screenConfigSchema, startAfterConfirm: z.boolean() }).strict(),
  z.object({ action: z.literal('readOcrOnce') }).strict(),
  z.object({ action: z.literal('add') }).strict(),
  z.object({ action: z.literal('saveProfile'), profile: gameProfileSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal('deleteProfile'), id: z.string().uuid(), expectedRevision: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal('connect'), id: z.string().uuid(), sourceId: z.string().max(256).optional() }).strict(),
  z.object({ action: z.literal('launch'), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('selectThreads'), sessionId: z.string().uuid(), ids: z.array(z.string().max(160)).max(8) }).strict(),
  z.object({ action: z.literal('searchHook'), sessionId: z.string().uuid(), text: z.string().trim().min(1).max(256).refine(value => [...value].length <= 128 && !value.includes('\0')), seconds: z.number().int().min(1).max(120) }).strict(),
  z.object({ action: z.literal('cancelSearch'), sessionId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('embedHook'), sessionId: z.string().uuid(), id: z.string().max(160) }).strict(),
  z.object({ action: z.literal('insertHook'), sessionId: z.string().uuid(), code: z.string().min(1).max(1024).regex(/^[^\r\n\t\0]+$/) }).strict(),
  ...(['pause', 'resume', 'stop'] as const).map(action => z.object({ action: z.literal(action) }).strict()),
])
export type GameCommand = z.infer<typeof gameCommandSchema>
export type UnityDirectoryInspection =
  | { status: 'recognized'; path: string; executable: string; runtime: 'mono' | 'il2cpp';
    architecture: 'x86' | 'x64' | 'arm64'; unityVersion?: string; components: string[] }
  | { status: 'unrecognized'; path: string;
    reason: 'directoryUnavailable' | 'notUnity' | 'multipleGames' | 'invalidExecutable' | 'runtimeUnverified';
    failure?: AppErrorShape }

export interface OfflineGame {
  runtime?: 'unity' | 'rgss' | null
  outputParent: string
  id: string
  name: string
  files: { path: string; size: number }[]
  customFont: boolean
  fontSize: boolean
}

export type OfflineGameTarget = [index: number, text: string]

export interface GameTranslationBridge {
  componentStatus(): Promise<{ ready: boolean; bytes: number }>
  installComponent(): Promise<void>
  onComponentProgress(callback: (percent: number | null) => void): () => void
  offline?: {
    startup(): Promise<{ game: OfflineGame; from: string; to: string; model: string; only: string[]; play: boolean } | null>
    choose(folder?: boolean): Promise<OfflineGame | null>
    openDropped?(item: DataTransferItem): Promise<OfflineGame>
    read(id: string, path: string, signal?: AbortSignal): Promise<ArrayBuffer>
    readTargets(id: string, language: string, indices: number[]): Promise<OfflineGameTarget[]>
    findTargets(id: string, language: string, query?: string): Promise<number[]>
    writeTargets(id: string, language: string, targets: OfflineGameTarget[]): Promise<number>
    close(id: string): Promise<void>
    font(id: string, family?: string, signal?: AbortSignal): Promise<Uint8Array | null>
    chooseOutput(): Promise<string | null>
    begin(id: string, directory: string, launcher: string): Promise<void>
    write(id: string, path: string, data: string | Uint8Array, signal?: AbortSignal): Promise<void>
    finish(id: string, options: { chinese: boolean; fontFamily: string; fontSize: number; language: string; encoding?: string }): Promise<string>
    abort(id: string): Promise<void>
    openOutput(token: string): Promise<void>
    launch(id: string, language?: string): Promise<void>
  }
  unity?: GameUnityBridge
  snapshot(): Promise<GameSnapshot>
  sources(): Promise<ScreenSource[]>
  command(command: GameCommand): Promise<GameSnapshot>
  chooseUnityDirectory?(): Promise<string | null>
  inspectUnityDirectory?(path: string): Promise<UnityDirectoryInspection>
  onChanged(listener: (snapshot: GameSnapshot) => void): () => void
}
