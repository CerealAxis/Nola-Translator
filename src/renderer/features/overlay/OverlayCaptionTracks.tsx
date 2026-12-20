import type { CSSProperties } from 'react'
import type { OverlaySettings } from '../../../shared/settings'
import { CaptionTrack, type TrackLine } from './CaptionTrack'
import { captionScrimColor } from './scrimColor'

export function captionSurfaceStyle(config: OverlaySettings, opacity: number): CSSProperties {
  const scheme = config.colorScheme === 'light' ? 'light' : 'dark'
  return {
    '--overlay-background-color': config.backgroundColor,
    '--overlay-background-alpha': `${Math.round(opacity * 100)}%`,
    '--overlay-scrim-color': captionScrimColor(config.backgroundColor, opacity, scheme),
    '--overlay-source-color': config.sourceColor,
    '--overlay-translation-color': config.translationColor,
    '--overlay-font-size': `${config.fontSize}px`,
    '--overlay-font-weight': config.fontWeight,
    '--overlay-line-height': config.lineHeight,
    '--overlay-translation-font-size': `${config.translationFontSize}px`,
    '--overlay-translation-font-weight': config.translationFontWeight,
    '--overlay-translation-line-height': config.translationLineHeight,
  } as CSSProperties
}

type Track = { lines: readonly TrackLine[]; maxLines: number }

export function OverlayCaptionTracks({ source, translation, layout }: {
  source?: Track; translation?: Track; layout: OverlaySettings['layout']
}) {
  return <>
    {source && <CaptionTrack kind="source" layout={layout} {...source} />}
    {translation && <div className="nola-caption-translations">
      <CaptionTrack kind="translation" layout={layout} {...translation} />
    </div>}
  </>
}
