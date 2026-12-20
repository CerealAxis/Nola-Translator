import type { CSSProperties } from 'react'
import { fontFamilyCss } from '../../../shared/desktop-appearance'
import { captionPlacement, type VideoCue, type VideoOptions } from '../../../shared/video-translation'

export function VideoCaptionFrame({ cue, options, frame }: {
  cue: Pick<VideoCue, 'source' | 'target'>
  options: VideoOptions
  frame: CSSProperties & { height: number }
}) {
  const placement = captionPlacement(options)
  const fields = options.targetFirst ? ['target', 'source'] as const : ['source', 'target'] as const
  return <div className="video-frame" style={frame}>
    <div className="video-caption" style={{
      left: `${placement.x}%`, top: `${placement.y}%`, textAlign: options.align,
      transform: `translate(-50%, -${placement.anchorY}%)`,
      fontSize: options.size * frame.height / 540, fontFamily: fontFamilyCss(options.font), color: options.foreground,
    }}>
      {fields.filter(key => options.display === 'both' || key === options.display).map(key =>
        <div key={key}><span style={{
          ...(key === 'target' && options.display === 'both' ? {
            fontSize: (options.targetSize ?? options.size) * frame.height / 540,
            fontFamily: fontFamilyCss(options.targetFont ?? options.font), color: options.targetColor ?? options.foreground,
          } : {}),
          ...(options.opacity ? {
            backgroundColor: options.background + Math.round(options.opacity * 255 / 100).toString(16).padStart(2, '0'), textShadow: 'none',
          } : {}),
        }}>{cue[key]}</span></div>)}
    </div>
  </div>
}
