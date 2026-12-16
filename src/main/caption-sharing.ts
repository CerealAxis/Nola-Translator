import { randomBytes } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import { shareAction, type ShareState } from '../shared/caption-sharing'
import type { CaptionSegment } from '../shared/contracts'
import type { MeetingModeSnapshot } from '../shared/meeting-mode'
import type { WordRulesDocument } from '../shared/word-rules'
import { projectSubtitleSegments } from '../shared/subtitle-word-rules'
import { viewer, viewerAsset } from './caption-viewer'

type Scene = NonNullable<ShareState['scene']>
type Lane = 'workspace' | 'uplink' | 'downlink' | 'face'
type Listener = Partial<Record<Lane, number>>

function networks() {
  return Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
    /loopback|virtual|vmware|clash|wintun|vpn|tailscale|hyper-v|vethernet|docker|utun|wireguard|zerotier|^tun|^tap/i.test(name) ? [] :
      (entries ?? []).filter(net => net.family === 'IPv4' && !net.internal &&
        /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(net.address) && net.netmask !== '0.0.0.0')
        .map(({ address, netmask, mac }) => ({ name, address, netmask, mac })))
}

const ipv4 = (ip: string) => ip.split('.').reduce((value, part) => (value << 8) | Number(part), 0)
const message = (data: unknown) => 'data: ' + JSON.stringify(data) + '\n\n'

export class CaptionSharingServer {
  private server?: ReturnType<typeof createServer>
  private clients = new Map<ServerResponse, Listener>()
  private timer?: NodeJS.Timeout
  private scene?: Scene
  private session?: string
  private available: string[] = []
  private enabled: string[] = []
  private paused = false
  private expires?: number
  private url?: URL
  private network?: ReturnType<typeof networks>[number]
  private recent: CaptionSegment[] = []
  private generation = 0
  private title?: string
  private meetingClocks: Listener = {}
  private lastSnapshot = new Map<string, string>()
  private pendingStart = false

  constructor(
    private readonly rules: () => Promise<WordRulesDocument>,
    private readonly clock: (id: string) => number | undefined,
    private readonly changed: () => void,
  ) {}

  get active() { return !!this.url }

  snapshot(options = false): ShareState {
    return { scene: this.scene, title: this.title, session: this.session, available: this.available, paused: this.paused,
      languages: this.enabled, url: this.url?.href, connections: this.clients.size, expires: this.expires,
      networks: options ? networks().map(({ name, address }) => ({ name, address })) : undefined }
  }

  begin(scene: Scene, id: string, languages: string[]) {
    const available = [...new Set(languages.filter(code => code && code !== 'none' && code !== 'auto'))]
    if (this.session === id && this.scene === scene && this.available.join() === available.join()) return
    this.stop()
    this.scene = scene
    this.session = id
    this.available = available
    this.paused = false
    this.changed()
  }

  finish(scene: Scene) {
    if (this.scene !== scene) return
    this.scene = undefined
    this.session = undefined
    this.available = []
    this.paused = false
    this.stop()
  }

  syncClock(session: string) {
    if (this.scene !== 'workspace' || this.session !== session || this.paused || !this.clients.size) return
    const clock = this.clock(session)
    for (const client of this.clients.values()) client.workspace ??= clock
  }

  pause(scene: Scene, paused: boolean) {
    if (scene !== this.scene || paused === this.paused) return
    this.paused = paused
    this.recent = []
    this.meetingClocks = {}
    for (const res of this.clients.keys()) {
      this.clients.set(res, { face: Date.now() })
      res.write(message({ paused }))
    }
    if (!paused && this.session) this.syncClock(this.session)
    this.changed()
  }

  meeting(snapshot: MeetingModeSnapshot, languages: string[]) {
    if (snapshot.surface !== 'meeting' || snapshot.state !== 'running' || !snapshot.meetingId || !languages.length) {
      this.finish('meeting')
      return
    }
    this.begin('meeting', snapshot.meetingId, languages)
    this.pause('meeting', !!snapshot.paused)
    if (!this.active || this.paused) return
    for (const lane of ['uplink', 'downlink'] as const) {
      const clock = lane === 'uplink' ? snapshot.uplinkClockMs : snapshot.downlinkClockMs
      if (clock === undefined || !Number.isFinite(clock)) continue
      if (clock < (this.meetingClocks[lane] ?? 0)) { this.stop(); return }
      this.meetingClocks[lane] = clock
      for (const listener of this.clients.values()) listener[lane] ??= clock
    }
    const rows = snapshot.segments ?? []
    const seen = new Map<string, string>()
    for (const row of rows) {
      if (!row.captureTimed || !row.isFinal) continue
      const signature = row.revision + ':' + JSON.stringify(row.translations)
      seen.set(row.segmentId, signature)
      if (this.lastSnapshot.get(row.segmentId) !== signature) this.caption(snapshot.meetingId, row, row.direction)
    }
    this.lastSnapshot = seen
  }

  caption(session: string, segment: CaptionSegment, lane: Lane = 'workspace') {
    if (session !== this.session || !this.active || this.paused || !segment.isFinal || !segment.captureTimed || !this.clients.size) return
    const scene = this.scene
    const recent = this.recent
    const i = recent.findIndex(row => row.segmentId === segment.segmentId)
    if (i >= 0) {
      if (recent[i].revision > segment.revision) return
      recent.splice(i, 1)
    }
    recent.push(segment)
    if (recent.length > 6) recent.shift()
    const targets = [...this.clients].filter(([, client]) => segment.startedAtMs >= (client[lane] ?? Infinity))
    if (!targets.length) return
    const lines = [...recent]
    void this.rules().then(rules => {
      if (recent !== this.recent || this.paused || !this.active || (this.expires && Date.now() >= this.expires)) return
      const line = projectSubtitleSegments(rules, lines, segment.sourceLanguage, scene === 'workspace' ? 'realtime' : 'meeting').at(-1)
      if (!line) return
      const translations = Object.fromEntries(line.translations
        .filter(t => t.state === 'complete' && t.text?.trim() && this.enabled.includes(t.targetLanguage))
        .map(t => [t.targetLanguage, t.text!.trim()]))
      const source = line.sourceText.trim()
      if (!source && !Object.keys(translations).length) return
      const packet = message({ id: segment.segmentId, revision: segment.revision, source,
        sourceLanguage: line.sourceLanguage, translations, time: Date.now() })
      for (const [res, client] of targets) {
        if (this.clients.get(res) === client && !res.write(packet)) res.destroy()
      }
    }).catch(() => { if (recent === this.recent) this.stop() })
  }

  private closeClients() {
    this.recent = []
    this.lastSnapshot.clear()
    for (const client of this.clients.keys()) client.end(message({ end: true }))
    this.clients.clear()
  }

  stop() {
    this.generation++
    this.closeClients()
    this.enabled = []
    this.url = undefined
    this.network = undefined
    this.expires = undefined
    this.meetingClocks = {}
    this.title = undefined
    clearInterval(this.timer)
    const server = this.server
    this.server = undefined
    if (server) {
      server.close()
      setTimeout(() => server.closeAllConnections(), 500).unref()
    }
    this.changed()
  }

  private onRequest: Parameters<typeof createServer>[1] = (req, res) => {
    const url = this.url
    const net = this.network
    const remote = req.socket.remoteAddress
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; img-src data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'")
    if (!net || !url || req.method !== 'GET' || !remote || !isIPv4(remote) ||
      ((ipv4(remote) ^ ipv4(net.address)) & ipv4(net.netmask)) !== 0 ||
      req.headers.host !== url.host || (req.headers.origin && req.headers.origin !== url.origin) ||
      (this.expires && Date.now() >= this.expires)) return res.writeHead(404).end()
    if (req.url === url.pathname) return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(viewer(url.pathname))
    if (req.url === url.pathname + '/viewer.css' || req.url === url.pathname + '/viewer.js') {
      return viewerAsset(res, req.url.endsWith('.css') ? 'css' : 'js')
    }
    if (req.url === url.pathname + '/info') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ title: this.title, languages: this.enabled }))
    if (req.url !== url.pathname + '/stream' || this.clients.size >= 64) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(message({ paused: this.paused }))
    this.clients.set(res, { workspace: this.scene === 'workspace' && !this.paused ? this.clock(this.session!) : undefined,
      face: Date.now() })
    res.once('close', () => { if (this.clients.delete(res)) this.changed() })
    this.changed()
  }

  async command(raw: unknown): Promise<ShareState> {
    const action = shareAction.parse(raw)
    if (action.action === 'faceBegin' && (!this.scene || this.scene === 'face')) {
      this.begin('face', action.session, action.languages)
    }
    if (this.scene === 'face' && 'session' in action && action.session === this.session) {
      if (action.action === 'faceEnd') this.finish('face')
      if (action.action === 'facePause') this.pause('face', action.paused)
      if (action.action === 'faceCaption') this.caption(action.session, {
        segmentId: action.id, revision: 1, startedAtMs: action.started, sourceText: action.source,
        sourceLanguage: action.sourceLanguage, isFinal: true, captureTimed: true,
        translations: [{ targetLanguage: action.language, text: action.text, state: 'complete', provider: 'meeting' }],
      }, 'face')
    }
    if (action.action === 'stop') this.stop()
    if (action.action === 'rotate' && this.url) {
      this.closeClients()
      this.url.pathname = '/' + randomBytes(24).toString('base64url')
      this.changed()
    }
    if (action.action !== 'start') return this.snapshot(action.action === 'options')
    const network = networks().find(net => net.address === action.address)
    if (this.active || this.pendingStart || !network || this.paused || action.session !== this.session ||
      action.scene !== this.scene || action.languages.some(lang => !this.available.includes(lang))) throw new Error('SHARE_UNAVAILABLE')
    const generation = ++this.generation
    const server = createServer(this.onRequest)
    this.pendingStart = true
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, network.address, () => { server.off('error', reject); resolve() })
      })
      const address = server.address()
      if (!address || typeof address === 'string' || generation !== this.generation || this.paused) throw new Error('SHARE_CANCELLED')
      this.server = server
      this.network = network
      this.enabled = [...new Set(action.languages)]
      this.title = action.title
      this.expires = action.minutes ? Date.now() + action.minutes * 60000 : undefined
      this.url = new URL('http://' + network.address + ':' + address.port + '/' + randomBytes(24).toString('base64url'))
      server.on('error', () => { if (this.server === server) this.stop() })
      this.timer = setInterval(() => {
        if ((this.expires && Date.now() >= this.expires) || !networks().some(item => item.address === network.address &&
          item.mac === network.mac && item.name === network.name && item.netmask === network.netmask)) { this.stop(); return }
        for (const client of this.clients.keys()) {
          if (!client.write(message({ paused: this.paused }))) client.destroy()
        }
      }, 2000)
      this.changed()
      return this.snapshot()
    } catch (error) {
      server.close()
      throw error
    } finally { this.pendingStart = false }
  }
}
