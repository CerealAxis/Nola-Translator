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

export { timestamp, parseTime, captionText } from '../../../shared/video-subtitles'
import { parseSubtitles } from '../../../shared/video-subtitles'
export function readCaptions(text: string): Cue[] {
  return parseSubtitles(text).cues
}
