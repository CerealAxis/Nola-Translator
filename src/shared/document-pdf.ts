import { z } from 'zod'

// Explicit CJK fonts keep Chromium from mapping shared glyphs to Kangxi radicals on copy.
export const pdfTextFont = 'Arial, "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'

const length = z.number().positive().max(14400)
export const pdfTextPages = z.array(z.object({
  width: length,
  height: length,
  lines: z.array(z.object({
    text: z.string().max(100000),
    x: z.number().finite(), y: z.number().finite(), angle: z.number().finite(),
    size: length, light: z.boolean(),
  })).max(30000),
})).min(1).max(20)

export type PdfTextPage = z.infer<typeof pdfTextPages>[number]
export type PrintDocumentText = (pages: PdfTextPage[]) => Promise<Uint8Array>
