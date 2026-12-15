import type { WordRulesDocument } from '../shared/word-rules'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { supportsTranslationOptimization } from '../shared/text-processing'
import { captionPlacement, maskVideoCue, supportsVideoContext } from '../shared/video-translation'
import type { VideoCue, VideoProgress, VideoRequest, VideoStage } from '../shared/video-translation'
import type { DirectModelRequest, DirectModelResult } from '../shared/agent-workspace'
import type { EngineLaunchSpec } from './engine-process'
import { detectSpeech, segmentCues } from './video-segmentation'
import { pcmWav } from './tts/adapters/audio-utils'

const exec = promisify(execFile)
async function runMediaTool(command: string, args: string[], cwd: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const task = exec(command, args, { cwd, signal, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
  // Abort rejects execFile before Windows releases the child's open media files.
  const closed = new Promise<void>(resolve => task.child.once('close', () => resolve()))
  try {
    return await task
  } finally {
    await closed
  }
}

const pcm = (rate: number) => ['-f', 's16le', '-ar', String(rate), '-ac', '1']
const voiceRate = 24000
const speechRate = 16000

type MediaServices = {
  wordRules?: () => Promise<WordRulesDocument>
  ffmpeg: string
  segment: (binding: string, texts: string[], progress: (index: number) => void) => Promise<string[][]>
  speaker: () => EngineLaunchSpec
  infer: (request: DirectModelRequest, signal: AbortSignal) => Promise<DirectModelResult>
  progress: (event: VideoProgress) => void
}

function speechSpans(log: string, duration: number) {
  const spans: Array<{ start: number; end: number }> = []
  let start = 0
  const add = (end: number) => {
    while (end - start > 24) {
      spans.push({ start, end: start + 20 })
      start += 20
    }
    if (end - start >= 0.15) spans.push({ start, end })
  }
  for (const match of log.matchAll(/silence_(start|end): ([-\d.]+)/g)) {
    const boundary = Math.max(0, Math.min(duration, Number(match[2])))
    if (match[1] === 'start') add(boundary)
    else start = boundary
  }
  add(duration)
  const joined: typeof spans = []
  for (const span of spans) {
    const previous = joined.at(-1)
    if (previous && span.end - previous.start < 24 && span.start - previous.end < 2) previous.end = span.end
    else joined.push(span)
  }
  return joined
}

function styledCaptions(cues: VideoCue[], { options }: VideoRequest, scale: number, width: number) {
  const { x, y, alignment } = captionPlacement(options)
  const position = '{\\pos(' + Math.round(width * x / 100) + ',' + Math.round(540 * y / 100) + ')}'
  const color = (hex: string, opacity = 100) => {
    const alpha = Math.round(255 * (1 - opacity / 100)).toString(16).padStart(2, '0')
    return '&H' + alpha + hex.slice(5) + hex.slice(3, 5) + hex.slice(1, 3)
  }
  const time = (seconds: number) => {
    const cs = Math.round(seconds * scale * 100)
    const pad = (n: number) => String(n).padStart(2, '0')
    return Math.floor(cs / 360000) + ':' + pad(Math.floor(cs / 6000) % 60) + ':' + pad(Math.floor(cs / 100) % 60) + '.' + pad(cs % 100)
  }
  const style = ['Default', options.font, options.size, color(options.foreground), '&H00000000',
    options.opacity ? color(options.background, options.opacity) : '&H00000000', '&H00000000',
    0, 0, 0, 0, 100, 100, 0, 0, options.opacity ? 3 : 1, options.opacity ? 2 : 1, 0, alignment,
    Math.round(width * 0.05), Math.round(width * 0.05), 0, 1]
  const lines = [
    '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: ' + width, 'PlayResY: 540', 'ScaledBorderAndShadow: yes',
    '[V4+ Styles]',
    'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
    'Style: ' + style.join(','),
    '[Events]', 'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text',
  ]
  for (const row of cues) {
    const text = options.display === 'both' ? [row.source, row.target].filter(Boolean).join('\n') : row[options.display]
    if (!text.trim()) continue
    const escaped = text.replace(/\\/g, '\\\u2060').replace(/[{}]/g, '\\$&').replace(/\r\n?|\n/g, '\\N')
    lines.push(['Dialogue: 0', time(row.start), time(row.end), 'Default', '', 0, 0, 0, '', position + escaped].join(','))
  }
  return lines.join('\n')
}

function subtitleFile(cues: VideoCue[], request: VideoRequest, scale: number) {
  const time = (seconds: number) => {
    const ms = Math.round(seconds * scale * 1000)
    const clock = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    return clock.map(n => String(n).padStart(2, '0')).join(':') + ',' + String(ms % 1000).padStart(3, '0')
  }
  return cues.map((cue, i) => {
    const text = request.options.display === 'both' ? [cue.source, cue.target] : [cue[request.options.display]]
    return [i + 1, time(cue.start) + ' --> ' + time(cue.end), ...text.filter(Boolean)].join('\n')
  }).join('\n\n')
}

export async function processVideo(request: VideoRequest, input: string, destination: string | undefined,
  services: MediaServices, signal: AbortSignal) {
  const { options, source, target, id } = request
  const directory = await mkdtemp(join(tmpdir(), 'nola-video-'))
  const local = (name: string) => join(directory, name)
  const report = (stage: VideoStage, done = 0, total = 0) => services.progress({ id, stage, done, total })
  const ffmpeg = async (args: string[], verbose = false) => {
    const { stderr } = await runMediaTool(services.ffmpeg, ['-nostdin', '-hide_banner', '-nostats', '-loglevel', verbose ? 'info' : 'error',
      '-y', '-protocol_whitelist', 'file,pipe', ...args], directory, signal)
    return stderr
  }
  const infer = (kind: 'mt' | 'asr' | 'tts', data: Partial<DirectModelRequest>) => {
    signal.throwIfAborted()
    if (!options[kind]) throw new Error('VIDEO_MODEL_' + kind)
    return services.infer({ id: randomUUID(), model: options[kind], taskMode: 'offline', kind, source, target, ...data }, signal)
  }

  async function recognize() {
    report('audio')
    const filters = [options.noise && 'afftdn', 'silencedetect=noise=-38dB:d=0.4'].filter(Boolean).join(',')
    const log = await ffmpeg(['-i', input, '-map', '0:a:0', '-af', filters, ...pcm(speechRate), 'source.pcm'], true)
    const data = local('source.pcm')
    const duration = (await stat(data)).size / (speechRate * 2)
    const spans = options.punct === 'off'
      ? speechSpans(log, duration)
      : await detectSpeech(data, speechRate, signal)
    const cues: VideoCue[] = []
    let labels: Array<number | null> = []
    if (options.speaker && spans.some(span => span.end - span.start >= 2)) {
      report('speaker')
      await writeFile(local('spans.json'), JSON.stringify(spans))
      const spec = services.speaker()
      const result = await runMediaTool(spec.command, [...spec.args, directory], spec.cwd, signal)
      labels = JSON.parse(result.stdout)
    }
    const audio = await open(data, 'r')
    try {
      for (const [index, span] of spans.entries()) {
        report('asr', index, spans.length)
        const first = Math.round(span.start * speechRate)
        const samples = Buffer.alloc((Math.round(span.end * speechRate) - first) * 2)
        await audio.read(samples, 0, samples.length, first * 2)
        const result = await infer('asr', { scenario: 'video', audio: 'data:audio/wav;base64,' + pcmWav(samples, speechRate).toString('base64') })
        if (result.text.trim()) cues.push({ ...span, speaker: labels[index] ?? undefined, source: result.text.trim(), target: '' })
      }
    } finally {
      await audio.close()
    }
    if (!cues.length) throw new Error('VIDEO_NO_SPEECH')
    if (options.punct === 'off') return cues
    return segmentCues(cues, options.punct === 'llm'
      ? texts => services.segment(options.splitModel, texts, index => report('punct', index, texts.length))
      : undefined)
  }

  async function translate(cues: VideoCue[]) {
    const translateText = async (text: string) => {
      const result = await infer('mt', { scenario: 'video', text, glossary: options.glossary ? undefined : [], skipUnsupportedGlossary: true })
      if (!result.text.trim()) throw new Error('VIDEO_EMPTY_TRANSLATION')
      return result.text.trim()
    }
    for (let i = 0; i < cues.length;) {
      report('mt', i, cues.length)
      const first = cues[i]
      if (first.target.trim() || !first.source.trim()) { i++; continue }
      const group = [first]
      while (options.context && supportsVideoContext(options.mt) && group.length < 4) {
        const next = cues[i + group.length]
        if (!next?.source.trim() || next.target.trim() || next.speaker !== first.speaker || next.start - group.at(-1)!.end > 3) break
        group.push(next)
      }
      if (group.length > 1) {
        const lines = (await translateText(group.map(row => row.source.replace(/\s+/g, ' ')).join('\n'))).split(/\r?\n/).filter(s => s.trim())
        if (lines.length === group.length) {
          group.forEach((row, n) => { row.target = lines[n].trim() })
          i += group.length
          continue
        }
      }
      for (const row of group) row.target = await translateText(row.source)
      i += group.length
    }
  }

  async function dub(cues: VideoCue[]) {
    const lines = cues.filter(row => row.target.trim()).sort((a, b) => a.start - b.start)
    if (!lines.length) throw new Error('VIDEO_EMPTY_TRANSLATION')
    const durations: number[] = []
    let scale = 1
    for (const [i, line] of lines.entries()) {
      report('tts', i, lines.length)
      const { audio } = await infer('tts', { text: line.target, voiceRef: options.voice })
      if (!audio) throw new Error('VIDEO_NO_AUDIO')
      await writeFile(local('speech'), Buffer.from(audio.slice(audio.indexOf(',') + 1), 'base64'))
      const tempo = options.rate === 1 ? [] : ['-af', 'atempo=' + options.rate]
      await ffmpeg(['-i', 'speech', ...tempo, ...pcm(voiceRate), i + '.pcm'])
      const duration = (await stat(local(i + '.pcm'))).size / (voiceRate * 2)
      durations.push(duration)
      if (options.slow) scale = Math.max(scale, Math.min(2, duration / (line.end - line.start) / (options.speed ? 1.2 : 1)))
    }
    const track = await open(local('dub.pcm'), 'w')
    let offset = 0
    try {
      for (const [i, line] of lines.entries()) {
        report('sync', i, lines.length)
        const start = Math.max(offset, Math.round(line.start * scale * voiceRate) * 2)
        const slot = Math.max(0.1, Math.min(line.end, lines[i + 1]?.start ?? line.end) * scale - start / (2 * voiceRate))
        const speed = Math.min(4, durations[i] / slot)
        let path = i + '.pcm'
        if (options.speed && speed > 1) {
          await ffmpeg([...pcm(voiceRate), '-i', path, '-af', 'atempo=' + speed, ...pcm(voiceRate), 'timed.pcm'])
          path = 'timed.pcm'
        }
        const bytes = await readFile(local(path))
        await track.write(bytes, 0, bytes.length, start)
        offset = start + bytes.length
      }
    } finally {
      await track.close()
    }
    return { scale, end: offset / (voiceRate * 2) }
  }

  async function render(cues: VideoCue[], output: string) {
    const { scale, end } = options.dub ? await dub(cues) : { scale: 1, end: 0 }
    report('output')
    const info = await ffmpeg(['-i', input, '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-'], true)
    const clock = /Duration: (\d+):(\d+):([\d.]+)/.exec(info)
    const duration = clock ? (Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])) * scale : 0
    const hasAudio = /Stream #0:\d+[^\n]*Audio:/.test(info)
    const args = ['-i', input]
    const video = []
    const audio = []
    if (scale > 1) video.push('setpts=' + scale + '*PTS')
    if (options.dub) {
      args.push(...pcm(voiceRate), '-i', 'dub.pcm')
      if (duration && end > duration) video.push('tpad=stop_mode=clone:stop_duration=' + (end - duration))
    }
    if (options.embed !== 'none' && services.wordRules && supportsTranslationOptimization(options.mt)) {
      const rules = await services.wordRules()
      cues = cues.map(cue => maskVideoCue(cue, rules, source, target))
    }
    if (options.embed === 'hard') {
      const dimensions = /Video:[^\n]*?\b([1-9]\d*)x([1-9]\d*)\b/.exec(info)
      const width = dimensions ? Math.round(540 * Number(dimensions[1]) / Number(dimensions[2])) : 960
      await writeFile(local('captions.ass'), styledCaptions(cues, request, scale, width))
      // libass Justify aligns lines inside the block independently of its position.
      const justify = { left: 1, center: 2, right: 3 }[options.align]
      video.push('subtitles=captions.ass:force_style=Justify=' + justify)
    } else if (options.embed === 'soft') {
      await writeFile(local('captions.srt'), subtitleFile(cues, request, scale))
      args.push('-i', 'captions.srt')
    }
    args.push('-map', '0:v:0')
    if (!video.length && (options.container === 'MKV' || /Video: h264/.test(info))) {
      args.push('-c:v', 'copy')
    } else {
      video.push('pad=ceil(iw/2)*2:ceil(ih/2)*2')
      args.push('-vf', video.join(','), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '18')
    }
    if (options.dub && (!options.music || !hasAudio)) args.push('-map', '1:a:0')
    else if (hasAudio) {
      if (options.noise) audio.push('afftdn')
      if (scale > 1) audio.push('atempo=' + 1 / scale)
      audio.push('volume=' + options.volume / 100)
      if (options.dub) {
        audio.push('aformat=channel_layouts=stereo', 'pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c1-0.5*c0')
        args.push('-filter_complex', '[0:a:0]' + audio.join(',') + '[bg];[bg][1:a:0]amix=inputs=2:normalize=0:duration=longest[mix]', '-map', '[mix]')
      } else args.push('-map', '0:a:0?', '-af', audio.join(','))
    }
    if (options.embed === 'soft') args.push('-map', options.dub ? '2:s:0' : '1:s:0', '-c:s', options.container === 'MKV' ? 'srt' : 'mov_text')
    args.push('-c:a', 'aac', '-b:a', '192k')
    const temp = join(dirname(output), '.nola-' + id + '.' + options.container.toLowerCase())
    try {
      await ffmpeg([...args, temp])
      signal.throwIfAborted()
      await rename(temp, output)
    } finally {
      await rm(temp, { force: true })
    }
  }

  try {
    const needsText = request.action !== 'export' || options.dub || options.embed !== 'none'
    const cues = request.cues.length || !needsText ? request.cues : await recognize()
    if (request.action === 'translate' || (request.action === 'export' && (options.dub || (needsText && options.display !== 'source')))) {
      await translate(cues)
    }
    if (destination) await render(cues, destination)
    return { cues, path: destination }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
