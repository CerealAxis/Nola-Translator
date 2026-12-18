import { listen } from '@tauri-apps/api/event'
import { emitTo } from '@tauri-apps/api/event'
import { obsLayout, obsOptions, type ObsOptions } from '../shared/obs-captions'
import { LANGUAGE_CODES } from '../shared/languages'
import { captionLanguages, selectedCaptions, shareAction, type ShareState } from '../shared/caption-sharing'
import type { CaptionSegment, EngineEvent, SessionConfig } from '../shared/contracts'
import type { MeetingModeSettings, MeetingModeSnapshot } from '../shared/meeting-mode'
import type { WordRulesDocument } from '../shared/word-rules'
import { projectSubtitleSegments } from '../shared/subtitle-word-rules'
import { workspaceClock } from './realtime'
import { storeInvoke } from './stores/adapter'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
type Scene = NonNullable<ShareState['scene']>
const tracks = ['workspace', ...LANGUAGE_CODES.map(code => 'workspace:' + code), 'meeting', 'meeting:uplink', 'meeting:downlink']
let obs: ObsOptions | undefined
let source: Pick<ShareState, 'scene' | 'session' | 'paused' | 'available'> = { available: [], paused: false }
let workspaceTargets: string[] = []
let meetingTargets: string[] = []
let shared = false
let ticker: ReturnType<typeof setInterval> | undefined
function syncClock(invoke: Invoke, meeting?: MeetingModeSnapshot) {
  if (!shared || source.paused || !source.session) return
  const clocks = meeting ? { uplink: meeting.uplinkClockMs, downlink: meeting.downlinkClockMs }
    : { workspace: workspaceClock(source.session) }
  void invoke('share:clock', [{ session: source.session, at: Date.now(), clocks }]).catch(console.error)
}
let generation = 0
let pending = Promise.resolve()
const recent: CaptionSegment[] = []
const lines = new Map<string, Array<{ source: string; target: string; at: number; id: string }>>()
const last = new Map<string, string>()
function clear(invoke: Invoke) {
  generation++
  recent.length = 0
  lines.clear()
  last.clear()
  if (obs) void invoke('obs:lines', [Object.fromEntries(tracks.map(key => [key, []]))]).catch(console.error)
}
function session(invoke: Invoke, scene: Scene, sessionId?: string, languages: string[] = [], paused = false) {
  if (!sessionId && scene !== source.scene) return
  const available = sessionId ? captionLanguages(languages) : []
  if (source.scene !== scene || source.session !== sessionId || available.join() !== source.available.join()) {
    clear(invoke)
    shared = false
    clearInterval(ticker)
    source = { scene: sessionId ? scene : undefined, session: sessionId, paused, available }
    void invoke('share:command', [{ action: 'stop' }]).catch(console.error)
    void emitTo('main', 'share:changed', [])
  } else if (source.paused !== paused) {
    clear(invoke)
    source.paused = paused
    void invoke('share:publish', [{ paused }]).catch(console.error)
    void emitTo('main', 'share:changed', [])
  }
}
function caption(invoke: Invoke, segment: CaptionSegment) {
  const { scene, session, paused } = source
  if (!scene || !session || paused || (!shared && (scene === 'face' || !obs?.[scene]))) return
  const key = JSON.stringify([segment.direction, segment.segmentId])
  const signature = JSON.stringify([segment.revision, segment.sourceText, segment.translations, segment.isFinal])
  if (last.get(key) === signature) return
  if (last.size >= 4096) last.delete(last.keys().next().value!)
  last.set(key, signature)
  const index = recent.findIndex(s => s.segmentId === segment.segmentId && s.direction === segment.direction)
  if (index >= 0) {
    if (recent[index].revision > segment.revision) return
    recent.splice(index, 1)
  }
  recent.push(segment)
  if (recent.length > 6) recent.shift()
  const snapshot = [...recent]
  const epoch = generation
  pending = pending.then(async () => {
    const rules = await storeInvoke('word-rules:snapshot', [], invoke) as WordRulesDocument
    if (epoch !== generation) return
    const line = projectSubtitleSegments(rules, snapshot, segment.sourceLanguage, scene === 'workspace' ? 'realtime' : 'meeting').at(-1)
    if (!line) return
    if (shared && segment.isFinal && segment.captureTimed) {
      const translations = Object.fromEntries(line.translations.filter(t => t.state === 'complete' && t.text?.trim()).map(t => [t.targetLanguage, t.text!.trim()]))
      await invoke('share:publish', [{ session, id: segment.segmentId, revision: segment.revision, source: line.sourceText.trim(),
        lane: scene === 'meeting' ? segment.direction : scene, started: segment.startedAtMs,
        sourceLanguage: line.sourceLanguage, translations, time: Date.now() }])
    }
    if (scene === 'face' || !obs?.[scene] || epoch !== generation) return
    const style = obs.style
    setTimeout(() => {
      if (epoch !== generation || !obs?.[scene]) return
      const update: Record<string, unknown> = {}
      const selected = scene === 'workspace' ? selectedCaptions(source.available, obs.workspaceLanguages) : undefined
      for (const track of tracks) {
        const [kind, filter] = track.split(':')
        if (scene !== kind || (filter && scene === 'meeting' && segment.direction !== filter)) continue
        const targets = line.translations.filter(t => scene === 'meeting' ||
          (selected?.includes(t.targetLanguage) && (!filter || filter === t.targetLanguage)))
        if (filter && scene === 'workspace' && !targets.length) continue
        const rows = (lines.get(track) ?? []).filter(r => r.id !== key && (!style.duration || Date.now() - r.at < style.duration * 1000))
        const original = selected && !selected.includes('source') ? '' : line.sourceText
        const translated = targets.filter(t => t.state !== 'failed').map(t => t.text).filter(Boolean).join('\n')
        if (original || translated) rows.push({ id: key, source: original, target: translated, at: Date.now() })
        lines.set(track, rows.slice(-6))
        update[track] = rows.slice(-style.maxLines)
      }
      void invoke('obs:lines', [update]).catch(console.error)
    }, style.delay)
  }).catch(error => {
    console.error(error)
    shared = false
    clearInterval(ticker)
    void invoke('share:command', [{ action: 'stop' }])
  })
}

export function prepareCaptions(channel: string, args: unknown[]) {
  if (channel === 'engine:start-session') {
    const config = args[0] as SessionConfig
    workspaceTargets = config.outputMode === 'source' ? [] : config.targetLanguages
  }
  if (channel === 'meeting-mode:start' || channel === 'meeting-mode:update') {
    const config = args[0] as MeetingModeSettings
    meetingTargets = [...(config.downlinkEnabled ? [config.localLanguage] : []),
      ...(config.uplinkEnabled ? [config.remoteLanguage] : []), ...config.extraTargets ?? []]
  }
}
export async function bootCaptions(invoke: Invoke) {
  await listen<[EngineEvent]>('engine:event', ({ payload: [event] }) => {
    if (event.type === 'sessionStarted') session(invoke, 'workspace', event.sessionId, workspaceTargets)
    if (event.type === 'sessionStopped') session(invoke, 'workspace')
    if (event.type === 'status' && source.scene === 'workspace' && (event.code === 'paused' || event.code === 'listening')) {
      session(invoke, 'workspace', source.session, workspaceTargets, event.code === 'paused')
    }
    if (event.type === 'caption' && event.sessionId === source.session) caption(invoke, event.segment)
  })
  await listen<[MeetingModeSnapshot]>('meeting-mode:changed', ({ payload: [event] }) => {
    if (event.surface !== 'meeting' || event.state !== 'running' || !event.meetingId) return session(invoke, 'meeting')
    session(invoke, 'meeting', event.meetingId, meetingTargets, event.paused)
    syncClock(invoke, event)
    for (const row of event.segments?.slice(-6) ?? []) caption(invoke, row)
  })
}
export async function broadcastInvoke(channel: string, args: unknown[], invoke: Invoke) {
  if (channel === 'obs:configure') {
    const options = obsOptions.parse(args[0])
    const result = await invoke(channel, [{ ...options, layout: obsLayout(options.style), tracks,
      workspaceLayout: obsLayout({ ...options.style, display: 'both' }) }])
    if (obs?.workspaceLanguages?.join() !== options.workspaceLanguages?.join() || !options.workspace) {
      for (const track of lines.keys()) if (track === 'workspace' || track.startsWith('workspace:')) lines.delete(track)
    }
    obs = options
    return result
  }
  const action = shareAction.parse(args[0])
  if (action.action === 'faceBegin' && (!source.scene || source.scene === 'face')) session(invoke, 'face', action.session, action.languages)
  if (source.scene === 'face' && 'session' in action && action.session === source.session) {
    if (action.action === 'faceEnd') session(invoke, 'face')
    if (action.action === 'facePause') session(invoke, 'face', source.session, source.available, action.paused)
    if (action.action === 'faceCaption') caption(invoke, { segmentId: action.id, revision: 1, startedAtMs: action.started,
      sourceText: action.source, sourceLanguage: action.sourceLanguage, isFinal: true, captureTimed: true,
      translations: [{ targetLanguage: action.language, text: action.text, state: 'complete', provider: 'meeting' }] })
  }
  if (action.action === 'start' && (source.paused || source.session !== action.session || source.scene !== action.scene ||
    action.languages.some(language => !source.available.includes(language)))) throw new Error('SHARE_UNAVAILABLE')
  const result = await invoke(channel, [action.action.startsWith('face') ? { action: 'status' } : action]) as ShareState
  shared = !!result.url
  clearInterval(ticker)
  if (shared && source.scene === 'workspace') ticker = setInterval(() => syncClock(invoke), 250)
  return { ...source, ...result }
}
