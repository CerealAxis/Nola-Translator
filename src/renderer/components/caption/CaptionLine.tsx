/**
 * One caption line, source or translation. `CaptionStage` assembles the pairs, the
 * grid and the scrolling; this layer carries the focus ramp, the current-line marker
 * and the interim styling.
 *
 * The ramp is a continuous function, `max(0.42, 1 - 0.11 * distance)`, not a
 * three-step table: a step shows between rows 3 and 4 and readers notice the step.
 */

import { createContext, Fragment, memo, useContext, useId, type CSSProperties } from 'react'
import type { SubtitleCopySpan } from '../../../shared/subtitle-word-rules'

/** Floor for the ramp: earlier lines stop fading here rather than becoming unreadable. */
export const FOCUS_FLOOR = 0.42
/** Opacity lost per step away from the current line; 0.11 stays readable at body size. */
export const FOCUS_DECAY = 0.11
/** Extra dimming for interim, beyond the ramp. With the muted colour it marks "unconfirmed". */
export const INTERIM_FADE = 0.72
/**
 * Dimming applied to the whole block while paused. It sits beside the per-line
 * constants so the two multipliers can be read together: the worst case is
 * 0.42 × 0.72 × 0.8.
 */
export const PAUSED_DIM = 0.8

/** Translation sits one step below source in colour, not size: a size gap inflates row heights side by side. */
const TRANSLATION_COLOR = 'color-mix(in oklab, var(--foreground) 88%, var(--nola-ui-muted-foreground))'

export type CaptionLineKind = 'source' | 'translation'

export interface CaptionLineProps {
  /** Rows away from the current line; 0 is the line being spoken. Negative and non-finite read as 0. */
  distance?: number
  /** Unconfirmed segment: muted colour plus extra dimming, and no entrance motion. */
  interim?: boolean
  kind?: CaptionLineKind
  text: string
  /**
   * The unconfirmed tail of `text`. It is rendered in the muted colour while the
   * rest of the line keeps the foreground colour, so a reader can see which
   * words the model may still change. It is the tail of the line, not of the
   * segment: `interim` says the whole line is unconfirmed, this says which part
   * of it is.
   */
  tail?: string
  /** Type size in px, default 14 (the reading-first body step). */
  fontSize?: number
  /** Line height as a ratio, held at 1.65 so rows stay even as the type size changes. */
  lineHeight?: number
  /** Entrance motion. The most frequently played animation here, so callers pass true only on the row just appended. */
  entering?: boolean
  /** Paused: multiplies by `PAUSED_DIM`, declared at the top of this file. */
  paused?: boolean
  className?: string
  appearance?: 'caption' | 'message'
  'data-testid'?: string
  copySpans?: SubtitleCopySpan[]
}

/**
 * Focus ramp. Pure and therefore testable on its own. `distance <= 0` returns 1:
 * callers pass 0 for the current line, and a negative value is a bug better absorbed
 * here than turned into an opacity above 1.
 */
export function lineOpacity(distance: number): number {
  const steps = Number.isFinite(distance) && distance > 0 ? distance : 0
  return Math.max(FOCUS_FLOOR, 1 - FOCUS_DECAY * steps)
}

export const LiveLineBreaks = createContext<number | null>(null)

function sentenceLines(text: string, stableEnd = text.length) {
  if (text.length < 96) return text
  const lines = []
  let start = 0
  for (const match of text.matchAll(/[。！？；]|[.!?;](?=\s)/gu)) {
    const end = match.index + 1
    if (end > stableEnd) break
    if (end - start < 56 || end >= text.length) continue
    lines.push(<Fragment key={start}>{text.slice(start, end)}<br /></Fragment>)
    start = end
  }
  return lines.length ? [...lines, text.slice(start)] : text
}

export const CaptionLine = memo(function CaptionLine({
  distance = 0,
  interim = false,
  kind = 'source',
  text,
  tail,
  fontSize = 14,
  lineHeight = 1.65,
  entering = false,
  paused = false,
  className,
  appearance = 'caption',
  'data-testid': testId,
  copySpans,
}: CaptionLineProps) {
  const copyId = useId()
  const stable = useContext(LiveLineBreaks)
  const split = stable !== null && (!interim || kind === 'source' && stable > 0)
  const limit = split && interim ? Array.from(text).slice(0, stable).join('').length : undefined
  const message = appearance === 'message'
  const current = !message && distance <= 0 && !interim
  const opacity = lineOpacity(distance) * (interim ? INTERIM_FADE : 1)

  const style: CSSProperties | undefined = message ? undefined : {
    fontFamily: 'var(--font-content)',
    fontSize: `calc(${fontSize}px * var(--nola-text-scale, 1))`,
    lineHeight,
    letterSpacing: 'normal',
    opacity: paused ? opacity * PAUSED_DIM : opacity,
    // Interim is the only state that switches text colour; the two final levels ride the ramp.
    color: interim ? 'var(--nola-ui-muted-foreground)' : kind === 'translation' ? TRANSLATION_COLOR : 'var(--foreground)',
  }

  // The tail has to be the end of the line, otherwise the split would put the
  // confirmed text in the wrong place.
  const unconfirmed = tail && text.endsWith(tail) ? tail : ''
  const confirmed = unconfirmed ? text.slice(0, text.length - unconfirmed.length) : text

  return (
    <p
      data-slot="caption-line"
      data-kind={kind}
      data-current={current ? 'true' : 'false'}
      data-interim={interim ? 'true' : 'false'}
      data-testid={testId}
      data-subtitle-copy-id={copySpans ? copyId : undefined}
      data-subtitle-copy={copySpans ? JSON.stringify(copySpans) : undefined}
      // The 12px left slot holds the marker bar, which sits in the slot rather than over
      // the first stroke. `entering && !interim` is a hard condition: the engine revises
      // interim every 100-200ms, and replaying a 120ms animation at that rate is flicker.
      className={[
        message ? 'nola-caption-message-line' : 'relative my-0 min-w-0 flex-1 pl-3',
        entering && !interim ? 'nola-caption-enter' : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={style}
    >
      {current ? <span className="absolute inset-y-1 left-0 w-[2px] rounded-full bg-primary" aria-hidden="true" /> : null}
      {unconfirmed
        ? <>
          {confirmed ? <span className="nola-caption-confirmed" data-part="confirmed">{split ? sentenceLines(confirmed, limit) : confirmed}</span> : null}
          <span className="nola-caption-tail" data-part="tail" style={{ color: 'var(--nola-ui-muted-foreground)' }}>{unconfirmed}</span>
        </>
        : split ? sentenceLines(confirmed, limit) : confirmed}
    </p>
  )
})
