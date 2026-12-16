import { useEffect, useRef, useState } from 'react'
import { CircleHelp, FileText, FileUp, Languages, Square, X } from 'lucide-react'
import { useTextProcessingEnabled } from '../settings/text-processing/text-processing-preview'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { formatBytes } from '../models/ModelCard'
import { useAvailableModels } from '@/available-models'
import { PageHeader } from '@/components/primitives'
import { ChoiceField, ChoiceLabel } from '@/components/primitives/ChoiceField'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { notifyError, notifyWarning } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { TooltipHint } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { DocumentReader } from './DocumentReader'
import { followGatewayBinding } from '../../../shared/model-policy'
import { getBridge, stores, useStore } from '@/store'
import { LANGUAGE_CODES, languageName } from '../../../shared/languages'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { editorLabels } from '../../../shared/editor-labels'
import { subtitleFormats } from '../../../shared/video-subtitles'
import { openVideoDraft } from '../video/video-handoff'
import { videoText } from '../video/video-text'
import { documentQueue, patchDocument, publishDocument, restoreSession, updateDocument, useDocumentSession, type DocumentEntry } from './document-session'
import { isSubtitleFile, parseDocument, splitText } from './document-text'
import type { ParsedDocument } from './document-units'
import { pdfText, type PdfSource } from './document-pdf'
import '../video/video.css'
import './document.css'

const textFormats = ['txt', 'md', 'markdown', 'csv', 'tsv', 'html', 'htm', 'xml', 'json', 'yaml', 'yml', ...subtitleFormats, 'po', 'xlf', 'xliff', 'tex']
const formats = ['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'rtf', ...textFormats]
const sources = ['auto', ...LANGUAGE_CODES]
const extension = (file: File) => file.name.split('.').pop()?.toLowerCase() ?? ''
function readDocument(file: File, signal: AbortSignal) {
  const format = extension(file)
  return format === 'pdf' ? pdfText(file, signal, pages => {
    const print = getBridge()?.app.printDocumentText
    if (!print) throw new Error('PDF_PRINT_UNAVAILABLE')
    return print(pages)
  }) : parseDocument(file, format, signal)
}

export default function DocumentTranslationPage() {
  const { t, language } = useI18n()
  const copy = editorLabels(language)
  const models = useAvailableModels()
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const { state, busy, paused, job } = useDocumentSession(settings.translation.targetLanguage)
  const hint = videoText(language)
  const { files, selected, source, target, model, output } = state
  const mtBinding = model || followGatewayBinding(settings, 'mt')
  const optimize = useTextProcessingEnabled('document', mtBinding)
  const active = files[selected]
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [loaded, setLoaded] = useState<ParsedDocument & { file: File; pdf?: PdfSource }>()
  const [exporting, setExporting] = useState(false)
  const [replace, setReplace] = useState(false)
  useEffect(() => { void restoreSession().catch(() => notifyError(t('documents.read'))) }, [t])
  const [removing, setRemoving] = useState<number | null>(null)
  const page = active?.page ?? 0
  const edited = (entry: DocumentEntry) => Object.values(entry.translations).some(value => value.trim())
  const hasDraft = (entry: DocumentEntry) => edited(entry) || Object.values(entry.drafts ?? {}).some(
    draft => Object.values(draft).some(value => value.trim()))
  const file = active?.file
  const translating = !!file && job?.source === source && job.target === target && job.files.includes(file)
  const preview = loaded?.file === file ? loaded?.chunks ?? [] : []
  const format = file ? extension(file) : ''
  const sheets = ['xlsx', 'ods'].includes(format)
  const pages = ['pdf', 'pptx', 'odp'].includes(format)
  const subtitle = isSubtitleFile(format)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoaded(undefined)
    if (file) {
      const content = readDocument(file, signal)
      void content.then(result => {
        if (signal.aborted) return
        if (format === 'pdf' && !result.chunks.some(chunk => /\p{L}/u.test(chunk))) {
          notifyWarning(t('documents.noPdfText'), {
            action: { label: t('suite.comicTitle'), onPress: () => { window.location.hash = '/comic-translation' } },
          })
          if (!hasDraft(active)) remove(selected)
          return
        }
        if (!isSubtitleFile(format) && !result.chunks.some(chunk => chunk.trim())) {
          notifyWarning(t('documents.noText'))
          if (!hasDraft(active)) remove(selected)
          return
        }
        setLoaded({ file, ...result })
      }).catch(cause => {
        if (signal.aborted) return
        const compound = cause instanceof Error && cause.message === 'OFFICE_COMPOUND_FILE'
        notifyWarning(compound ? t('documents.officeProtected', { format: format.toUpperCase() }) : t('documents.read'))
        if (!isSubtitleFile(format) && !hasDraft(active)) remove(selected)
      })
    }
    return () => controller.abort()
  }, [file, format, t])

  const saveError = () => notifyError(t('suite.actionFailed'))
  function patch(change: Partial<typeof state>) {
    patchDocument(change, saveError)
  }
  function update(change: Partial<DocumentEntry>) {
    updateDocument(active.file, change, saveError)
  }

  async function translate(all = false) {
    const api = getBridge()?.app
    if (!mtBinding) return notifyError(t('gateway.modelNoneHint'))
    if (!api?.directModel) return notifyError(t('workbench.runtimeUnavailable'))
    const entries = (all ? files : [active]).filter(item => !isSubtitleFile(extension(item.file)))
    const controller = documentQueue.start(entries.map(item => item.file))
    if (!controller) return
    const { signal } = controller
    let id = ''
    signal.addEventListener('abort', () => {
      if (id) void api.cancelLanguageModel?.(id).catch(cause => notifyError(t('workbench.taskFailed'), { cause }))
    }, { once: true })
    let incomplete = 0
    try {
      for (const item of entries) {
        await documentQueue.ready(signal)
        let parsed: ParsedDocument & { pdf?: PdfSource } | undefined
        try {
          parsed = loaded?.file === item.file ? loaded : await readDocument(item.file, signal)
          if (!parsed.chunks.some(text => text.trim())) throw new Error('DOCUMENT_EMPTY')
          const translations = { ...item.translations }
          publishDocument(item, { complete: false }, saveError)
          const ranges = item.range.trim().split(/[,，]/).map(value => value.trim().split('-').map(Number))
          if (item.range.trim() && ranges.some(([start, end = start, ...rest]) => rest.length || !Number.isInteger(start) ||
            !Number.isInteger(end) || start < 1 || end < start || end > parsed!.chunks.length)) {
            notifyError(t('documents.invalidRange')); incomplete++; continue
          }
          for (const [index, chunk] of parsed.chunks.entries()) {
            if (!chunk.trim() || (all && translations[index]?.trim())) continue
            if (item.range.trim() && !ranges.some(([start, end = start]) => index + 1 >= start && index + 1 <= end)) continue
            publishDocument(item, { page: index, translations: { ...translations } }, saveError)
            const lines: string[] = []
            for (const part of splitText(chunk)) {
              if (!part.trim()) {
                lines.push(part)
                continue
              }
              await documentQueue.ready(signal)
              id = crypto.randomUUID()
              const result = await api.directModel!({
                id, kind: 'mt', scenario: 'document', documentContext: state.context, taskMode: 'offline',
                model: mtBinding, source, target, text: part,
                glossary: state.glossary && optimize ? undefined : [], skipUnsupportedGlossary: true,
              })
              signal.throwIfAborted()
              if (!result.text.trim()) throw new Error('DOCUMENT_EMPTY_RESULT')
              lines.push(result.text)
            }
            translations[index] = lines.join('')
            publishDocument(item, { page: index, translations: { ...translations } }, saveError)
          }
          publishDocument(item, { complete: true }, saveError)
        } catch (cause) {
          if (signal.aborted) break
          incomplete++
          if (!all) notifyError(t('workbench.taskFailed'), { cause })
        } finally {
          if (parsed && parsed !== loaded) void parsed.pdf?.doc.loadingTask.destroy()
        }
      }
      if (all && incomplete && !signal.aborted) notifyWarning(copy.failed)
    } catch (cause) {
      if (!signal.aborted) notifyError(t('workbench.taskFailed'), { cause })
    } finally { documentQueue.finish() }
  }

  function add(list: FileList) {
    if (documentQueue.active || exporting) return
    const incoming = Array.from(list).filter(file => file.name.includes('.') && formats.includes(extension(file)))
    if (incoming.length !== list.length) notifyError(t('documents.invalid'))
    if (incoming.length) patch({ files: [...files, ...incoming.map(file => ({ file, range: '', page: 0, translations: {} }))], selected: files.length })
  }
  function remove(index: number) {
    patch({ files: files.filter((_, i) => i !== index), selected: Math.max(0, selected - Number(index < selected || selected === files.length - 1)) })
  }
  async function download(all = false) {
    if (exporting) return
    setExporting(true)
    try {
      const jobs = all ? files.filter(item => item.complete && edited(item)) : [active]
      const failed: string[] = []
      for (const item of jobs) {
        let parsed: (ParsedDocument & { pdf?: PdfSource }) | undefined
        try {
          parsed = loaded?.file === item.file ? loaded : await readDocument(item.file, new AbortController().signal)
          const blob = state.original
            ? await parsed.exportFile(item.translations, output === 'bilingual')
            : new Blob([parsed.chunks.map((source, index) => {
              const value = item.translations[index] ?? ''
              return output === 'bilingual' ? source + '\n' + value : value
            }).join('\n\n')], { type: 'text/plain;charset=utf-8' })
          const link = document.createElement('a')
          link.download = item.file.name.replace(/\.[^.]+$/, '') + '.' + target + '.' + (state.original ? extension(item.file) : 'txt')
          link.href = URL.createObjectURL(blob)
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 1000)
          const count = parsed.rejectedCount?.()
          if (count) notifyWarning(copy.preserve + ' · ' + count)
        } catch (cause) {
          if (!all) throw cause
          failed.push(item.file.name)
        } finally {
          if (parsed && parsed !== loaded) void parsed.pdf?.doc.loadingTask.destroy()
        }
      }
      if (failed.length) notifyWarning(copy.failed, { description: failed.join('、') })
    } catch (cause) {
      notifyError(t(cause instanceof Error && cause.message === 'DOCUMENT_LINE_COUNT' ? 'documents.lineCount' : 'suite.actionFailed'), { cause })
    } finally { setExporting(false) }
  }
  function toggle(key: 'context' | 'glossary' | 'original') {
    const disabled = key === 'glossary' && !optimize
    const id = `document-${key}`
    const control = <Switch id={id} disabled={disabled} checked={!disabled && state[key]} onCheckedChange={checked => patch({ [key]: checked })}><SwitchThumb /></Switch>
    return <div className="flex items-center justify-between gap-2">
      <ChoiceLabel id={id} label={t(key === 'original' ? 'documents.original' : `videoTranslation.${key}`)}
        hint={disabled ? hint('needsOptimization') : key === 'original' ? undefined : hint(`${key}Hint`)} />
      {disabled ? <TooltipHint content={hint('needsOptimization')}><span tabIndex={0} className="inline-flex">{control}</span></TooltipHint> : control}
    </div>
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
        {files.length > 1 && <Select disabled={exporting} value={selected} onValueChange={index => {
          if (index !== null) patch({ selected: index })
        }}>
          <SelectTrigger className="max-w-48" aria-label={t('documents.files')}><SelectValue>{file.name}</SelectValue></SelectTrigger>
          <SelectContent><SelectGroup>
            {files.map(({ file }, index) => <SelectItem key={index} value={index}>{file.name}{files[index].complete ? ' ✓' : ''}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>}
        {busy ? <>
          <Button variant="secondary" onClick={documentQueue.pause}>{t(paused ? 'workspace.resume' : 'workspace.pause')}</Button>
          <Button onClick={documentQueue.cancel}><Square />{t('common.cancel')}</Button>
        </> : <>
          <Button variant="secondary" disabled={exporting} onClick={() => hasDraft(active) ? setRemoving(selected) : remove(selected)}>
            <X />{t('common.cancel')}
          </Button>
          {subtitle ? <Button disabled={exporting} onClick={() => openVideoDraft(file)}>{copy.review}</Button> :
          <Button disabled={exporting || !preview.some(chunk => chunk.trim())} onClick={() => edited(active) ? setReplace(true) : void translate()}>
            <Languages />{t('documents.start')}
          </Button>}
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
          page={page} translations={active.translations} busy={translating} readOnlyReason={subtitle ? copy.review : undefined}
          canExport={!exporting && edited(active)} onExport={() => void download()}
          exportFormat={state.original ? format.toUpperCase() : 'TXT'}
          onPageChange={page => update({ page })}
          onEdit={(index, value) => update({ translations: { ...active.translations, [index]: value } })} />
          : <Card className="flex-1"><CardContent className="flex items-center justify-center gap-2 text-muted">
            <FileText />{format.toUpperCase()} · {formatBytes(file.size)}
          </CardContent></Card>}
      </>}
    </div>
    {file && <div className="document-settings">
      <Card className="nola-section-card nola-settings-card">
        <CardContent className="nola-settings-content">
          <FieldGroup className="nola-settings-fields">
            <h4 className="nola-settings-heading flex items-center gap-1">{t('videoTranslation.settings')}
              {job && <TooltipHint content={hint('nextJob')}><span tabIndex={0} className="inline-flex items-center gap-1 type-muted">
                {languageName(job.source, language)} → {languageName(job.target, language)} <CircleHelp className="size-4" />
              </span></TooltipHint>}
            </h4>
            {!!loaded?.protectedCount && <span className="type-muted">{copy.preserve} · {loaded.protectedCount}</span>}
            {!busy && files.length === 1 && !subtitle && !active.complete && edited(active) &&
              <Button variant="secondary" disabled={exporting} onClick={() => void translate(true)}>{t('workspace.resume')}</Button>}
            {files.length > 1 && <div className="flex flex-wrap gap-(--label-gap)">
              {!busy && files.some(item => !isSubtitleFile(extension(item.file))) &&
                <Button variant="secondary" disabled={exporting} onClick={() => void translate(true)}>{copy.all}</Button>}
              <Button variant="secondary" disabled={exporting || !files.some(item => item.complete && edited(item))}
                onClick={() => void download(true)}>{copy.export} ({files.filter(item => item.complete && edited(item)).length})</Button>
            </div>}
            <div className="nola-settings-field nola-language-pair-field">
              <ChoiceLabel label={t('shellUi.languageDirection')} hint={hint('fileDirection')} />
              <LanguageDirectionSelect source={source} target={target} sourceCodes={sources} targetCodes={LANGUAGE_CODES}
                onSourceChange={source => patch({ source })} onTargetChange={target => patch({ target })}
                onSwap={source === 'auto' ? undefined : () => patch({ source: target, target: source })} />
            </div>
            <ChoiceField id="document-model" label={t('videoTranslation.model')} hint={t('gateway.mtHint')} value={model} onChange={model => patch({ model })}
              items={[{ value: '', label: t('session.followDefault') }, ...models.mt.map(item => ({ value: item.binding, label: item.name }))]} />
            <ChoiceField id="document-output" label={t('documents.output')} value={output} onChange={output => patch({ output })}
              items={[{ value: 'target', label: t('videoTranslation.target') }, { value: 'bilingual', label: t('documents.bilingual') }]} />
            {(sheets || pages) && <Field>
              <FieldLabel htmlFor="document-range">{t(sheets ? 'documents.sheets' : 'documents.pages')}</FieldLabel>
              <Input id="document-range" value={active.range} onChange={event => update({ range: event.target.value, complete: false })} placeholder={t('documents.all')} />
            </Field>}
            <TextProcessingSceneField scene="document" model={mtBinding} disabled={busy} disabledReason={busy ? hint('wait') : undefined} />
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
