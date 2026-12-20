import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Download, Pencil, Check } from 'lucide-react'
import { paintTranslation, type PdfSource } from './document-pdf'
import { pdfTextFont, type PdfTextPage } from '../../../shared/document-pdf'
import { ImageGeneration } from '@/components/assistant-ui/native/image-generation'
import { notifyError } from '@/components/primitives/notify'
import { ReaderControls, type ReaderZoom } from '@/components/reading/ReaderControls'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useI18n } from '@/i18n'
import { videoText } from '../video/video-text'
import type { ParsedDocument } from './document-units'
import { previewMarkup, previewPages, type PreviewPage } from './document-preview'

type ReaderProps = {
  document?: ParsedDocument & { file: File }
  format: string
  chunks: string[]
  pdf?: PdfSource
  exportFormat: string
  translations: Record<number, string>
  page: number
  busy: boolean
  hideToolbar?: boolean
  readOnlyReason?: string
  canExport: boolean
  onPageChange: (page: number) => void
  onEdit: (page: number, value: string) => void
  onExport: () => void
}

function PdfPage({ pdf, index, scale, text }: { pdf: PdfSource; index: number; scale: number; text?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [lines, setLines] = useState<Array<PdfTextPage['lines'][number] & { selectionScale?: number }>>([])
  const { t } = useI18n()
  useEffect(() => {
    const node = canvas.current!
    const controller = new AbortController()
    const { signal } = controller
    const { width, height } = pdf.sizes[index]
    const ratio = Math.min(scale * window.devicePixelRatio, Math.sqrt(8_000_000 / (width * height)))
    async function render() {
      if (text) {
        const layer = await paintTranslation(node, pdf, index, text, ratio, signal)
        if (!signal.aborted) setLines(layer.lines)
        return
      }
      const page = await pdf.doc.getPage(index + 1)
      signal.throwIfAborted()
      const viewport = page.getViewport({ scale: ratio })
      node.width = Math.ceil(viewport.width)
      node.height = Math.ceil(viewport.height)
      const task = page.render({ canvas: node, viewport })
      signal.addEventListener('abort', () => task.cancel(), { once: true })
      await task.promise
      if (signal.aborted) return
      const ctx = node.getContext('2d')!
      ctx.font = '100px ' + pdfTextFont
      setLines(pdf.lines[index].map(line => ({
        ...line, light: false, selectionScale: line.width / (ctx.measureText(line.text).width * line.size / 100 || 1),
      })))
    }
    void render().catch(cause => {
      if (!signal.aborted) notifyError(t('documents.read'), { cause })
    })
    return () => controller.abort()
  }, [pdf, index, scale, text, t])
  return <div className="document-pdf-page">
    <canvas className="block w-full" ref={canvas} aria-hidden />
    <div className="document-pdf-lines">
      {lines.map((line, i) => <span key={i} style={{
        fontFamily: pdfTextFont, left: line.x * scale, top: line.y * scale, fontSize: line.size * scale,
        color: !text ? 'transparent' : line.light ? 'white' : 'black',
        transform: 'rotate(' + line.angle + 'rad) translateY(-85%)',
        scale: !text && line.selectionScale ? line.selectionScale + ' 1' : undefined,
      }}>{line.text}</span>)}
    </div>
  </div>
}

function EditablePage({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (node && node.innerText !== value && document.activeElement !== node) node.textContent = value
  }, [value])
  return <div ref={ref} className="document-paper-text type-body" contentEditable="plaintext-only" role="textbox"
    aria-multiline aria-label={label} onInput={event => onChange(event.currentTarget.innerText)} />
}

function FormattedPage({ data, scale, label }: { data: PreviewPage; scale: number; label: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const markup = useMemo(() => previewMarkup(data), [data])
  const [height, setHeight] = useState(data.height)
  useLayoutEffect(() => {
    const node = frame.current
    if (!node || data.fixed) return
    let observer: ResizeObserver | undefined
    const measure = () => {
      observer?.disconnect()
      const body = node.contentDocument?.body
      if (!body) return
      observer = new ResizeObserver(() => {
        setHeight(Math.max(data.height, body.scrollHeight))
      })
      observer.observe(body)
    }
    node.addEventListener('load', measure)
    measure()
    return () => {
      node.removeEventListener('load', measure)
      observer?.disconnect()
    }
  }, [data])
  return <iframe ref={frame} title={label} sandbox="allow-same-origin" srcDoc={markup}
    className="block shrink-0 border-0" style={{ width: data.width, height: data.fixed ? data.height : height, zoom: scale }} />
}

function usePreview(doc: ReaderProps['document'], format: string, translations?: Record<number, string>) {
  const { t } = useI18n()
  const [result, setResult] = useState<{ doc: typeof doc; pages: PreviewPage[]; translations?: Record<number, string> }>()
  useEffect(() => {
    if (!doc || format === 'pdf') {
      setResult(undefined)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    async function render(input: NonNullable<typeof doc>) {
      const file = translations ? await input.exportFile(translations, false) : input.file
      const pages = await previewPages(file, format, signal)
      if (!signal.aborted && pages.length) setResult({ doc: input, pages, translations })
    }
    void render(doc).catch(error => {
      if (!signal.aborted) notifyError(t('documents.read'), { cause: error })
    })
    return () => controller.abort()
  }, [doc, format, translations, t])
  return result && result.doc === doc && result.translations === translations ? result.pages : undefined
}

export function DocumentReader({ document: doc, format, chunks, pdf, exportFormat, translations, page: chunkPage,
  busy, hideToolbar = false, readOnlyReason, canExport, onPageChange: changeChunk, onEdit, onExport }: ReaderProps) {
  const { t, language } = useI18n()
  const hint = videoText(language)
  const locked = readOnlyReason ?? (busy ? hint('wait') : undefined)
  const host = useRef<HTMLDivElement>(null)
  const [view, setView] = useState('dual')
  const [editing, setEditing] = useState(false)
  const [zoom, setZoom] = useState<ReaderZoom>('width')
  const [viewport, setViewport] = useState({ width: 0, height: 0, gap: 0 })
  const [visible, setVisible] = useState(new Set<number>())
  const original = usePreview(doc, format)
  const translatedPages = usePreview(!busy && !editing && Object.keys(translations).length ? doc : undefined, format, translations)
  const [position, setPosition] = useState(0)
  const formatted = !!original && !editing
  const pageCount = formatted ? Math.max(original.length, translatedPages?.length ?? 0) : chunks.length
  const page = Math.min(pageCount - 1, formatted && !busy ? position : chunkPage)
  const onPageChange = formatted ? setPosition : changeChunk
  const dual = view === 'dual'
  const paper = { width: 480, height: 480 * Math.SQRT2 }
  const dimensions = (index: number) => pdf?.sizes[index] ?? (formatted ? original[index] ?? translatedPages?.[index] : undefined) ?? paper
  const size = dimensions(page)
  const column = dual ? (viewport.width - viewport.gap) / 2 : viewport.width
  const scale = typeof zoom === 'number' ? zoom : Math.max(0.01, Math.min(column / size.width,
    zoom === 'page' ? viewport.height / size.height : Infinity))

  useLayoutEffect(() => {
    const node = host.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setViewport({ width, height, gap: parseFloat(getComputedStyle(node).columnGap) })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const node = host.current
    if (!node || (!pdf && !formatted)) return
    const observer = new IntersectionObserver(entries => {
      setVisible(prev => {
        const next = new Set(prev)
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.pageId)
          if (entry.isIntersecting) next.add(index)
          else next.delete(index)
        }
        return next
      })
    }, { root: node, rootMargin: '100% 0px' })
    for (const item of node.children) observer.observe(item)
    return () => observer.disconnect()
  }, [pdf, formatted, pageCount])

  function scrollToPage(index: number) {
    const node = host.current
    const item = node?.children[index]
    if (node && item instanceof HTMLElement) node.scrollTop = item.offsetTop - (node.children[0] as HTMLElement).offsetTop
  }
  function jump(index: number) {
    const next = Math.max(0, Math.min(index, pageCount - 1))
    scrollToPage(next)
    if (!busy) onPageChange(next)
  }
  useLayoutEffect(() => {
    if (viewport.width) scrollToPage(page)
  }, [viewport, zoom, view, busy, formatted, busy ? page : null])

  return <div className="comic-page comic-page--workspace comic-page--reader document-reader">
    <section className="comic-canvas">
      {!hideToolbar && <div className="comic-canvas__toolbar">
        <div className="comic-toolbar-group">
          <ToggleGroup className="comic-layer-toggle" aria-label={t('documents.review')} value={[view]}
            onValueChange={([next]) => { if (next) setView(next) }}>
            <ToggleGroupItem value="source">{t('videoTranslation.source')}</ToggleGroupItem>
            <ToggleGroupItem value="dual">{t('documents.bilingual')}</ToggleGroupItem>
            <ToggleGroupItem value="target">{t('videoTranslation.target')}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <ReaderControls scale={scale} setZoom={setZoom} pageIndex={page} pageCount={pageCount} jump={jump} />
        <div className="comic-toolbar-group comic-toolbar-end">
          <Button size="sm" variant="bare" disabled={!!locked} tooltip={locked} aria-pressed={editing} onClick={() => {
            if (view === 'source') setView('dual')
            setEditing(!editing)
          }}>
            {editing ? <Check /> : <Pencil />}{t(editing ? 'suite.save' : 'suite.edit')}
          </Button>
          <Button size="sm" variant="secondary" disabled={!!locked || !canExport}
            tooltip={locked ?? (!canExport ? Object.values(translations).some(value => value.trim()) ? hint('wait') : hint('noTarget') : undefined)} onClick={onExport}>
            <Download />{t('videoTranslation.export')} {exportFormat}
          </Button>
        </div>
      </div>}
      <div className="comic-canvas__scroll" ref={host} data-reader data-contained-reader tabIndex={0}
        role="region" aria-label={t('documents.review')} onKeyDown={event => {
          if (event.target !== event.currentTarget || busy) return
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            jump(page + (event.key === 'ArrowRight' ? 1 : -1))
          }
        }} onScroll={event => {
          if (busy) return
          const node = event.currentTarget
          const middle = node.scrollTop + node.clientHeight / 2
          const index = Array.from(node.children).findIndex(item => item instanceof HTMLElement && item.offsetTop + item.offsetHeight > middle)
          if (index >= 0 && index !== page) onPageChange(index)
        }}>
        {Array.from({ length: pageCount }, (_, index) => {
          const chunk = chunks[index]
          const { width, height } = dimensions(index)
          const mounted = (visible.has(index) || index === page) && viewport.width > 0
          const target = translatedPages?.[index]
          const ratio = typeof zoom === 'number' ? scale : scale * size.width / width
          const style = { width: width * ratio, minHeight: height * ratio }
          const translated = translations[index] ?? ''
          return <div className="document-spread" key={index} data-page-id={index}>
            {view !== 'target' && <article className="comic-canvas__image" style={style} aria-label={t('documents.sourcePreview')}>
              {formatted ? mounted && original[index] && <FormattedPage data={original[index]} scale={ratio} label={t('documents.sourcePreview')} />
                : pdf ? mounted &&
                <PdfPage pdf={pdf} index={index} scale={ratio} />
                : <div className="document-paper-text type-body" style={{ zoom: ratio }}>{chunk}</div>}
            </article>}
            {view !== 'source' && <article className="comic-canvas__image" style={style} aria-label={t('documents.targetPreview')}>
              {busy && page === index ? <ImageGeneration label={t('documents.translating')} />
                : formatted && translatedPages ? mounted && target && <FormattedPage data={target} scale={ratio * width / target.width} label={t('documents.targetPreview')} />
                : pdf && !editing && translated && translated.split('\n').length === pdf.lines[index].length
                  ? mounted &&
                    <PdfPage pdf={pdf} index={index} scale={ratio} text={translated} />
                : <div className="document-paper-content" style={{ zoom: ratio }}>
                  {editing && !locked ? <EditablePage value={translated} label={t('documents.targetPreview')}
                    onChange={value => onEdit(index, value)} />
                    : <div className="document-paper-text type-body">{translated}</div>}
                </div>}
            </article>}
          </div>
        })}
      </div>
    </section>
  </div>
}
