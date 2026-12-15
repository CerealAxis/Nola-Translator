import { useEffect, useRef, useState } from 'react'
import { FileText, FileUp, Languages, Square, X } from 'lucide-react'
import { useTextProcessingEnabled } from '../settings/text-processing/text-processing-preview'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { formatBytes } from '../models/ModelCard'
import { useAvailableModels } from '@/available-models'
import { PageHeader } from '@/components/primitives'
import { ChoiceField } from '@/components/primitives/ChoiceField'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { notifyError, notifyWarning } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { useI18n } from '@/i18n'
import { DocumentReader } from './DocumentReader'
import { followGatewayBinding } from '../../../shared/model-policy'
import { getBridge, stores, useStore } from '@/store'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { parseDocument, splitText } from './document-text'
import type { ParsedDocument } from './document-units'
import { pdfText, type PdfSource } from './document-pdf'
import '../video/video.css'
import './document.css'

const textFormats = ['txt', 'md', 'markdown', 'csv', 'tsv', 'html', 'htm', 'xml', 'json', 'yaml', 'yml', 'srt', 'vtt', 'po', 'xlf', 'xliff', 'tex']
const formats = ['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'rtf', ...textFormats]
const sources = ['auto', ...LANGUAGE_CODES]
const extension = (file: File) => file.name.split('.').pop()?.toLowerCase() ?? ''
type Entry = { file: File; range: string; page: number; translations: Record<number, string> }
const initial = { files: [] as Entry[], selected: 0, source: 'auto', target: 'zh', model: '', glossary: true, context: true, original: true, output: 'target' }
let session: typeof initial | undefined

export default function DocumentTranslationPage() {
  const { t } = useI18n()
  const models = useAvailableModels()
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const [state, setState] = useState(() => session ?? { ...initial, target: settings.translation.targetLanguage })
  const { files, selected, source, target, model, output } = state
  const mtBinding = model || followGatewayBinding(settings, 'mt')
  const optimize = useTextProcessingEnabled('document', mtBinding)
  const active = files[selected]
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [loaded, setLoaded] = useState<ParsedDocument & { file: File; pdf?: PdfSource }>()
  const [exporting, setExporting] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const [replace, setReplace] = useState(false)
  useEffect(() => () => request.current?.abort(), [])
  const [removing, setRemoving] = useState<number | null>(null)
  const page = active?.page ?? 0
  const edited = (entry: Entry) => Object.values(entry.translations).some(value => value.trim())
  const file = active?.file
  const preview = loaded?.file === file ? loaded?.chunks ?? [] : []
  const format = file ? extension(file) : ''
  const sheets = ['xlsx', 'ods'].includes(format)
  const pages = ['pdf', 'pptx', 'odp'].includes(format)
  useEffect(() => { session = state }, [state])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoaded(undefined)
    if (file) {
      const content = format === 'pdf' ? pdfText(file, signal, pages => {
        const print = getBridge()?.app.printDocumentText
        if (!print) throw new Error('PDF_PRINT_UNAVAILABLE')
        return print(pages)
      }) : parseDocument(file, format, signal)
      void content.then(result => {
        if (signal.aborted) return
        if (format === 'pdf' && !result.chunks.some(chunk => /\p{L}/u.test(chunk))) {
          notifyWarning(t('documents.noPdfText'), {
            action: { label: t('suite.comicTitle'), onPress: () => { window.location.hash = '/comic-translation' } },
          })
          remove(selected)
          return
        }
        if (!result.chunks.some(chunk => chunk.trim())) {
          notifyWarning(t('documents.noText'))
          remove(selected)
          return
        }
        setLoaded({ file, ...result })
      }).catch(cause => {
        if (signal.aborted) return
        const compound = cause instanceof Error && cause.message === 'OFFICE_COMPOUND_FILE'
        notifyWarning(compound ? t('documents.officeProtected', { format: format.toUpperCase() }) : t('documents.read'))
        remove(selected)
      })
    }
    return () => controller.abort()
  }, [file, format, t])

  function patch(change: Partial<typeof initial>) {
    setState(prev => ({ ...prev, ...change }))
  }
  function update(change: Partial<Entry>) {
    patch({ files: files.map(item => item === active ? { ...item, ...change } : item) })
  }
  async function translate() {
    const api = getBridge()?.app
    if (!mtBinding) return notifyError(t('gateway.modelNoneHint'))
    if (!api?.directModel) return notifyError(t('workbench.runtimeUnavailable'))
    if (request.current) return
    const ranges = active.range.trim().split(/[,，]/).map(value => value.trim().split('-').map(Number))
    if (active.range.trim() && ranges.some(([start, end = start, ...rest]) => rest.length || !Number.isInteger(start) ||
      !Number.isInteger(end) || start < 1 || end < start || end > preview.length)) {
      return notifyError(t('documents.invalidRange'))
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    const { signal } = controller
    const translations = { ...active.translations }
    let id = ''
    signal.addEventListener('abort', () => {
      if (id) void api.cancelLanguageModel?.(id).catch(cause => notifyError(t('workbench.taskFailed'), { cause }))
    }, { once: true })
    try {
      for (const [index, chunk] of preview.entries()) {
        if (!chunk.trim()) continue
        if (active.range.trim() && !ranges.some(([start, end = start]) => index + 1 >= start && index + 1 <= end)) continue
        update({ page: index, translations: { ...translations } })
        const lines: string[] = []
        for (const part of splitText(chunk)) {
          if (!part.trim()) {
            lines.push(part)
            continue
          }
          id = crypto.randomUUID()
          const result = await api.directModel({
            id, kind: 'mt', scenario: 'document', documentContext: state.context, taskMode: 'offline',
            model: mtBinding, source, target, text: part,
            glossary: state.glossary ? undefined : [], skipUnsupportedGlossary: true,
          })
          signal.throwIfAborted()
          if (!result.text.trim()) return notifyError(t('workbench.emptyResult'))
          lines.push(result.text)
        }
        translations[index] = lines.join('')
        update({ page: index, translations: { ...translations } })
      }
    } catch (cause) {
      if (!signal.aborted) notifyError(t('workbench.taskFailed'), { cause })
    } finally {
      request.current = null
      setBusy(false)
    }
  }

  function add(list: FileList) {
    if (request.current) return
    const incoming = Array.from(list).filter(file => file.name.includes('.') && formats.includes(extension(file)))
    if (incoming.length !== list.length) notifyError(t('documents.invalid'))
    if (incoming.length) patch({ files: [...files, ...incoming.map(file => ({ file, range: '', page: 0, translations: {} }))], selected: files.length })
  }
  function remove(index: number) {
    patch({ files: files.filter((_, i) => i !== index), selected: Math.max(0, selected - Number(index < selected || selected === files.length - 1)) })
  }
  async function download() {
    if (!loaded || exporting || loaded.file !== file) return
    setExporting(true)
    try {
      const blob = state.original
        ? await loaded.exportFile(active.translations, output === 'bilingual')
        : new Blob([preview.map((source, index) => {
          const value = active.translations[index] ?? ''
          return output === 'bilingual' ? source + '\n' + value : value
        }).join('\n\n')], { type: 'text/plain;charset=utf-8' })
      const link = document.createElement('a')
      link.download = file.name.replace(/\.[^.]+$/, '') + '.' + target + '.' + (state.original ? format : 'txt')
      link.href = URL.createObjectURL(blob)
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch (cause) {
      notifyError(t(cause instanceof Error && cause.message === 'DOCUMENT_LINE_COUNT' ? 'documents.lineCount' : 'suite.actionFailed'), { cause })
    } finally {
      setExporting(false)
    }
  }
  function toggle(key: 'context' | 'glossary' | 'original') {
    const disabled = key === 'glossary' && !optimize
    return <FieldLabel className="flex items-center justify-between gap-2">
      {t(key === 'original' ? 'documents.original' : `videoTranslation.${key}`)}
      <Switch disabled={disabled} checked={!disabled && state[key]} onCheckedChange={checked => patch({ [key]: checked })}><SwitchThumb /></Switch>
    </FieldLabel>
  }

  return <section className="document-page" data-dragging={dragging} onDragOver={event => {
    if (!busy && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) }
  }} onDragLeave={event => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
  }} onDrop={event => {
    event.preventDefault()
    setDragging(false)
    add(event.dataTransfer.files)
  }}>
    <input ref={input} hidden type="file" multiple accept={formats.map(format => '.' + format).join(',')} onChange={event => {
      if (event.target.files) add(event.target.files)
      event.target.value = ''
    }} />
    <div className="document-stage">
      <PageHeader title={t('documents.title')} actions={file && <>
        {files.length > 1 && <Select disabled={busy || exporting} value={selected} onValueChange={index => {
          if (index !== null) patch({ selected: index })
        }}>
          <SelectTrigger className="max-w-48" aria-label={t('documents.files')}><SelectValue>{file.name}</SelectValue></SelectTrigger>
          <SelectContent><SelectGroup>
            {files.map(({ file }, index) => <SelectItem key={index} value={index}>{file.name}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>}
        {busy ? <Button onClick={() => request.current?.abort()}><Square />{t('common.cancel')}</Button> : <>
          <Button variant="secondary" disabled={exporting} onClick={() => edited(active) ? setRemoving(selected) : remove(selected)}>
            <X />{t('common.cancel')}
          </Button>
          <Button disabled={exporting || !preview.some(chunk => chunk.trim())} onClick={() => edited(active) ? setReplace(true) : void translate()}>
            <Languages />{t('documents.start')}
          </Button>
        </>}
      </>} />
      {!file ? <Card className="document-import">
        <CardContent>
          <div className="video-canvas" data-dragging={dragging} data-loaded="false">
            <svg className="video-art" viewBox="0 0 216 128" aria-hidden="true">
              <g transform="rotate(-10 99 64)" fill="currentColor">
                <rect x="29" y="14" width="146" height="92" rx="13" opacity=".16" />
                <path d="M44 36h110M44 50h110M44 64h80" stroke="currentColor" opacity=".3" strokeWidth="5" strokeLinecap="round" />
              </g>
              <g transform="rotate(6 121 70)">
                <rect x="48" y="22" width="148" height="94" rx="13" fill="var(--surface)" />
                <rect x="49" y="23" width="146" height="92" rx="12" fill="currentColor" />
                <path d="M72 46h48M72 65h99M72 79h99M72 93h66" stroke="var(--surface)" strokeWidth="5" strokeLinecap="round" />
              </g>
            </svg>
            <Button onClick={() => input.current?.click()}><FileUp />{t('documents.import')}</Button>
            <span className="type-body text-muted">{t('documents.drop')}</span>
            <span className="type-muted max-w-xl text-balance text-center" aria-label={t('documents.formats')}>{formats.join(' · ').toUpperCase()}</span>
          </div>
        </CardContent>
      </Card> : <>
        {preview.length ? <DocumentReader key={selected} chunks={preview} pdf={loaded?.pdf} document={loaded} format={format}
          page={page} translations={active.translations} busy={busy} canExport={!exporting && edited(active)} onExport={download}
          exportFormat={state.original ? format.toUpperCase() : 'TXT'}
          onPageChange={page => update({ page })}
          onEdit={(index, value) => update({ translations: { ...active.translations, [index]: value } })} />
          : <Card className="flex-1"><CardContent className="flex items-center justify-center gap-2 text-muted">
            <FileText />{format.toUpperCase()} · {formatBytes(file.size)}
          </CardContent></Card>}
      </>}
    </div>
    {file && <div className="document-settings">
      <Card className="nola-section-card nola-settings-card" inert={busy}>
        <CardContent className="nola-settings-content">
          <FieldGroup className="nola-settings-fields">
            <h4 className="nola-settings-heading">{t('videoTranslation.settings')}</h4>
            <div className="nola-settings-field nola-language-pair-field"><span>{t('shellUi.languageDirection')}</span>
              <LanguageDirectionSelect source={source} target={target} sourceCodes={sources} targetCodes={LANGUAGE_CODES}
                onSourceChange={source => patch({ source })} onTargetChange={target => patch({ target })}
                onSwap={source === 'auto' ? undefined : () => patch({ source: target, target: source })} />
            </div>
            <ChoiceField id="document-model" label={t('videoTranslation.model')} value={model} onChange={model => patch({ model })}
              items={[{ value: '', label: t('session.followDefault') }, ...models.mt.map(item => ({ value: item.binding, label: item.name }))]} />
            <ChoiceField id="document-output" label={t('documents.output')} value={output} onChange={output => patch({ output })}
              items={[{ value: 'target', label: t('videoTranslation.target') }, { value: 'bilingual', label: t('documents.bilingual') }]} />
            {(sheets || pages) && <Field>
              <FieldLabel htmlFor="document-range">{t(sheets ? 'documents.sheets' : 'documents.pages')}</FieldLabel>
              <Input id="document-range" value={active.range} onChange={event => update({ range: event.target.value })} placeholder={t('documents.all')} />
            </Field>}
            <TextProcessingSceneField scene="document" model={mtBinding} disabled={busy} />
            {toggle('glossary')}
            {toggle('context')}
            {toggle('original')}
          </FieldGroup>
        </CardContent>
      </Card>
    </div>}
    <Dialog open={replace} onOpenChange={setReplace}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t('suite.unsaved')}</DialogTitle></DialogHeader>
        <CardContent className="truncate">{file?.name}</CardContent>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setReplace(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={() => { setReplace(false); void translate() }}>{t('suite.discard')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={removing !== null} onOpenChange={open => { if (!open) setRemoving(null) }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t('suite.unsaved')}</DialogTitle></DialogHeader>
        <CardContent className="truncate">{removing !== null && files[removing]?.file.name}</CardContent>
        <DialogFooter>
          <Button variant="secondary" onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={() => {
            if (removing !== null) remove(removing)
            setRemoving(null)
          }}>{t('suite.discard')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
}
