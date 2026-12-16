import fontkit, { type Font } from '@pdf-lib/fontkit'
import { PDFDocument, radians, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { pdfTextFont, pdfTextPages, type PdfTextPage } from '../../shared/document-pdf'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
type Line = PdfTextPage['lines'][number]
type Face = { source: Font; embedded: PDFFont }

const fallbackFonts = [
  'Arial', 'Liberation Sans', 'Noto Sans', 'DejaVu Sans',
  'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', 'SimSun',
  'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans CJK KR',
  'Yu Gothic', 'Hiragino Sans', 'Noto Sans CJK JP', 'MS Gothic',
  'Segoe UI', 'Segoe UI Symbol', 'Arial Unicode MS', 'Nirmala UI', 'Tahoma',
]

async function drawFallback(pdf: PDFDocument, page: PDFPage, line: Line, offset: number, text: string) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  ctx.font = '100px ' + pdfTextFont
  const width = Math.max(ctx.measureText(text).width / 100 * line.size, 1)
  const scale = Math.min(4, 8192 / width, 8192 / (line.size * 2))
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(line.size * 2 * scale)
  ctx.scale(scale, scale)
  ctx.font = line.size + 'px ' + pdfTextFont
  ctx.fillStyle = line.light ? 'white' : 'black'
  ctx.fillText(text, 0, line.size * 1.5)
  const image = await pdf.embedPng(canvas.toDataURL())
  const cos = Math.cos(line.angle), sin = Math.sin(line.angle)
  page.drawImage(image, {
    x: line.x + offset * cos - line.size / 2 * sin,
    y: page.getHeight() - line.y - offset * sin - line.size / 2 * cos,
    width, height: line.size * 2, rotate: radians(-line.angle),
  })
  return width
}

export async function printDocumentText(raw: unknown, invoke: Invoke) {
  const pages = pdfTextPages.parse(raw)
  const pdf = await PDFDocument.create()
  const catalog = await invoke('comic:fonts', []) as { family: string }[]
  const names = new Set(catalog.map(font => font.family))
  const candidates = fallbackFonts.filter(name => names.has(name))
  const faces: Face[] = []
  const cache = new Map<string, Face | null>()
  const faceFor = async (text: string) => {
    if (cache.has(text)) return cache.get(text)
    const supported = ({ source }: Face) => Array.from(text).every(char => source.hasGlyphForCodePoint(char.codePointAt(0)!))
    let face = faces.find(supported)
    while (!face && candidates.length) {
      const family = candidates.shift()!
      try {
        const url = await invoke('comic:read-font', [family]) as string
        const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), char => char.charCodeAt(0))
        const parsed = fontkit.create(bytes) as Font & { fonts?: Font[] }
        // TTC/OTC files carry multiple faces. Embed only the chosen face's used glyphs.
        const collection = parsed.fonts
        const source = collection?.find(font => font.familyName === family) ?? collection?.[0] ?? parsed
        pdf.registerFontkit({ create: () => source })
        const embedded = await pdf.embedFont(bytes, { subset: true })
        const loaded = { source, embedded }
        faces.push(loaded)
        if (supported(loaded)) face = loaded
      } catch {
        // Continue to the next installed font if a local font cannot be subset.
      }
    }
    cache.set(text, face ?? null)
    return face
  }
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  for (const { width, height, lines } of pages) {
    const page = pdf.addPage([width, height])
    for (const line of lines) {
      const runs: { face?: Face | null; text: string }[] = []
      for (const { segment } of segmenter.segment(line.text.replace(/[\r\n]/g, ' '))) {
        const face = await faceFor(segment)
        const last = runs.at(-1)
        if (last && last.face === face) last.text += segment
        else runs.push({ face, text: segment })
      }
      let offset = 0
      for (const { face, text } of runs) {
        if (!face) {
          offset += await drawFallback(pdf, page, line, offset, text)
          continue
        }
        const color = line.light ? 1 : 0
        page.drawText(text, {
          font: face.embedded, size: line.size, color: rgb(color, color, color),
          x: line.x + offset * Math.cos(line.angle), y: height - line.y - offset * Math.sin(line.angle),
          rotate: radians(-line.angle),
        })
        offset += face.embedded.widthOfTextAtSize(text, line.size)
      }
    }
  }
  return pdf.save()
}
