import { createServer, type ServerResponse } from 'node:http'
import { randomBytes, createHmac } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { obsLayout, obsOptions, type ObsOptions } from '../shared/obs-captions'
import { LANGUAGE_CODES } from '../shared/languages'
import type { CaptionSegment } from '../shared/contracts'
import type { MeetingModeSnapshot } from '../shared/meeting-mode'
import type { WordRulesDocument } from '../shared/word-rules'
import { projectSubtitleSegments } from '../shared/subtitle-word-rules'

type Scene = 'meeting' | 'workspace'
type Caption = { source: string; target: string; at: number }
const scenes: Scene[] = ['workspace', 'meeting']

const page = `<!doctype html><meta charset="utf-8"><title>Nola OBS</title>
<style>
body{margin:0;background:transparent;overflow:hidden}
main{position:absolute;inset:0}
section{transition:opacity .2s}
@media(prefers-reduced-motion:reduce){section{transition:none}}
</style>
<main></main>
<script>
const box=document.querySelector('main')
const stream=new EventSource(location.pathname+'/events')
let timers=[]
function clear(){
  timers.forEach(clearTimeout)
  timers=[]
  box.replaceChildren()
}
stream.onerror=clear
stream.onmessage=event=>{
  clear()
  const {style,layout,lines}=JSON.parse(event.data)
  Object.assign(box.style,layout.frame)
  for(const line of lines) {
    if (style.display==='target'&&!line.target || style.display==='source'&&!line.source) continue
    const row=document.createElement('section')
    Object.assign(row.style,layout.row)
    for(const field of ['source','target']){
      const part=document.createElement('div')
      part.dir='auto'
      part.textContent=line[field]
      Object.assign(part.style,layout[field])
      row.append(part)
    }
    box.append(row)
    if(style.duration){
      const remaining=line.at+style.duration*1000-Date.now()
      timers.push(setTimeout(()=>row.style.opacity=0,Math.max(0,remaining-200)))
      timers.push(setTimeout(()=>row.remove(),Math.max(0,remaining)))
    }
  }
}
</script>`

class Track {
  clients = new Set<ServerResponse>()
  private lines: Caption[] = []
  private visibleId = ''
  private pending = new Set<NodeJS.Timeout>()
  private last = ''
  private session = ''
  private sequence = 0
  private delivered = 0
  private recent: CaptionSegment[] = []

  constructor(private rules: () => Promise<WordRulesDocument>, private style: () => ObsOptions['style']) {}

  send(client?: ServerResponse) {
    if (!this.clients.size && !client) return
    const style = this.style()
    if (style.duration) this.lines = this.lines.filter(line => Date.now() - line.at < style.duration * 1000)
    const lines = this.lines.slice(-style.maxLines)
    const data = 'data: ' + JSON.stringify({ style, layout: obsLayout(style), lines }) + '\n\n'
    for (const stream of client ? [client] : this.clients) {
      if (!stream.write(data)) stream.destroy()
    }
  }

  clear() {
    for (const timer of this.pending) clearTimeout(timer)
    this.pending.clear()
    this.delivered = ++this.sequence
    this.lines = []
    this.visibleId = ''
    this.recent = []
    this.last = this.session = ''
    this.send()
  }

  disconnect() {
    this.clear()
    for (const client of this.clients) client.end()
    this.clients.clear()
  }

  update(session: string, segment: CaptionSegment, scene: Scene) {
    if (session !== this.session) {
      this.clear()
      this.session = session
    }
    const key = JSON.stringify([segment.direction, segment.segmentId, segment.sourceText, segment.translations])
    if (key === this.last) return
    this.last = key
    const previous = this.recent.at(-1)
    if (previous && previous.segmentId !== segment.segmentId && previous.startedAtMs > segment.startedAtMs) return
    if (previous?.segmentId === segment.segmentId && previous.direction === segment.direction) this.recent.pop()
    this.recent.push(segment)
    if (this.recent.length > 6) this.recent.shift()
    const recent = [...this.recent]
    const sequence = ++this.sequence
    const timer = setTimeout(() => {
      this.pending.delete(timer)
      void this.rules().then(rules => {
        if (sequence <= this.delivered) return
        this.delivered = sequence
        const line = projectSubtitleSegments(rules, recent, segment.sourceLanguage, scene === 'meeting' ? 'meeting' : 'realtime').at(-1)!
        const id = JSON.stringify([segment.direction, segment.segmentId])
        if (this.visibleId === id) this.lines.pop()
        this.visibleId = id
        this.lines.push({ source: line.sourceText, target: line.translations.filter(t => t.state !== 'failed').map(t => t.text).filter(Boolean).join('\n'), at: Date.now() })
        if (this.lines.length > 6) this.lines.shift()
        this.send()
      }).catch(() => this.clear())
    }, this.style().delay)
    this.pending.add(timer)
  }
}

export class ObsCaptionsServer {
  private options?: ObsOptions
  private sources = new Map<string, { scene: Scene; filter: string; path: string; track: Track }>()
  private keys = new Map<string, string>()
  private secret = ''
  private port = 0
  private address = ''
  private queue: Promise<unknown> = Promise.resolve()
  private heartbeat?: NodeJS.Timeout
  private server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'")
    const source = this.sources.get(this.keys.get(req.url?.replace(/\/events$/, '') ?? '') ?? '')
    if (!source || !this.options || req.method !== 'GET' || 'http://' + req.headers.host !== this.address || (req.headers.origin && req.headers.origin !== this.address)) {
      res.writeHead(404).end()
      return
    }
    if (!req.url?.endsWith('/events')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
      return
    }
    const track = source.track
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Connection': 'keep-alive' })
    track.clients.add(res)
    res.once('close', () => track.clients.delete(res))
    track.send(res)
  })

  constructor(private file: string, private rules: () => Promise<WordRulesDocument>) {}

  private setSource(scene: Scene, filter: string, salt = '') {
    const id = scene + (filter ? ':' + filter : '')
    const old = this.sources.get(id)
    if (old) {
      this.keys.delete(old.path)
      old.track.disconnect()
    }
    const hash = createHmac('sha256', this.secret).update(id + salt).digest()
    const path = '/' + hash.subarray(0, 6).toString('base64url')
    this.keys.set(path, id)
    const track = new Track(this.rules, () => this.options!.style)
    this.sources.set(id, { scene, filter, path, track })
  }

  private salts: Record<string, string> = {}

  private async reset(scene: Scene, filter: string) {
    const id = scene + (filter ? ':' + filter : '')
    const salt = randomBytes(16).toString('hex')
    const salts = { ...this.salts, [id]: salt }
    const temporary = this.file + '.tmp'
    await writeFile(temporary, JSON.stringify({ port: this.port, secret: this.secret, salts }), { mode: 0o600 })
    await rename(temporary, this.file)
    this.salts = salts
    this.setSource(scene, filter, salt)
  }

  configure(raw: unknown) {
    const options = obsOptions.parse(raw)
    const operation = this.queue.then(async () => {
      if (!this.server.listening) await this.start()
      const pick = options.source
      const id = (scene: Scene) => scene + (pick?.scene === scene && pick.filter ? ':' + pick.filter : '')
      if (pick) {
        if (!this.sources.has(id(pick.scene))) throw new Error('OBS_INVALID_FILTER')
        if (pick.reset) await this.reset(pick.scene, pick.filter)
      }
      this.options = options
      for (const { scene, track } of this.sources.values()) {
        if (options[scene]) track.send()
        else track.clear()
      }
      return {
        workspace: this.address + this.sources.get(id('workspace'))!.path,
        meeting: this.address + this.sources.get(id('meeting'))!.path,
      }
    })
    this.queue = operation.catch(() => {})
    return operation
  }

  private async start() {
    let port = 0
    let secret = randomBytes(32).toString('hex')
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8'))
      if (/^[a-f0-9]{64}$/.test(saved.secret) && Number.isInteger(saved.port) && saved.port > 1023 && saved.port <= 65535) {
        secret = saved.secret
        port = saved.port
        this.salts = saved.salts ?? {}
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    this.secret = secret
    for (const scene of scenes) {
      for (const filter of ['', ...(scene === 'meeting' ? ['uplink', 'downlink'] : LANGUAGE_CODES)]) {
        this.setSource(scene, filter, this.salts[scene + (filter ? ':' + filter : '')])
      }
    }
    await new Promise<void>((resolve, reject) => {
      const listen = (preferred: number) => {
        const error = (cause: NodeJS.ErrnoException) => {
          this.server.off('listening', ready)
          if (!port && preferred && cause.code === 'EADDRINUSE') listen(0)
          else reject(cause)
        }
        const ready = () => { this.server.off('error', error); resolve() }
        this.server.once('error', error)
        this.server.listen(preferred, '127.0.0.1', ready)
      }
      listen(port || 17836)
    })
    const address = this.server.address()
    if (!address || typeof address === 'string') throw new Error('OBS_LISTEN_FAILED')
    this.port = address.port
    this.address = 'http://127.0.0.1:' + address.port
    try {
      if (!port) await writeFile(this.file, JSON.stringify({ port: address.port, secret }), { mode: 0o600 })
    } catch (error) {
      this.stop()
      throw error
    }
    this.heartbeat = setInterval(() => {
      for (const { track } of this.sources.values()) for (const res of track.clients) res.write(': ping\n\n')
    }, 15000)
  }

  workspace(id?: string, segment?: CaptionSegment) {
    if (!this.options?.workspace) return
    for (const { scene, filter, track } of this.sources.values()) {
      if (scene !== 'workspace') continue
      if (!id || !segment) { track.clear(); continue }
      const translations = filter ? segment.translations.filter(row => row.targetLanguage === filter) : segment.translations
      if (!filter || translations.length) track.update(id, { ...segment, translations }, scene)
    }
  }

  meeting(snapshot: MeetingModeSnapshot) {
    if (!this.options?.meeting) return
    for (const { scene, filter, track } of this.sources.values()) {
      if (scene !== 'meeting') continue
      const segment = snapshot.segments?.findLast(row => !filter || row.direction === filter)
      if (snapshot.surface === 'game' || snapshot.state !== 'running' || snapshot.paused || !snapshot.meetingId || !segment) track.clear()
      else track.update(snapshot.meetingId, segment, scene)
    }
  }

  stop() {
    clearInterval(this.heartbeat)
    if (this.server.listening) this.server.close()
    for (const { track } of this.sources.values()) track.disconnect()
    this.sources.clear()
    this.keys.clear()
    this.server.closeAllConnections()
    this.options = undefined
  }
}
