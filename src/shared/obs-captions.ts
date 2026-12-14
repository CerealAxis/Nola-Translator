import { z } from 'zod'

const color = z.string().regex(/^#[0-9a-f]{6}$/i)
export const obsOptions = z.object({
  workspace: z.boolean(),
  meeting: z.boolean(),
  style: z.object({
    display: z.enum(['source', 'target', 'both']),
    align: z.enum(['left', 'center', 'right']),
    font: z.string().min(1).max(128),
    weight: z.number().min(100).max(900),
    lineHeight: z.number().min(1).max(2.5),
    sourceSize: z.number().min(10).max(64),
    targetSize: z.number().min(10).max(64),
    sourceColor: color, targetColor: color, background: color,
    opacity: z.number().min(0).max(100),
    duration: z.number().min(1).max(15),
    delay: z.number().min(0).max(5000),
  }),
})

export type ObsOptions = z.infer<typeof obsOptions>
export type ConfigureObs = (options: ObsOptions) => Promise<{ workspace: string; meeting: string }>
