import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type { GameUnitySnapshot, UnityConnection, UnityControl, UnityInstallation } from '../shared/game-unity'
import type { FeatureActivity, FeatureLease } from './feature-activity'
import { getUnityInstallation, prepareUnityInstallation, restoreUnityInstallation, writeUnitySessionConfig } from './game-unity-installation'
import { openUnityTranslationSession } from './game-unity-session'
import { diagnoseGameFailure } from './game-diagnostics'

type Session = Awaited<ReturnType<typeof openUnityTranslationSession>>
type Active = {
  options: UnityConnection
  installation: UnityInstallation
  session: Session
  sessionId: string
  status: GameUnitySnapshot['status']
  showOriginal: boolean
  error?: GameUnitySnapshot['error']
  failure?: GameUnitySnapshot['failure']
  lastTranslated: number
}

interface GameUnityOptions {
  bundleRoot: string
  receiptsDirectory?: string
  activity: FeatureActivity
  translate(text: string, from: string, to: string, signal: AbortSignal): Promise<string>
  checkModel(): void | Promise<void>
  publish(snapshot: GameUnitySnapshot): void
}

function sameDirectory(left: string, right: string) {
  if (process.platform !== 'win32') return resolve(left) === resolve(right)
  return left.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase() === right.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
}

export class GameUnity {
  private active?: Active
  private lease?: FeatureLease
  private pending: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: GameUnityOptions) {}

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation, operation)
    this.pending = result.catch(() => undefined)
    return result
  }

  private state(path: string, installation: UnityInstallation): GameUnitySnapshot {
    const active = this.active && sameDirectory(this.active.options.path, path) ? this.active : undefined
    const session = active?.session.snapshot()
    return {
      path, installation,
      connection: active ? session?.connected ? 'connected' : 'waiting' : 'idle',
      status: active?.status ?? 'idle',
      showOriginal: active?.showOriginal ?? false,
      translated: session?.translated ?? 0,
      applied: session?.applied ?? 0,
      error: active?.error,
      failure: active?.failure,
    }
  }

  private installationResult(path: string, installation: UnityInstallation, operation: string): GameUnitySnapshot {
    const snapshot = this.state(path, installation)
    const reason = {
      absent: operation === 'connect' ? 'unityInstallationUnavailable' : undefined,
      installed: undefined,
      partial: 'unityInstallationPartial',
      conflict: 'unityInstallationConflict',
      unsupported: 'unityUnsupported',
      bundleUnavailable: 'unityBundleUnavailable',
    }[installation.status]
    if (reason) snapshot.failure = diagnoseGameFailure({ source: 'unity', operation }, reason)
    return snapshot
  }

  private recordFailure(active: Active, operation: string, reason: string, cause?: unknown) {
    active.failure = diagnoseGameFailure({ source: 'unity', operation, sessionId: active.sessionId }, reason, cause, active.failure)
  }

  async snapshot(path: string): Promise<GameUnitySnapshot> {
    return this.installationResult(path, await getUnityInstallation(path, this.options.bundleRoot, this.options), 'inspectComponents')
  }

  prepare(path: string): Promise<GameUnitySnapshot> {
    return this.serialize(async () => {
      const installation = await prepareUnityInstallation(path, this.options.bundleRoot, this.options)
      return this.installationResult(path, installation, 'prepare')
    })
  }

  restore(path: string): Promise<GameUnitySnapshot> {
    return this.serialize(async () => {
      if (this.active && sameDirectory(this.active.options.path, path)) await this.disconnect()
      return this.installationResult(path, await restoreUnityInstallation(path, this.options), 'restore')
    })
  }

  connect(options: UnityConnection): Promise<GameUnitySnapshot> {
    return this.serialize(async () => {
      const installation = await getUnityInstallation(options.path, this.options.bundleRoot, this.options)
      if (installation.status !== 'installed') return this.installationResult(options.path, installation, 'connect')
      const previous = this.active
      if (previous && JSON.stringify(previous.options) === JSON.stringify(options)) return this.state(options.path, installation)
      if (previous) await this.disconnect()
      const session = await openUnityTranslationSession({
        sourceLanguage: options.sourceLanguage,
        targetLanguage: options.targetLanguage,
        maxCharacters: options.maxCharacters,
        translate: (text, signal) => this.options.translate(text, options.sourceLanguage, options.targetLanguage, signal),
        onChanged: current => {
          const active = this.active
          if (!active || active.session !== session) return
          if (current.translated > active.lastTranslated) active.failure = undefined
          if (current.connected && active.error === 'unityConnectionLost') {
            active.error = undefined
            active.failure = undefined
          }
          active.lastTranslated = current.translated
          if (!current.connected && active.status !== 'idle') {
            active.status = 'idle'
            active.showOriginal = false
            active.error = 'unityConnectionLost'
            this.recordFailure(active, 'connection', active.error)
            active.session.setMode('stopped')
            this.release()
          }
          this.options.publish(this.state(options.path, installation))
        },
        onTranslationFailure: cause => {
          const active = this.active
          if (!active || active.session !== session || active.status !== 'running') return
          const previous = active.failure
          this.recordFailure(active, 'translate', 'translationFailed', cause)
          if (active.failure !== previous) this.options.publish(this.state(options.path, installation))
        },
      })
      this.active = { options, installation, session, sessionId: randomUUID(), status: 'idle', showOriginal: false, lastTranslated: 0 }
      try {
        await writeUnitySessionConfig(options.path, {
          baseUrl: session.baseUrl, ugui: options.ugui, textMeshPro: options.textMeshPro, maxCharacters: options.maxCharacters,
        }, this.options)
      } catch (error) {
        this.active = undefined
        await session.close()
        throw error
      }
      return this.state(options.path, installation)
    })
  }

  control(command: UnityControl): Promise<GameUnitySnapshot> {
    return this.serialize(async () => {
      const active = this.active
      if (!active) throw new Error('unityConnectionRequired')
      if (command.action === 'stop') await this.stopTranslation(active)
      else {
        if (!active.session.snapshot().connected) throw new Error('unityConnectionRequired')
        if (command.action === 'start') {
          if (active.status !== 'idle') return this.state(active.options.path, active.installation)
          await this.options.checkModel()
          this.lease = this.options.activity.acquire('game-translation', () => this.stop())
          active.status = 'running'
          active.error = undefined
          active.failure = undefined
          active.session.setMode('running')
          this.lease.running()
        } else if (command.action === 'pause' && active.status === 'running') {
          active.status = 'paused'
          active.session.setMode('paused')
        } else if (command.action === 'resume' && active.status === 'paused') {
          active.status = 'running'
          active.session.setMode(active.showOriginal ? 'original' : 'running')
        } else if (command.action === 'showOriginal' && active.status === 'running') {
          active.showOriginal = command.enabled
          active.session.setMode(command.enabled ? 'original' : 'running')
        }
      }
      const snapshot = this.state(active.options.path, active.installation)
      this.options.publish(snapshot)
      return snapshot
    })
  }

  private release() {
    this.lease?.release()
    this.lease = undefined
  }

  private async stopTranslation(active: Active) {
    if (active.status === 'idle') return
    this.lease?.stopping()
    active.showOriginal = false
    active.status = 'idle'
    active.error = undefined
    active.failure = undefined
    const requested = active.session.setMode('stopped')
    try {
      if (requested.connected) {
        const deadline = Date.now() + 6000
        while (Date.now() < deadline && active.session.snapshot().connected && active.session.snapshot().appliedMode !== 'stopped') {
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        if (active.session.snapshot().appliedMode !== 'stopped') {
          active.error = 'unityRestoreUnconfirmed'
          this.recordFailure(active, 'stop', active.error)
        }
      }
    } finally {
      this.release()
    }
  }

  private async disconnect() {
    const active = this.active
    if (!active) return
    await this.stopTranslation(active)
    this.active = undefined
    try { await writeUnitySessionConfig(active.options.path, null, this.options) }
    finally { await active.session.close() }
    this.options.publish({ ...this.state(active.options.path, active.installation), error: active.error, failure: active.failure })
  }

  stop(): Promise<void> {
    return this.serialize(() => this.disconnect())
  }
}
