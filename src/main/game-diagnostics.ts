import { randomUUID } from 'node:crypto'
import { normalizeThrownError, type AppErrorShape } from '../shared/ipc-error'
import { logDiagnostic } from './session-log'

export function diagnoseGameFailure(
  context: { source: 'hook' | 'ocr' | 'clipboard' | 'unity'; operation: string; sessionId?: string },
  reason: string,
  cause?: unknown,
  previous?: AppErrorShape,
): AppErrorShape {
  const correlationId = randomUUID()
  const upstream = cause === undefined ? undefined : normalizeThrownError(cause, { correlationId })
  const failure = upstream && upstream.supportCode !== 'ERR-999'
    ? upstream
    : normalizeThrownError({ code: reason, correlationId: upstream?.correlationId ?? correlationId })
  if (previous?.code === failure.code && previous.supportCode === failure.supportCode &&
      previous.retryable === failure.retryable) return previous
  logDiagnostic('game.failed', { ...context, correlationId: failure.correlationId, classification: failure })
  return failure
}
