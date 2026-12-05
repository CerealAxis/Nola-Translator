import { ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { encodeIpcError, normalizeThrownError } from '../shared/ipc-error'
import { gameCommandSchema } from '../shared/game-translation'
import { unityControlSchema } from '../shared/game-unity'
import { screenCommandSchema } from '../shared/screen-translation'
import { featureConflictOwner } from '../shared/feature-activity'
import { logDiagnostic } from './session-log'

let assertSender: (event: Electron.IpcMainInvokeEvent) => void = () => { throw new Error('Access denied') }
let pendingInvocations = 0
const idleWaiters = new Set<() => void>()
const gameActions = new Set<string>(gameCommandSchema.options.map(command => command.shape.action.value))
const unityActions = new Set<string>([...unityControlSchema.options[0].shape.action.options, unityControlSchema.options[1].shape.action.value])
const screenActions = new Set<string>(screenCommandSchema.options.map(command => command.shape.action.value))
const commandActions = new Map([['game:command', gameActions], ['game:unity-control', unityActions], ['screen:command', screenActions]])

/** Disposing handlers prevents new requests; an offline snapshot also waits for admitted writes. */
export function drainLoggedIpc(timeoutMs = 15_000): Promise<void> {
  if (!pendingInvocations) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const done = () => { clearTimeout(timer); idleWaiters.delete(done); resolve() }
    const timer = setTimeout(() => { idleWaiters.delete(done); reject(new Error('DATA_WRITERS_NOT_CLOSED')) }, timeoutMs)
    idleWaiters.add(done)
  })
}

/** Install the application trust boundary before registering any handlers. */
export function configureIpcSenderValidation(validate: typeof assertSender): void {
  assertSender = validate
}

/** Record IPC operations centrally without persisting credential or document payloads. */
export function loggedHandle(channel: string, listener: Parameters<typeof ipcMain.handle>[1], validate?: typeof assertSender): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]) => {
    const operationId = randomUUID()
    const started = performance.now()
    const privatePayload = /^(glossary|word-rules|text-processing|comic|game|meeting|desktop-data|screen|cloud-model|nola-account):/.test(channel)
    const privateArguments = privatePayload || /credential|hub:(search|model-card)|app:(agent-workspace|update-settings)|offline:select-model/.test(channel)
    const gameCall = channel.startsWith('game:')
    const privateFailure = gameCall || channel === 'screen:command'
    const actionSet = commandActions.get(channel)
    const arg = args[0]
    const actionValue = actionSet && arg && typeof arg === 'object' && 'action' in arg ? arg.action : undefined
    const action = typeof actionValue === 'string' && actionSet?.has(actionValue) ? actionValue : undefined
    logDiagnostic('ipc.request', { operationId, channel, action, windowId: event.sender?.id,
      arguments: privateArguments ? { count: args.length, contents: '[omitted]' } : args })
    pendingInvocations++
    try {
      const validateSender = validate ?? assertSender
      validateSender(event)
      const result: unknown = await listener(event, ...args)
      const resultFailure = privateFailure && result && typeof result === 'object' && 'failure' in result && result.failure
        ? normalizeThrownError(result.failure, { correlationId: operationId, operation: channel })
        : undefined
      logDiagnostic('ipc.complete', { operationId, channel, action, durationMs: Math.round(performance.now() - started),
        resultType: result === null ? 'null' : Array.isArray(result) ? 'array' : typeof result,
        resultCount: Array.isArray(result) ? result.length : undefined,
        failure: resultFailure, result: privatePayload ? '[omitted]' : result })
      return result
    } catch (error) {
      const cause = privateFailure && error instanceof Error && error.name === 'ZodError' ? { code: 'INVALID_ARGUMENT' } : error
      const classification = normalizeThrownError(cause, { correlationId: operationId, operation: channel })
      if (privateFailure && !/^[a-zA-Z][a-zA-Z0-9_.-]{0,99}$/.test(classification.code)) classification.code = 'UNKNOWN_ERROR'
      logDiagnostic('ipc.failed', { operationId, channel, action, durationMs: Math.round(performance.now() - started),
        correlationId: classification.correlationId, classification, error: privateFailure ? undefined : error })
      const owner = featureConflictOwner(error)
      throw new Error(encodeIpcError(owner ? `FEATURE_CONFLICT:${owner}` : classification.code, classification))
    } finally {
      pendingInvocations--
      if (!pendingInvocations) for (const resolve of [...idleWaiters]) resolve()
    }
  })
}
