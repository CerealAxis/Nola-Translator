import type { VideoCue as Cue } from '../../../shared/video-translation'
export type { Cue }

export function captionLookup(cues: readonly Cue[], hidden: ReadonlySet<string>) {
  const indices = cues.flatMap((cue, index) => cue.end > cue.start && !hidden.has(cue.id!) ? [index] : [])
  const boundaries = [...new Set(indices.flatMap(index => [cues[index].start, cues[index].end]))].sort((a, b) => a - b)
  indices.sort((a, b) => cues[a].start - cues[b].start)

  // A min-heap keeps overlapping captions in the same order as the editor.
  const active: number[] = []
  let next = 0
  const rows = boundaries.map(time => {
    while (next < indices.length && cues[indices[next]].start === time) {
      const index = indices[next++]
      let slot = active.length
      while (slot && active[(slot - 1) >> 1] > index) {
        active[slot] = active[(slot - 1) >> 1]
        slot = (slot - 1) >> 1
      }
      active[slot] = index
    }
    while (active.length && cues[active[0]].end <= time) {
      const last = active.pop()!
      if (!active.length) break
      let slot = 0
      for (let child = 1; child < active.length; child = slot * 2 + 1) {
        if (child + 1 < active.length && active[child + 1] < active[child]) child++
        if (active[child] >= last) break
        active[slot] = active[child]
        slot = child
      }
      active[slot] = last
    }
    return active[0]
  })
  return (time: number): Cue | undefined => {
    let lo = 0
    let hi = boundaries.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (boundaries[mid] <= time) lo = mid + 1
      else hi = mid
    }
    return cues[rows[lo - 1]]
  }
}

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
