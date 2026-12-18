import { z } from 'zod'

const color = z.string().regex(/^#[0-9a-f]{6}$/i)
export const obsOptions = z.object({
  source: z.object({
    scene: z.enum(['workspace', 'meeting']),
    filter: z.string().max(24).regex(/^[a-zA-Z\d-]*$/),
    reset: z.boolean().optional(),
  }).optional(),
  workspace: z.boolean(),
  workspaceLanguages: z.array(z.string().min(1).max(32)).min(1).max(4).optional(),
  meeting: z.boolean(),
  style: z.object({
    display: z.enum(['source', 'target', 'both']),
    align: z.enum(['left', 'center', 'right']),
    font: z.string().min(1).max(128),
    weight: z.number().min(100).max(900),
    lineHeight: z.number().min(1).max(2.5),
    sourceSize: z.number().min(10).max(64),
    targetSize: z.number().min(10).max(96),
    sourceColor: color, targetColor: color, background: color,
    opacity: z.number().min(0).max(100),
    duration: z.number().min(0).max(300),
    maxLines: z.number().int().min(1).max(6).default(2),
    placement: z.enum(['top', 'bottom']).default('bottom'),
    backdrop: z.enum(['pill', 'transparent', 'bar', 'chroma']).default('bar'),
    delay: z.number().min(0).max(5000),
  }),
})

export type ObsOptions = z.infer<typeof obsOptions>
export type ConfigureObs = (options: ObsOptions) => Promise<{ workspace: string; meeting: string }>

export type ObsStyle = ObsOptions['style']
export const obsDefaults: ObsStyle = obsOptions.shape.style.parse({
  display: 'both', align: 'center', font: 'Microsoft YaHei', weight: 500, lineHeight: 1.4,
  sourceSize: 20, targetSize: 24, sourceColor: '#FFFFFF', targetColor: '#87D5FF',
  background: '#0D0E10', opacity: 80, duration: 5, delay: 0,
})

// The transparent browser source and the desktop preview use the same typography and line boxes.
export function obsLayout(s: ObsStyle) {
  const color = s.background + Math.round(s.opacity * 255 / 100).toString(16).padStart(2, '0')
  const edge = s.align === 'center' ? 'center' : s.align === 'left' ? 'flex-start' : 'flex-end'
  const pill = s.backdrop === 'pill'
  return {
    frame: {
      display: 'flex', flexDirection: 'column', overflow: 'hidden',
      justifyContent: s.placement === 'top' ? 'flex-start' : 'flex-end',
      alignItems: pill ? edge : 'stretch', gap: pill ? '.2em' : '0',
      fontFamily: JSON.stringify(s.font) + ', sans-serif', fontWeight: String(s.weight),
      lineHeight: String(s.lineHeight), textAlign: s.align,
      backgroundColor: s.backdrop === 'chroma' ? '#00b140' : 'transparent',
    },
    row: {
      maxWidth: '100%', flexShrink: '0', boxSizing: 'border-box', padding: '.25em .6em',
      overflowWrap: 'anywhere', whiteSpace: 'pre-wrap',
      backgroundColor: pill || s.backdrop === 'bar' ? color : 'transparent',
      borderRadius: pill ? '.55em' : '0',
      textShadow: s.backdrop === 'transparent' ? '0 1px 3px black, 0 0 2px black' : 'none',
    },
    source: { color: s.sourceColor, fontSize: s.sourceSize + 'px', display: s.display === 'target' ? 'none' : 'block' },
    target: { color: s.targetColor, fontSize: s.targetSize + 'px', display: s.display === 'source' ? 'none' : 'block' },
  } as const
}
