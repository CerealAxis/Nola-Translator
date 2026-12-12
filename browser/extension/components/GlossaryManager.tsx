import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Download, Pencil, Plus, Trash2, Upload } from 'lucide-react'
import { Button } from '../../../src/renderer/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../../src/renderer/components/ui/card'
import { Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../src/renderer/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '../../../src/renderer/components/ui/field'
import { Input } from '../../../src/renderer/components/ui/input'
import { Textarea } from '../../../src/renderer/components/ui/textarea'
import { Switch, SwitchThumb } from '../../../src/renderer/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../src/renderer/components/ui/table'
import { Empty, EmptyHeader, EmptyTitle } from '../../../src/renderer/components/ui/empty'
import { Spinner } from '../../../src/renderer/components/ui/spinner'
import { showToast } from '../../../src/renderer/components/ui/toast'
import { glossaryEntrySchema, glossaryLibrarySchema, type GlossaryCommand, type GlossaryDocument, type GlossaryEntry, type GlossaryLibrary, type GlossaryMatch } from '../../../src/shared/glossary'
import { exportGlossaryCsv, parseGlossaryCsv, planGlossaryImport, type GlossaryCsvResult } from '../../../src/shared/glossary-csv'
import { glossaryEntryKey } from '../../../src/shared/glossary-match'
import { browserText } from '../i18n'
import { extensionGlossary } from '../glossary-store'
import { languageOptions } from '../settings-fields'
import type { UiLanguage } from '../../../src/shared/languages'
import { ChoiceField } from './ChoiceField'

export function GlossaryManager({ actionContainer, libraryId, locale, t }: { actionContainer: HTMLElement | null; libraryId?: string; locale: UiLanguage; t: ReturnType<typeof browserText> }) {
  const [document, setDocument] = useState<GlossaryDocument>()
  const [busy, setBusy] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const pending = useRef(false)
  const closeDialog = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [metadata, setMetadata] = useState<Omit<GlossaryLibrary, 'entries'>>()
  const [entry, setEntry] = useState<GlossaryEntry>()
  const [formRevision, setFormRevision] = useState(0)
  const [deleting, setDeleting] = useState<{ name: string; command: GlossaryCommand }>()
  const [csv, setCsv] = useState<GlossaryCsvResult>()
  const [csvPolicy, setCsvPolicy] = useState<'skip' | 'replace'>('skip')
  const [testText, setTestText] = useState('')
  const [testLanguage, setTestLanguage] = useState('zh')
  const [testPageUrl, setTestPageUrl] = useState('')
  const [matches, setMatches] = useState<GlossaryMatch>()
  const accept = (value: GlossaryDocument) => setDocument(previous => !previous || value.revision >= previous.revision ? value : previous)
  const load = async () => { try { accept(await extensionGlossary.snapshot()); setLoadFailed(false) } catch { setLoadFailed(true); showToast({ type: 'error', description: t('toastLoad') }) } }
  useEffect(() => { void load(); return extensionGlossary.onChanged(() => { void load() }) }, [])
  useEffect(() => { setPage(0); setQuery(''); setMatches(undefined) }, [libraryId])
  const library = document?.libraries.find(item => item.id === libraryId)
  const csvPlan = useMemo(() => csv && library ? planGlossaryImport(library.entries, csv.entries, csvPolicy) : undefined, [csv, library, csvPolicy])
  const csvExisting = useMemo(() => new Map(library?.entries.map(entry => [glossaryEntryKey(entry), entry]) ?? []), [library])
  const siteScope = library?.scope.mode === 'selected' ? library.scope.targets.find(target => target.kind === 'website') : undefined
  useEffect(() => { setTestPageUrl(siteScope?.kind === 'website' && siteScope.patterns[0] ? `https://${siteScope.patterns[0].replace(/^\*\./, '').replace(/\/\*$/, '/')}` : '') }, [libraryId, JSON.stringify(siteScope)])
  const mutate = async (command: GlossaryCommand, expectedRevision = document?.revision) => {
    if (expectedRevision === undefined || pending.current) return false
    pending.current = true; setBusy(true)
    try { accept(await extensionGlossary.command({ operationId: crypto.randomUUID(), expectedRevision, command })); return true }
    catch (error) { showToast({ type: 'error', description: t(error instanceof Error && error.message === 'conflict' ? 'suite.revisionConflict' : 'suite.actionFailed') }); return false }
    finally { pending.current = false; setBusy(false) }
  }
  const newLibrary = () => { setFormRevision(document!.revision); setMetadata({ id: crypto.randomUUID(), name: '', description: '', enabled: true, scope: { mode: 'global' } }) }
  const newTerm = (value?: GlossaryEntry) => { setFormRevision(document!.revision); setEntry(value ? { ...value } : { id: crypto.randomUUID(), source: '', target: '', enabled: true, caseSensitive: false, targetLanguage: '*' }) }
  const entries = (library?.entries ?? []).filter(item => `${item.source}\n${item.target}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
  const languages = [{ value: '*', label: t('suite.allLanguages') }, ...languageOptions(locale)]
  const download = (kind: 'csv' | 'json') => {
    if (!library) return
    const url = URL.createObjectURL(new Blob([kind === 'csv' ? exportGlossaryCsv(library.entries) : JSON.stringify(library, null, 2)], { type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' }))
    const anchor = window.document.createElement('a'); anchor.href = url; anchor.download = `${library.name}.${kind}`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function readCsv(file: File) {
    setCsv({ entries: [], errors: [] })
    if (file.size > 40 * 1024 * 1024) {
      showToast({ type: 'error', description: t('toastCsvLimit') })
      return
    }
    let content: string
    try { content = await file.text() }
    catch { showToast({ type: 'error', description: t('toastLoad') }); return }
    try {
      const parsed = parseGlossaryCsv(content)
      setCsv(parsed)
      if (parsed.errors.length) showToast({ type: 'warning', description: t('suite.csvErrors', { count: parsed.errors.length }) })
    } catch {
      setCsv({ entries: [], errors: [{ line: 0, reason: 'invalidCsv' }] })
      showToast({ type: 'error', description: t('suite.csvInvalid') })
    }
  }
  if (!document) return loadFailed ? <div><Button variant="secondary" onClick={() => { setLoadFailed(false); void load() }}>{t('suite.retry')}</Button></div> : <Spinner />
  if (libraryId && !library) return <Empty><EmptyHeader><EmptyTitle>{t('suite.notFound')}</EmptyTitle></EmptyHeader><Button nativeButton={false} variant="secondary" render={<a href="#glossary" />}>{t('suite.back')}</Button></Empty>
  const addLibrary = <Button disabled={busy} onClick={newLibrary}><Plus data-icon="inline-start" />{t('suite.newLibrary')}</Button>
  return <div className="flex min-w-0 flex-col gap-[var(--panel-gap)]">
    {!library ? <>
      <Field className="nola-setting-toggle flex-row items-center justify-between"><FieldLabel htmlFor="extension-glossary-enabled">{t('suite.enabled')}</FieldLabel><Switch id="extension-glossary-enabled" checked={document.enabled} disabled={busy} onCheckedChange={enabled => void mutate({ action: 'setEnabled', enabled })}><SwitchThumb /></Switch></Field>
      {actionContainer ? createPortal(addLibrary, actionContainer) : <div className="flex justify-end">{addLibrary}</div>}
      {!document.libraries.length && <Empty><EmptyHeader><EmptyTitle>{t('suite.emptyGlossary')}</EmptyTitle></EmptyHeader></Empty>}
      {document.libraries.map(item => <Card key={item.id}><CardHeader><CardTitle>{item.name}</CardTitle><div className="flex gap-2"><Switch aria-label={`${t('suite.active')} ${item.name}`} checked={item.enabled} disabled={busy} onCheckedChange={enabled => { const { entries: _, ...value } = item; void mutate({ action: 'saveLibrary', library: { ...value, enabled } }) }}><SwitchThumb /></Switch><Button nativeButton={false} variant="secondary" size="sm" render={<a href={`#glossary/${encodeURIComponent(item.id)}`} />}>{t('suite.edit')}</Button></div></CardHeader><CardContent><p>{t('suite.terms', { count: item.entries.length })}</p>{item.description && <p>{item.description}</p>}</CardContent></Card>)}
    </> : <>
      <div className="flex flex-wrap items-center gap-2"><Button nativeButton={false} variant="secondary" size="sm" render={<a href="#glossary" />}><ArrowLeft data-icon="inline-start" />{t('suite.glossaryTitle')}</Button><h4>{library.name}</h4><Button variant="secondary" size="sm" disabled={busy} onClick={() => { const { entries: _, ...value } = library; setFormRevision(document.revision); setMetadata(value) }}><Pencil data-icon="inline-start" />{t('suite.edit')}</Button><Button variant="danger" size="sm" disabled={busy} onClick={() => setDeleting({ name: library.name, command: { action: 'deleteLibrary', libraryId: library.id } })}><Trash2 data-icon="inline-start" />{t('suite.delete')}</Button></div>
      <Field><FieldLabel htmlFor="extension-glossary-search">{t('suite.search')}</FieldLabel><Input id="extension-glossary-search" value={query} onChange={event => { setQuery(event.target.value); setPage(0) }} /></Field>
      <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => newTerm()}><Plus data-icon="inline-start" />{t('suite.addTerm')}</Button><Button variant="secondary" disabled={busy} onClick={() => download('csv')}><Download data-icon="inline-start" />{t('suite.exportCsv')}</Button><Button variant="secondary" disabled={busy} onClick={() => download('json')}>{t('suite.exportJson')}</Button><Button variant="secondary" disabled={busy} onClick={() => { setFormRevision(document.revision); setCsvPolicy('skip'); setCsv({ entries: [], errors: [] }) }}><Upload data-icon="inline-start" />{t('suite.importCsv')}</Button></div>
      <Table><TableHeader><TableRow><TableHead>{t('suite.source')}</TableHead><TableHead>{t('suite.translation')}</TableHead><TableHead>{t('suite.targetLanguage')}</TableHead><TableHead>{t('suite.active')}</TableHead><TableHead><span className="sr-only">{t('suite.edit')}</span></TableHead></TableRow></TableHeader><TableBody>{entries.slice(page * 50, (page + 1) * 50).map(item => <TableRow key={item.id}><TableCell className="break-all">{item.source}</TableCell><TableCell className="break-all">{item.target || <span className="nola-muted">{t('suite.keep')}</span>}</TableCell><TableCell>{languages.find(option => option.value === item.targetLanguage)?.label}</TableCell><TableCell><Switch checked={item.enabled} disabled={busy} aria-label={`${t('suite.active')} ${item.source}`} onCheckedChange={enabled => void mutate({ action: 'saveTerm', libraryId: library.id, entry: { ...item, enabled } })}><SwitchThumb /></Switch></TableCell><TableCell><div className="flex gap-2"><Button variant="bare" size="icon-sm" disabled={busy} aria-label={`${t('suite.edit')} ${item.source}`} onClick={() => newTerm(item)}><Pencil /></Button><Button variant="bare" size="icon-sm" disabled={busy} aria-label={`${t('suite.delete')} ${item.source}`} onClick={() => setDeleting({ name: item.source, command: { action: 'deleteTerms', libraryId: library.id, entryIds: [item.id] } })}><Trash2 /></Button></div></TableCell></TableRow>)}</TableBody></Table>
      {!entries.length && <p>{t('suite.noMatches')}</p>}{entries.length > 50 && <div className="flex justify-end gap-2"><Button variant="secondary" disabled={!page} onClick={() => setPage(value => value - 1)}>{t('suite.previous')}</Button><span>{page + 1} / {Math.ceil(entries.length / 50)}</span><Button variant="secondary" disabled={(page + 1) * 50 >= entries.length} onClick={() => setPage(value => value + 1)}>{t('suite.next')}</Button></div>}
      <section className="nola-settings-section"><h4>{t('suite.matchTest')}</h4><FieldGroup>{siteScope && <Field><FieldLabel htmlFor="extension-glossary-test-url">{t('suite.testPageUrl')}</FieldLabel><Input id="extension-glossary-test-url" type="url" maxLength={4096} value={testPageUrl} onChange={event => { setTestPageUrl(event.target.value); setMatches(undefined) }} /></Field>}<ChoiceField label={t('suite.targetLanguage')} value={testLanguage} options={languageOptions(locale)} onChange={value => { setTestLanguage(value); setMatches(undefined) }} t={t} /><Field><FieldLabel htmlFor="extension-glossary-test">{t('suite.source')}</FieldLabel><Textarea id="extension-glossary-test" className="nola-prompt-field" rows={3} maxLength={64000} value={testText} onChange={event => { setTestText(event.target.value); setMatches(undefined) }} /></Field><Button variant="secondary" disabled={!testText.trim() || busy || !!siteScope && !testPageUrl.trim()} onClick={() => void extensionGlossary.testMatch({ text: testText, targetLanguage: testLanguage, context: { scenario: 'tool', ...(siteScope ? { pageUrl: testPageUrl } : {}) }, selection: { mode: 'selected', libraryIds: [library.id] } }).then(setMatches).catch(() => showToast({ type: 'error', description: t('suite.actionFailed') }))}>{t('suite.matchTest')}</Button>{matches && <div role="status">{matches.hits.length ? matches.hits.map(hit => <p key={`${hit.entryId}:${hit.start}`}>{hit.actual} → {hit.term.mode === 'keep' ? t('suite.keep') : hit.term.target}</p>) : t('suite.noMatches')}</div>}</FieldGroup></section>
    </>}
    <Dialog open={!!metadata} onOpenChange={open => { if (!open && !busy) setMetadata(undefined) }}><DialogContent initialFocus={closeDialog}><DialogHeader><DialogTitle>{t('suite.glossaryTitle')}</DialogTitle><DialogCloseButton ref={closeDialog} aria-label={t('close')} disabled={busy} /></DialogHeader><CardContent>{metadata && <form className="flex flex-col gap-4" onSubmit={event => { event.preventDefault(); void mutate({ action: 'saveLibrary', library: metadata }, formRevision).then(ok => { if (ok) setMetadata(undefined) }) }}><FieldGroup><Field><FieldLabel htmlFor="extension-library-name">{t('suite.title')}</FieldLabel><Input id="extension-library-name" required maxLength={100} value={metadata.name} disabled={busy} onChange={event => setMetadata({ ...metadata, name: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-library-description">{t('suite.description')}</FieldLabel><Textarea id="extension-library-description" className="nola-list-field" rows={3} maxLength={500} value={metadata.description} disabled={busy} onChange={event => setMetadata({ ...metadata, description: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-library-sites">{t('sites')}</FieldLabel><Textarea id="extension-library-sites" className="nola-list-field" rows={3} value={metadata.scope.mode === 'selected' ? metadata.scope.targets.flatMap(target => target.kind === 'website' ? target.patterns : []).join('\n') : ''} disabled={busy} onChange={event => { const patterns = event.target.value.split('\n'); setMetadata({ ...metadata, scope: event.target.value.trim() ? { mode: 'selected', targets: [{ kind: 'website', patterns }] } : { mode: 'global' } }) }} /></Field></FieldGroup><Button type="submit" disabled={busy || !glossaryLibrarySchema.omit({ entries: true }).safeParse(metadata).success}>{t('suite.save')}</Button></form>}</CardContent></DialogContent></Dialog>
    <Dialog open={!!entry} onOpenChange={open => { if (!open && !busy) setEntry(undefined) }}><DialogContent initialFocus={closeDialog}><DialogHeader><DialogTitle>{t('suite.addTerm')}</DialogTitle><DialogCloseButton ref={closeDialog} aria-label={t('close')} disabled={busy} /></DialogHeader><CardContent>{entry && library && <form className="flex flex-col gap-4" onSubmit={event => { event.preventDefault(); void mutate({ action: 'saveTerm', libraryId: library.id, entry }, formRevision).then(ok => { if (ok) setEntry(undefined) }) }}><FieldGroup><Field><FieldLabel htmlFor="extension-term-source">{t('suite.source')}</FieldLabel><Input id="extension-term-source" maxLength={200} required disabled={busy} value={entry.source} onChange={event => setEntry({ ...entry, source: event.target.value })} /></Field><Field><FieldLabel htmlFor="extension-term-target">{t('suite.translation')}</FieldLabel><Input id="extension-term-target" maxLength={200} disabled={busy} value={entry.target} onChange={event => setEntry({ ...entry, target: event.target.value })} />{!entry.target && <span>{t('suite.keep')}</span>}</Field><ChoiceField label={t('suite.targetLanguage')} value={entry.targetLanguage} options={languages} disabled={busy} onChange={targetLanguage => setEntry({ ...entry, targetLanguage })} t={t} /><Field className="nola-setting-toggle flex-row items-center justify-between"><FieldLabel htmlFor="extension-term-case">{t('suite.caseSensitive')}</FieldLabel><Switch id="extension-term-case" checked={entry.caseSensitive} disabled={busy} onCheckedChange={caseSensitive => setEntry({ ...entry, caseSensitive })}><SwitchThumb /></Switch></Field></FieldGroup><Button type="submit" disabled={busy || !glossaryEntrySchema.safeParse(entry).success}>{t('suite.save')}</Button></form>}</CardContent></DialogContent></Dialog>
    <Dialog open={!!deleting} onOpenChange={open => { if (!open && !busy) setDeleting(undefined) }}><DialogContent initialFocus={closeDialog}><DialogHeader><DialogTitle>{t('suite.deleteConfirm', { name: deleting?.name ?? '' })}</DialogTitle><DialogDescription>{t('suite.deleteHint')}</DialogDescription><DialogCloseButton ref={closeDialog} aria-label={t('close')} disabled={busy} /></DialogHeader><CardContent><Button variant="danger" disabled={busy} onClick={() => { if (deleting) void mutate(deleting.command).then(ok => { if (ok) { setDeleting(undefined); if (deleting.command.action === 'deleteLibrary') location.hash = 'glossary' } }) }}>{t('suite.delete')}</Button></CardContent></DialogContent></Dialog>
    <Dialog open={!!csv} onOpenChange={open => { if (!open && !busy) setCsv(undefined) }}><DialogContent initialFocus={closeDialog}><DialogHeader><DialogTitle>{t('suite.preview')}</DialogTitle><DialogCloseButton ref={closeDialog} aria-label={t('close')} disabled={busy} /></DialogHeader><CardContent className="flex flex-col gap-4"><Field><FieldLabel htmlFor="extension-glossary-csv">{t('suite.importCsv')}</FieldLabel><Input id="extension-glossary-csv" type="file" accept=".csv,text/csv" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) void readCsv(file) }} /></Field>{csv && <><p>{t('suite.terms', { count: csv.entries.length })}</p>{!!csvPlan?.conflicts && <><p>{t('suite.importConflicts', { count: csvPlan.conflicts })}</p><ChoiceField label={t('suite.conflictPolicy')} value={csvPolicy} options={[{value:'skip',label:t('suite.skipExisting')},{value:'replace',label:t('suite.replaceExisting')}]} disabled={busy} onChange={value => setCsvPolicy(value as 'skip' | 'replace')} t={t} /></>}<Table><TableHeader><TableRow><TableHead>{t('suite.source')}</TableHead><TableHead>{t('suite.translation')}</TableHead><TableHead>{t('suite.currentTranslation')}</TableHead></TableRow></TableHeader><TableBody>{csv.entries.slice(0, 5).map(item => <TableRow key={item.id}><TableCell>{item.source}</TableCell><TableCell>{item.target || t('suite.keep')}</TableCell><TableCell>{csvExisting.has(glossaryEntryKey(item)) ? csvExisting.get(glossaryEntryKey(item))!.target || t('suite.keep') : t('suite.newTerm')}</TableCell></TableRow>)}</TableBody></Table><Button disabled={busy || !library || !csv.entries.length || !!csv.errors.length} onClick={() => { if (library) void mutate({ action: 'importTerms', libraryId: library.id, entries: csvPlan!.entries, mode: 'replace' }, formRevision).then(ok => { if (ok) setCsv(undefined) }) }}>{t('suite.importCsv')}</Button></>}</CardContent></DialogContent></Dialog>
  </div>
}
