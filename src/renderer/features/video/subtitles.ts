import type { VideoCue as Cue } from '../../../shared/video-translation'
export type { Cue }

export function editCaption(cues: Cue[], index: number, command: 'lineBreak' | 'splitCue' | 'mergeCue', start: number, end: number) {
  const cue = cues[index]
  const left = cue.source.slice(0, start)
  const right = cue.source.slice(end)
  if (command === 'lineBreak') {
    return { index, caret: start + 1, rows: [{ ...cue, source: left + '\n' + right, target: '' }] }
  }
  if (command === 'mergeCue') {
    const previous = cues[index - 1]
    if (!previous || start || end) return
    const a = previous.source.trimEnd()
    const b = cue.source.trimStart()
    const space = a && b && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(a) && !/^[,.;:!?，。！？、]/.test(b) ? ' ' : ''
    return { index: index - 1, caret: a.length + space.length,
      rows: [{ ...previous, end: Math.max(previous.end, cue.end), source: a + space + b, target: '' }] }
  }
  const before = left.trimEnd()
  const after = cue.source.slice(start).trimStart()
  if (!before.trim() || !after.trim()) return
  const middle = Math.round((cue.start + (cue.end - cue.start) * before.length / (before.length + after.length)) * 1000) / 1000
  if (middle <= cue.start || middle >= cue.end) return
  return { index, caret: 0, rows: [
    { ...cue, source: before, target: '', end: middle },
    { ...cue, source: after, target: '', start: middle },
  ] }
}

export function timestamp(seconds: number) {
  const ms = Math.round(seconds * 1000)
  const parts = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
  return parts.map(n => String(n).padStart(2, '0')).join(':') + ',' + String(ms % 1000).padStart(3, '0')
}

export function parseTime(text: string) {
  if (!/^(?:\d+:)?[0-5]\d:[0-5]\d[,.]\d{3}$/.test(text)) return NaN
  return text.replace(',', '.').split(':').reduce((sum, n) => sum * 60 + Number(n), 0)
}

export function readCaptions(text: string): Cue[] {
  return text.trim().replace(/\r/g, '').split(/\n[ \t]*\n+/).flatMap(block => {
    const lines = block.split('\n')
    const i = lines.findIndex(line => line.includes('-->'))
    if (i < 0) return []
    const [from, to] = lines[i].trim().split(/\s*-->\s*/)
    const start = parseTime(from)
    const end = parseTime(to.split(/\s/)[0])
    return end > start ? [{ start, end, source: lines.slice(i + 1).join('\n'), target: '' }] : []
  })
}

export function captionText(cue: Cue, display: string) {
  if (display === 'source') return cue.source
  if (display === 'target') return cue.target
  return [cue.source, cue.target].filter(Boolean).join('\n')
}

export function saveCaptions(name: string, cues: Cue[], display: string) {
  const text = cues.filter(cue => captionText(cue, display).trim()).map((cue, index) =>
    [index + 1, timestamp(cue.start) + ' --> ' + timestamp(cue.end), captionText(cue, display)].join('\n')
  ).join('\n\n')
  const link = document.createElement('a')
  link.download = name.replace(/\.[^.]+$/, '') + '.srt'
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
