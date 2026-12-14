import { createServer, type ServerResponse } from 'node:http'
import { randomBytes, createHmac } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { obsOptions, type ObsOptions } from '../shared/obs-captions'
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
main{position:absolute;bottom:0;left:0;right:0;overflow-wrap:anywhere;white-space:pre-wrap;padding:.35em .6em}
</style>
<main hidden><div dir="auto"></div><div dir="auto"></div></main>
<script>
const box=document.querySelector('main'), [source,target]=box.children
const stream=new EventSource(location.pathname+'/events')
let hide
stream.onerror=()=>{box.hidden=true}
stream.onmessage=event=>{
  clearTimeout(hide)
  const {style:s,caption:c}=JSON.parse(event.data)
  const remaining=c && c.at+s.duration*1000-Date.now()
  source.textContent=c && s.display!=='target'?c.source:''
  target.textContent=c && s.display!=='source'?c.target:''
  box.hidden=!remaining || remaining<=0 || !box.textContent
  if(box.hidden)return
  Object.assign(box.style,{fontFamily:JSON.stringify(s.font)+', sans-serif',fontWeight:s.weight,
    lineHeight:s.lineHeight,textAlign:s.align,backgroundColor:s.background+Math.round(s.opacity*2.55).toString(16).padStart(2,'0')})
  Object.assign(source.style,{color:s.sourceColor,fontSize:s.sourceSize+'px'})
  Object.assign(target.style,{color:s.targetColor,fontSize:s.targetSize+'px'})
  hide=setTimeout(()=>{box.hidden=true},remaining)
}
</script>`

class Track {
  clients = new Set<ServerResponse>()
  caption?: Caption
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
    if (this.caption && Date.now() - this.caption.at >= style.duration * 1000) this.caption = undefined
    const data = 'data: ' + JSON.stringify({ style, caption: this.caption }) + '\n\n'
    for (const stream of client ? [client] : this.clients) {
      if (!stream.write(data)) stream.destroy()
    }
  }

  clear() {
    for (const timer of this.pending) clearTimeout(timer)
    this.pending.clear()
    this.delivered = ++this.sequence
    this.caption = undefined
    this.recent = []
    this.last = this.session = ''
    this.send()
  }

  update(session: string, segment: CaptionSegment, scene: Scene) {
    if (session !== this.session) {
      this.clear()
      this.session = session
    }
    const key = JSON.stringify([segment.segmentId, segment.sourceText, segment.translations])
    if (key === this.last) return
    this.last = key
    const previous = this.recent.at(-1)
    if (previous && previous.segmentId !== segment.segmentId && previous.startedAtMs > segment.startedAtMs) return
    if (previous?.segmentId === segment.segmentId) this.recent.pop()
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
        this.caption = { source: line.sourceText, target: line.translations.filter(t => t.state !== 'failed').map(t => t.text).filter(Boolean).join('\n'), at: Date.now() }
        this.send()
      }).catch(() => this.clear())
    }, this.style().delay)
    this.pending.add(timer)
  }
}

export class ObsCaptionsServer {
  private options?: ObsOptions
  private paths = { workspace: '', meeting: '' }
  private tracks: Record<Scene, Track>
  private address = ''
  private queue: Promise<unknown> = Promise.resolve()
  private heartbeat?: NodeJS.Timeout
  private server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'")
    const scene = scenes.find(s => this.options?.[s] && (req.url === this.paths[s] || req.url === this.paths[s] + '/events'))
    if (!scene || req.method !== 'GET' || 'http://' + req.headers.host !== this.address || (req.headers.origin && req.headers.origin !== this.address)) {
      res.writeHead(404).end()
      return
    }
    if (req.url === this.paths[scene]) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
      return
    }
    const track = this.tracks[scene]
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Connection': 'keep-alive' })
    track.clients.add(res)
    res.once('close', () => track.clients.delete(res))
    track.send(res)
  })

  constructor(private file: string, rules: () => Promise<WordRulesDocument>) {
    const style = () => this.options!.style
    this.tracks = { workspace: new Track(rules, style), meeting: new Track(rules, style) }
  }

  configure(raw: unknown) {
    const options = obsOptions.parse(raw)
    const operation = this.queue.then(async () => {
      if ((options.workspace || options.meeting) && !this.server.listening) await this.start()
      this.options = options
      for (const scene of scenes) {
        if (options[scene]) this.tracks[scene].send()
        else this.tracks[scene].clear()
      }
      if (!options.workspace && !options.meeting) this.stop()
      return {
        workspace: options.workspace ? this.address + this.paths.workspace : '',
        meeting: options.meeting ? this.address + this.paths.meeting : '',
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
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    for (const scene of scenes) this.paths[scene] = '/obs/' + createHmac('sha256', secret).update(scene).digest('hex')
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(port, '127.0.0.1', () => {
        this.server.off('error', reject)
        resolve()
      })
    })
    const address = this.server.address()
    if (!address || typeof address === 'string') throw new Error('OBS_LISTEN_FAILED')
    this.address = 'http://127.0.0.1:' + address.port
    try {
      if (!port) await writeFile(this.file, JSON.stringify({ port: address.port, secret }), { mode: 0o600 })
    } catch (error) {
      this.stop()
      throw error
    }
    this.heartbeat = setInterval(() => {
      for (const track of Object.values(this.tracks)) for (const res of track.clients) res.write(': ping\n\n')
    }, 15000)
  }

  workspace(id?: string, segment?: CaptionSegment) {
    if (!this.options?.workspace) return
    if (id && segment) this.tracks.workspace.update(id, segment, 'workspace')
    else this.tracks.workspace.clear()
  }

  meeting(snapshot: MeetingModeSnapshot) {
    if (!this.options?.meeting) return
    const segment = snapshot.segments?.at(-1)
    if (snapshot.surface === 'game' || snapshot.state !== 'running' || snapshot.paused || !snapshot.meetingId || !segment) {
      this.tracks.meeting.clear()
      return
    }
    this.tracks.meeting.update(snapshot.meetingId, segment, 'meeting')
  }

  stop() {
    clearInterval(this.heartbeat)
    if (this.server.listening) this.server.close()
    for (const track of Object.values(this.tracks)) {
      track.clear()
      for (const client of track.clients) client.end()
    }
    this.server.closeAllConnections()
    this.options = undefined
  }
}
