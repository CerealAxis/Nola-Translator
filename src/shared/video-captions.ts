import { captionText } from './video-subtitles'
import { captionPlacement, type VideoCue, type VideoRequest } from './video-translation'

export function styledCaptions(cues: VideoCue[], { options }: VideoRequest, scale: number, width: number) {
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
    const text = captionText(row, options.display, options.targetFirst)
    if (!text.trim()) continue
    const escape = (text: string) => text.replace(/\\/g, '\\\u2060').replace(/[{}]/g, '\\$&').replace(/\r\n?|\n/g, '\\N')
    const translated = '{\\fn' + (options.targetFont || options.font) + '\\fs' + (options.targetSize || options.size) +
      '\\1c' + color(options.targetColor || options.foreground) + '}' + escape(row.target) + '{\\r}'
    const escaped = options.display === 'both' && row.target
      ? (options.targetFirst ? [translated, escape(row.source)] : [escape(row.source), translated]).filter(Boolean).join('\\N')
      : escape(text)
    lines.push(['Dialogue: 0', time(row.start), time(row.end), 'Default', '', 0, 0, 0, '', position + escaped].join(','))
  }
  return lines.join('\n')
}
