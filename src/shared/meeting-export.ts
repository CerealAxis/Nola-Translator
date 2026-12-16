import type { CaptionSegment } from './contracts'

function timestamp(milliseconds: number, decimal: ',' | '.'): string {
  const total = Math.max(0, Math.round(milliseconds))
  const hours = Math.floor(total / 3_600_000)
  const minutes = Math.floor((total % 3_600_000) / 60_000)
  const seconds = Math.floor((total % 60_000) / 1000)
  const millis = total % 1000
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}${decimal}${millis.toString().padStart(3, '0')}`
}

function endTime(segments: CaptionSegment[], index: number): number {
  const segment = segments[index]
  if (segment.endedAtMs !== undefined) return segment.endedAtMs
  const next = segments[index + 1]
  return next ? Math.max(segment.startedAtMs, next.startedAtMs - 1) : segment.startedAtMs + 2000
}

function lines(segment: CaptionSegment): string[] {
  return [
    segment.sourceText,
    ...segment.translations.filter((item) => item.state === 'complete' && item.text).map((item) => item.text as string),
  ]
}

export function exportText(segments: CaptionSegment[]): string {
  return segments.map((segment) => lines(segment).join('\n')).join('\n\n')
}

export function exportMarkdown(segments: CaptionSegment[], untimed = false): string {
  return segments.map(row => (untimed ? '' : `**[${timestamp(row.startedAtMs, '.')}]**  \n`)
    + lines(row).join('\n').replace(/\n/g, '  \n')).join('\n\n')
}

export function exportSrt(segments: CaptionSegment[]): string {
  return segments.map((segment, index) => [
    index + 1,
    `${timestamp(segment.startedAtMs, ',')} --> ${timestamp(endTime(segments, index), ',')}`,
    ...lines(segment),
  ].join('\n')).join('\n\n')
}

export function exportWebVtt(segments: CaptionSegment[]): string {
  const cues = segments.map((segment, index) => [
    `${timestamp(segment.startedAtMs, '.')} --> ${timestamp(endTime(segments, index), '.')}`,
    ...lines(segment),
  ].join('\n')).join('\n\n')
  return `WEBVTT\n\n${cues}`
}
