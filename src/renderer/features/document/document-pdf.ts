import { pdfTextFont, type PdfTextPage, type PrintDocumentText } from '../../../shared/document-pdf'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { ParsedDocument } from './document-units'

type Line = { x: number; y: number; angle: number; size: number; width: number; text: string }
export type PdfSource = { doc: PDFDocumentProxy; sizes: { width: number; height: number }[]; lines: Line[][] }

async function readLines(page: PDFPageProxy) {
  const { Util } = await import('pdfjs-dist')
  const viewport = page.getViewport({ scale: 1 })
  const { items } = await page.getTextContent()
  const lines: Line[] = []
  let newLine = true
  for (const item of items) {
    if (!('str' in item)) continue
    const [a, b, c, d, x, y] = Util.transform(viewport.transform, item.transform)
    const size = Math.hypot(c, d)
    const angle = Math.atan2(b, a)
    const last = lines.at(-1)
    const text = item.str.replace(/[\r\n]+/g, ' ')
    if (size && text.trim()) {
      const gap = last ? x - last.x - last.width : 0
      if (!newLine && last && Math.abs(angle) < 0.001 && Math.abs(last.angle) < 0.001 &&
          Math.abs(last.y - y) < size * 0.2 && gap >= -size * 0.25 && gap < size * 1.4) {
        last.text += (gap > size * 0.12 ? ' ' : '') + text
        last.width = x + item.width - last.x
      } else {
        lines.push({ x, y, angle, size, width: item.width, text })
      }
      newLine = false
    }
    if (item.hasEOL) newLine = true
  }
  return lines
}

const words = new Intl.Segmenter(undefined, { granularity: 'word' })
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function wrapText(ctx: CanvasRenderingContext2D, value: string, width: number, size: number) {
  ctx.font = '100px ' + pdfTextFont
  const fits = (text: string) => ctx.measureText(text).width * size <= width * 100
  if (fits(value)) return [value]
  const rows: string[] = []
  let row = ''
  const append = (part: string) => {
    if (row && !fits(row + part)) {
      rows.push(row.trimEnd())
      row = ''
    }
    row += row ? part : part.trimStart()
  }
  for (const { segment } of words.segment(value)) {
    if (fits(segment)) append(segment)
    else for (const { segment: character } of graphemes.segment(segment)) append(character)
  }
  if (row) rows.push(row)
  return rows
}

// Count only blank space before the next text or painted content.
function availableSpace(ctx: CanvasRenderingContext2D, start: number, end: number, scale: number) {
  const top = Math.ceil(start * scale)
  const height = Math.min(ctx.canvas.height, Math.floor(end * scale)) - top
  if (height <= 0 || top < 0) return 0
  const width = ctx.canvas.width
  const pixels = ctx.getImageData(0, top, width, height).data
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] < 250 || pixels[i + 1] < 250 || pixels[i + 2] < 250) return Math.floor(i / (4 * width)) / scale
  }
  return height / scale
}

// Insert space below a wrapped baseline. Move the following background and text
// together, including table rules and images, without rescaling the page.
function extendPage(canvas: HTMLCanvasElement, gaps: { y: number; extra: number }[], scale: number) {
  if (!gaps.length) return
  const original = document.createElement('canvas')
  original.width = canvas.width
  original.height = canvas.height
  original.getContext('2d')!.drawImage(canvas, 0, 0)
  canvas.height += Math.ceil(gaps.reduce((total, gap) => total + gap.extra, 0) * scale)
  const ctx = canvas.getContext('2d')!
  let start = 0
  let offset = 0
  for (const gap of gaps) {
    const end = Math.min(original.height, Math.max(1, start, Math.round(gap.y * scale)))
    const top = start + Math.round(offset * scale)
    if (end > start) ctx.drawImage(original, 0, start, canvas.width, end - start, 0, top, canvas.width, end - start)
    const from = end + Math.round(offset * scale)
    offset += gap.extra
    ctx.drawImage(original, 0, end - 1, canvas.width, 1, 0, from, canvas.width, end + Math.round(offset * scale) - from)
    start = end
  }
  if (start < original.height) {
    ctx.drawImage(original, 0, start, canvas.width, original.height - start, 0, start + Math.round(offset * scale), canvas.width, original.height - start)
  }
}

export async function paintTranslation(canvas: HTMLCanvasElement, pdf: PdfSource, index: number, translation: string, scale: number, signal?: AbortSignal) {
  const { OPS } = await import('pdfjs-dist')
  const page = await pdf.doc.getPage(index + 1)
  const viewport = page.getViewport({ scale })
  const lines = pdf.lines[index]
  const translated = translation.split(/\r?\n/)
  if (translated.length !== lines.length) throw new Error('DOCUMENT_LINE_COUNT')
  signal?.throwIfAborted()
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  const textOps = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText])
  const task = page.render({ canvas, viewport, operationsFilter: (i, list) => !textOps.has(list.fnArray[i]) })
  const cancel = () => task.cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  try { await task.promise } finally { signal?.removeEventListener('abort', cancel) }
  const ctx = canvas.getContext('2d')!
  const output: PdfTextPage['lines'] = []
  const gaps: { y: number; extra: number }[] = []
  const sorted = lines.map((line, i) => ({ ...line, value: translated[i].trim() || line.text }))
    .sort((a, b) => a.y - b.y || a.x - b.x)
  let offset = 0
  for (let i = 0; i < sorted.length;) {
    const first = sorted[i]
    let extra = 0
    let bottom = first.y
    do {
      const { x, y, angle, size, width, value } = sorted[i++]
      const [r, g, b] = ctx.getImageData(Math.floor(x * scale), Math.floor((y - size / 2) * scale), 1, 1).data
      const light = r * 0.299 + g * 0.587 + b * 0.114 < 128
      const rows = wrapText(ctx, value, Math.max(width, size), size)
      const spacing = size * 1.3
      rows.forEach((text, row) => {
        const distance = row * spacing
        output.push({ text, size, angle, light, x: x - Math.sin(angle) * distance, y: y + offset + Math.cos(angle) * distance })
      })
      extra = Math.max(extra, (rows.length - 1) * spacing * Math.abs(Math.cos(angle)))
      bottom = Math.max(bottom, y + size * 0.2)
    } while (i < sorted.length && sorted[i].y - first.y < first.size * 0.3)
    if (extra > 0) {
      const next = sorted[i]
      const limit = next ? next.y - next.size : pdf.sizes[index].height - first.size * 0.2
      const room = availableSpace(ctx, bottom, Math.min(limit, bottom + extra + first.size), scale)
      extra = Math.max(0, extra - room)
    }
    if (extra > 0) {
      gaps.push({ y: bottom, extra })
      offset += extra
    }
  }
  extendPage(canvas, gaps, scale)
  return { width: pdf.sizes[index].width, height: pdf.sizes[index].height + offset, lines: output }
}

export async function pdfText(file: File, signal: AbortSignal, printText: PrintDocumentText): Promise<ParsedDocument & { pdf: PdfSource }> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const data = await file.arrayBuffer()
  signal.throwIfAborted()
  // The desktop CSP allows PDF.js's JavaScript decoders without enabling WebAssembly.
  const wasmUrl = import.meta.env.DEV
    ? new URL('../wasm/', new URL(workerUrl, document.baseURI)).href
    : new URL('./pdf-decoders/', document.baseURI).href
  const job = pdfjs.getDocument({ data, wasmUrl, useWasm: false })
  signal.addEventListener('abort', () => void job.destroy(), { once: true })
  try {
    const doc = await job.promise
    const pdf: PdfSource = { doc, sizes: [], lines: [] }
    for (let i = 1; i <= doc.numPages; i++) {
      signal.throwIfAborted()
      const page = await doc.getPage(i)
      const { width, height } = page.getViewport({ scale: 1 })
      pdf.sizes.push({ width, height })
      pdf.lines.push(await readLines(page))
      page.cleanup()
    }
    return {
      pdf, chunks: pdf.lines.map(lines => lines.map(line => line.text).join('\n')),
      async exportFile(translations, bilingual) {
        const { PDFDocument } = await import('pdf-lib')
        const output = await PDFDocument.create()
        const original = await PDFDocument.load(await file.arrayBuffer())
        const canvas = document.createElement('canvas')
        const pending: { page: import('pdf-lib').PDFPage; layer: PdfTextPage }[] = []
        async function flush() {
          if (!pending.length) return
          const textPdf = await printText(pending.map(item => item.layer))
          const printed = await PDFDocument.load(textPdf)
          if (printed.getPageCount() !== pending.length) throw new Error('PDF_PAGE_MISMATCH')
          const layers = await output.embedPages(printed.getPages())
          pending.forEach(({ page, layer }, index) => {
            page.drawPage(layers[index], { width: layer.width, height: layer.height })
          })
          pending.length = 0
        }
        for (const [i, { width, height }] of pdf.sizes.entries()) {
          signal.throwIfAborted()
          const text = translations[i]
          if (bilingual || !text?.trim()) {
            const [source] = await output.copyPages(original, [i])
            output.addPage(source)
          }
          if (!text?.trim()) continue
          const scale = Math.min(2, Math.sqrt(8_000_000 / (width * height)), 8192 / Math.max(width, height))
          const layer = await paintTranslation(canvas, pdf, i, text, scale, signal)
          const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PDF_RENDER_FAILED')), 'image/png'))
          const png = await output.embedPng(await image.arrayBuffer())
          const page = output.addPage([width, layer.height])
          page.drawImage(png, { width, height: layer.height })
          pending.push({ page, layer })
          if (pending.length === 20) await flush()
        }
        await flush()
        return new Blob([new Uint8Array(await output.save())], { type: 'application/pdf' })
      },
    }
  } catch (error) {
    if (!signal.aborted) await job.destroy()
    throw error
  }
}
