import { ExportTable, ImportTable, TableVersion } from '../text-processing/TableTransfer'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Braces, Download, FlaskConical, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { dismissNotice, notifyError, notifySuccess } from '@/components/primitives/notify'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ProcessingBackButton, ProcessingIconButton, ProcessingNotFound, ProcessingPageHeading, ProcessingRowLink, ProcessingScopeSelect, scopeLabels, scopeOptions, textProcessingPath, type BreadcrumbEntry } from '../text-processing/ProcessingPage'
import { LANGUAGE_CODES, LANGUAGE_LABELS } from '../../../../shared/languages'
import { glossaryLibrarySchema, glossaryEntrySchema, type GlossaryCommand, type GlossaryContext, type GlossaryDocument, type GlossaryEntry, type GlossaryLibrary, type GlossaryMatch } from '../../../../shared/glossary'
import { exportGlossaryCsv, parseGlossaryCsv, planGlossaryImport, type GlossaryCsvResult } from '../../../../shared/glossary-csv'
import { glossaryDirections, glossaryEntryKey } from '../../../../shared/glossary-match'

// Imported maps can omit individual directions on conflicts. Group for display only.
function glossaryRows(entries: GlossaryEntry[]) {
  const bySource = new Map<string, GlossaryEntry[]>()
  const key = (entry: GlossaryEntry, text: string) => JSON.stringify([entry.enabled, entry.caseSensitive, text])
  for (const entry of entries) {
    if (entry.forms) continue
    const id = key(entry, entry.source)
    const group = bySource.get(id) ?? []
    group.push(entry)
    bySource.set(id, group)
  }
  const rows: GlossaryEntry[][] = []
  for (const entry of entries) {
    if (entry.forms) { rows.push([entry]); continue }
    const group = bySource.get(key(entry, entry.source))
    if (!group) continue
    bySource.delete(key(entry, entry.source))
    const targets = new Map(group.map(item => [item.targetLanguage, item.target]))
    for (const { target } of [...group]) {
      const reverse = bySource.get(key(entry, target))
      if (!reverse?.some(item => item.target === entry.source)) continue
      if (reverse.some(item => targets.has(item.targetLanguage) && targets.get(item.targetLanguage) !== item.target)) continue
      for (const item of reverse) targets.set(item.targetLanguage, item.target)
      group.push(...reverse)
      bySource.delete(key(entry, target))
    }
    rows.push(group)
  }
  return rows
}

function rowForms(group: GlossaryEntry[]) {
  if (group[0].forms) return group[0].forms
  const targets = new Map(group.map(item => [item.targetLanguage, item.target]))
  const forms = Array.from(targets, ([language, text]) => ({ language, text }))
  if (!forms.some(form => form.text === group[0].source)) forms.unshift({ language: '', text: group[0].source })
  return forms
}

export function GlossaryTab({ libraryId }: { libraryId?: string }) {
  const { t, language } = useI18n()
  const api = getBridge()?.glossary
  const [document, setDocument] = useState<GlossaryDocument>()
  const [loadFailed, setLoadFailed] = useState(false)
  const loadNotice = useRef<string | null>(null)
  const reportedLoadFailure = useRef<string | null>(null)
  const [busy, setBusy] = useState(false)
  const queue = useRef(Promise.resolve())
  const latest = useRef<GlossaryDocument | undefined>(undefined)
  const [changes, setChanges] = useState<Array<{ id: string; patch: Partial<Pick<GlossaryEntry, 'enabled' | 'caseSensitive'>> }>>([])
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [libraryDraft, setLibraryDraft] = useState<Omit<GlossaryLibrary, 'entries'> & { entries?: GlossaryEntry[] }>()
  const [concept, setConcept] = useState<GlossaryEntry>()
  const [directions, setDirections] = useState<GlossaryEntry[]>()
  const [formRevision, setFormRevision] = useState(0)
  const [deleting, setDeleting] = useState<{ name: string; command: GlossaryCommand }>()
  const [csv, setCsv] = useState<GlossaryCsvResult>()
  const [csvPolicy, setCsvPolicy] = useState<'skip' | 'replace'>('skip')
  const [testing, setTesting] = useState(false)
  const [testText, setTestText] = useState('')
  const [testLanguage, setTestLanguage] = useState('zh')
  const [testScenario, setTestScenario] = useState<GlossaryContext['scenario']>('tool')
  const [testProjectId, setTestProjectId] = useState('')
  const [testProjects, setTestProjects] = useState<Array<{ id: string; name: string }>>([])
  const [testResult, setTestResult] = useState<GlossaryMatch>()
  const library = document?.libraries.find(item => item.id === libraryId)
  const csvPlan = useMemo(() => csv && library ? planGlossaryImport(library.entries, csv.entries, csvPolicy) : undefined, [csv, library, csvPolicy])
  const csvExisting = useMemo(() => new Map(csv && library ? library.entries.flatMap(entry => glossaryDirections(entry)).map(entry => [glossaryEntryKey(entry), entry]) : []), [csv, library])
  const scopedTargets = library?.scope.mode === 'selected' ? library.scope.targets.filter(target => target.kind === testScenario && 'ids' in target) : []
  const restrictedProjects = scopedTargets.length > 0 && scopedTargets.every(target => 'ids' in target && target.ids !== '*')
  const scopedIds = scopedTargets.flatMap(target => 'ids' in target && target.ids !== '*' ? target.ids : [])
  const projectOptions = testProjects.filter(project => !restrictedProjects || scopedIds.includes(project.id))
  const accept = (value: GlossaryDocument) => {
    if (!latest.current || value.revision > latest.current.revision) latest.current = value
    setDocument(previous => !previous || value.revision > previous.revision ? value : previous)
  }
  const clearLoadFailure = () => {
    reportedLoadFailure.current = null
    if (loadNotice.current) dismissNotice(loadNotice.current)
    loadNotice.current = null
  }
  const load = async () => {
    const report = (cause: unknown) => {
      setLoadFailed(true)
      const signature = cause instanceof Error ? cause.message : String(cause)
      if (reportedLoadFailure.current === signature) return
      clearLoadFailure()
      reportedLoadFailure.current = signature
      loadNotice.current = notifyError(t('notice.load'), {
        cause,
        action: {
          label: t('suite.retry'),
          onPress: () => {
            clearLoadFailure()
            void load()
          },
        },
      })
    }
    if (!api) { report(new Error('Glossary bridge unavailable')); return }
    try {
      accept(await api.snapshot())
      setLoadFailed(false)
      clearLoadFailure()
    } catch (error) { report(error) }
  }
  useEffect(() => { void load(); return api?.onChanged(() => { void load() }) }, [api])
  useEffect(() => () => clearLoadFailure(), [])
  useEffect(() => { setQuery(''); setPage(0); setTestResult(undefined); setConcept(undefined); setDirections(undefined) }, [libraryId])
  useEffect(() => {
    const target = library?.scope.mode === 'selected' ? library.scope.targets.find(item => item.kind !== 'website') : undefined
    setTestScenario(target?.kind ?? 'tool'); setTestProjectId(''); setTestResult(undefined)
  }, [libraryId, JSON.stringify(library?.scope)])
  useEffect(() => {
    let live = true
    setTestProjects([]); setTestProjectId('')
    const bridge = getBridge()
    const loadProjects = testScenario === 'game' ? bridge?.gameTranslation?.snapshot().then(value => value.profiles.map(profile => ({ id: profile.id, name: profile.name })))
      : testScenario === 'comic' ? bridge?.comic?.listProjects().then(value => value.map(project => ({ id: project.id, name: project.title })))
        : testScenario === 'screen' ? bridge?.screenTranslation?.snapshot().then(value => (value.presets ?? []).map(preset => ({ id: preset.id, name: preset.name }))) : undefined
    void loadProjects?.then(value => { if (live) setTestProjects(value) }).catch(() => {})
    return () => { live = false }
  }, [testScenario, libraryId])
  const mutate = async (command: GlossaryCommand, expectedRevision?: number) => {
    if (!api || !document) return false
    const toggle = command.action === 'setTermsEnabled' || command.action === 'setTermsCaseSensitive'
    if (!toggle) setBusy(true)
    const run = queue.current.then(async () => {
      try {
        accept(await api.command({ operationId: crypto.randomUUID(), expectedRevision: expectedRevision ?? latest.current?.revision ?? document.revision, command }))
        return true
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        const saved = message.toUpperCase().includes('REALTIMEGLOSSARYSAVEDSYNCFAILED')
        notifyError(t(saved ? 'suite.savedSyncFailed' : message.includes('conflict') ? 'suite.revisionConflict' : 'suite.actionFailed'), { cause: error })
        await load()
        return saved
      } finally { if (!toggle) setBusy(false) }
    })
    queue.current = run.then(() => {})
    return run
  }
  const editRow = async (group: GlossaryEntry[]) => {
    await queue.current
    const current = latest.current
    const ids = new Set(group.map(item => item.id))
    const saved = current?.libraries.find(item => item.id === libraryId)?.entries.filter(item => ids.has(item.id))
    if (!current || !saved || saved.length !== group.length) return
    setFormRevision(current.revision)
    if (saved[0].forms) setConcept(saved[0])
    else setDirections(saved)
  }
  const toggleRow = (group: GlossaryEntry[], patch: { enabled: boolean } | { caseSensitive: boolean }) => {
    if (!library) return
    const change = { id: group[0].id, patch }
    setChanges(current => [...current, change])
    const ids = { libraryId: library.id, entryIds: group.map(item => item.id) }
    void mutate('enabled' in patch ? { ...ids, action: 'setTermsEnabled', enabled: patch.enabled }
      : { ...ids, action: 'setTermsCaseSensitive', caseSensitive: patch.caseSensitive })
      .finally(() => setChanges(current => current.filter(item => item !== change)))
  }
  const rows = useMemo(() => glossaryRows(library?.entries ?? []), [library])
  const entries = useMemo(() => !query ? rows : rows.filter(group => rowForms(group)
    .some(form => form.text.toLocaleLowerCase().includes(query.toLocaleLowerCase()))), [rows, query])
  const shown = entries.slice(page * 50, (page + 1) * 50)
  useEffect(() => { setPage(value => Math.min(value, Math.max(0, Math.ceil(entries.length / 50) - 1))) }, [entries.length])
  const label = (code: string) => code === '*' ? t('suite.allLanguages') : LANGUAGE_LABELS[code]?.[language === 'zh-CN' ? 'zh' : language === 'zh-TW' ? 'zhTW' : language === 'zh-HK' ? 'zhHK' : language] ?? code
  const newLibrary = () => { setFormRevision(document!.revision); setLibraryDraft({ id: crypto.randomUUID(), name: '', version: '1.0.0', description: '', enabled: true, scope: { mode: 'global' } }) }
  const download = (kind: 'csv' | 'json') => {
    if (!library) return
    const url = URL.createObjectURL(new Blob([kind === 'csv' ? exportGlossaryCsv(library.entries) : JSON.stringify({ ...library, version: library.version ?? '1.0.0' }, null, 2)], { type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' }))
    const link = window.document.createElement('a'); link.href = url; link.download = `${library.name}.${kind}`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const base = textProcessingPath + '/glossary'
  const overview = textProcessingPath + '/optimization'
  const breadcrumbs: BreadcrumbEntry[] = [
    { label: t('modelsSettingsUi.textRules'), href: textProcessingPath },
    { label: t('suite.textOptimize'), href: overview },
    { label: t('suite.glossaryTitle'), href: library ? base : undefined },
    ...(library ? [{ label: library.name }] : []),
  ]
  const scopeSelect = (item: GlossaryLibrary) => (
    <ProcessingScopeSelect name={item.name} kind="glossary" scope={item.scope} disabled={busy}
      onChange={scope => {
        const { entries: _, ...metadata } = item
        void mutate({ action: 'saveLibrary', library: { ...metadata, scope } })
      }} />
  )

  function editConcept() {
    setFormRevision(document!.revision)
    setConcept({
      id: crypto.randomUUID(), enabled: true, caseSensitive: false, source: '', target: '', targetLanguage: 'en',
      forms: ['zh', 'en', 'ja'].map(language => ({ language, text: '' })),
    })
  }

  const forms = concept?.forms ?? []
  const filled = forms.map(row => ({ ...row, text: row.text.trim() })).filter(row => row.text)
  const conceptEntry = concept && filled.length ? {
    ...concept, forms: filled, source: filled[0].text, target: filled[1]?.text ?? '',
    targetLanguage: filled[1]?.language ?? filled[0].language,
  } : undefined
  const availableLanguages = LANGUAGE_CODES.filter(code => !forms.some(form => form.language === code))

  if (!document) return (
    <div className="settings-panel">
      <ProcessingPageHeading title={t('suite.glossaryTitle')} breadcrumbs={breadcrumbs} />
      <Card size="sm">
        <CardContent>
          {!loadFailed ? <div className="flex items-center gap-2"><Spinner /><span>{t('common.loading')}</span></div> : null}
        </CardContent>
      </Card>
    </div>
  )
  if (libraryId && !library) return <ProcessingNotFound back={base} />

  return (
    <div className="settings-panel">
      {!library ? (
        <>
          <ProcessingPageHeading
            title={t('suite.glossaryTitle')}
            breadcrumbs={breadcrumbs}
            actions={
              <div className="flex gap-2">
                <ImportTable disabled={busy || !api} onImport={value => {
                  const table = glossaryLibrarySchema.parse(value)
                  table.version ??= '1.0.0'
                  setFormRevision(document.revision)
                  setLibraryDraft({ ...table, id: crypto.randomUUID(), entries: table.entries.map(row => ({ ...row, id: crypto.randomUUID() })) })
                }} />
                <Button size="sm" disabled={busy} onClick={newLibrary}>
                  <Plus data-icon="inline-start" />{t('suite.newLibrary')}
                </Button>
              </div>
            }
          />
          <Card>
            <CardContent>
              {document.libraries.length ? (
                <Table aria-label={t('suite.glossaryTitle')}>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">{t('suite.title')}</TableHead>
                      <TableHead scope="col">{t('suite.tableVersion')}</TableHead>
                      <TableHead scope="col">{t('suite.scope')}</TableHead>
                      <TableHead scope="col" className="processing-fit">{t('suite.textRuleCount')}</TableHead>
                      <TableHead scope="col" className="processing-fit">{t('suite.active')}</TableHead>
                      <TableHead scope="col" className="processing-fit">{t('suite.textActions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {document.libraries.map(item => (
                      <TableRow key={item.id} className="relative">
                        <TableCell className="processing-text-cell">
                          <ProcessingRowLink href={base + '/' + encodeURIComponent(item.id)}>{item.name}</ProcessingRowLink>
                        </TableCell>
                        <TableCell>{item.version ?? '1.0.0'}</TableCell>
                        <TableCell className="processing-text-cell">
                          {scopeSelect(item)}
                        </TableCell>
                        <TableCell>{glossaryRows(item.entries).length}</TableCell>
                        <TableCell>
                          <span className="relative z-10 inline-flex">
                            <Switch checked={item.enabled} disabled={busy} aria-label={t('suite.active') + ' ' + item.name}
                              onCheckedChange={enabled => {
                                const { entries: _, ...metadata } = item
                                void mutate({ action: 'saveLibrary', library: { ...metadata, enabled } })
                              }}><SwitchThumb /></Switch>
                          </span>
                        </TableCell>
                        <TableCell><div className="relative z-10 flex">
                          <ExportTable table={item} />
                          <ProcessingIconButton label={t('suite.edit') + ' ' + item.name} disabled={busy} onClick={() => {
                            const { entries: _, ...metadata } = item
                            setFormRevision(document.revision)
                            setLibraryDraft(metadata)
                          }}><Pencil /></ProcessingIconButton>
                        </div></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle compact>{t('suite.emptyGlossary')}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              )}
            </CardContent>
          </Card>
        </>
      ) : (
        <>
          <ProcessingPageHeading
            title={library.name}
            breadcrumbs={breadcrumbs}
            actions={
              <>
                {scopeSelect(library)}
                <Tooltip>
                  <TooltipTrigger render={
                    <ProcessingIconButton label={t('suite.edit')} disabled={busy} onClick={() => {
                      const { entries: _, ...metadata } = library
                      setFormRevision(document.revision); setLibraryDraft(metadata)
                    }}><Pencil /></ProcessingIconButton>
                  } />
                  <TooltipContent>{t('suite.edit')}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger render={
                    <ProcessingIconButton label={t('suite.delete')} disabled={busy} onClick={() => setDeleting({
                      name: library.name, command: { action: 'deleteLibrary', libraryId: library.id },
                    })}><Trash2 /></ProcessingIconButton>
                  } />
                  <TooltipContent>{t('suite.delete')}</TooltipContent>
                </Tooltip>
              </>
            }
          />
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <ProcessingBackButton back={base} />
              <InputGroup className="w-full max-w-xs">
                <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label={t('suite.search')}
                  placeholder={t('suite.search')}
                  value={query}
                  onChange={event => { setQuery(event.target.value); setPage(0) }}
                />
              </InputGroup>
            </div>
            <div className="text-processing-actions">
              <Tooltip>
                <TooltipTrigger render={
                  <ProcessingIconButton label={t('suite.matchTest')} onClick={() => setTesting(true)}><FlaskConical /></ProcessingIconButton>
                } />
                <TooltipContent>{t('suite.matchTest')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger render={
                  <ProcessingIconButton label={t('suite.exportCsv')} disabled={busy} onClick={() => download('csv')}><Download /></ProcessingIconButton>
                } />
                <TooltipContent>{t('suite.exportCsv')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger render={
                  <ProcessingIconButton label={t('suite.exportJson')} disabled={busy} onClick={() => download('json')}><Braces /></ProcessingIconButton>
                } />
                <TooltipContent>{t('suite.exportJson')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger render={
                  <ProcessingIconButton label={t('suite.importCsv')} disabled={busy} onClick={() => {
                    setFormRevision(document.revision); setCsvPolicy('skip'); setCsv({ entries: [], errors: [] })
                  }}><Upload /></ProcessingIconButton>
                } />
                <TooltipContent>{t('suite.importCsv')}</TooltipContent>
              </Tooltip>
              <Button size="sm" disabled={busy} onClick={() => editConcept()}>
                <Plus data-icon="inline-start" />{t('suite.addTerm')}
              </Button>
            </div>
          </div>

          <Card>
            <CardContent className="flex flex-col gap-3">
              {shown.length > 0 ? (
                <Table aria-label={library.name}>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">{t('suite.glossaryTerm')}</TableHead>
                      <TableHead scope="col" className="processing-fit text-center">{t('suite.caseSensitive')}</TableHead>
                      <TableHead scope="col" className="processing-fit">{t('suite.active')}</TableHead>
                      <TableHead scope="col" className="processing-fit text-right">{t('suite.textActions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map(group => {
                      const entry = changes.reduce((row, change) => change.id === row.id ? { ...row, ...change.patch } : row, group[0])
                      return (
                        <TableRow key={entry.id}>
                          <TableCell className="w-full max-w-0">
                            <div className="flex items-center gap-5 overflow-x-auto whitespace-nowrap">
                              {rowForms(group).map(form => <div key={form.language} className="flex shrink-0 items-baseline gap-2">
                                <span className="type-muted text-muted">{form.language ? label(form.language) : t('suite.source')}</span>
                                <span>{form.text || t('suite.keep')}</span>
                              </div>)}
                            </div>
                          </TableCell>
                          <TableCell className="processing-fit">
                            <div className="flex justify-center">
                              <Checkbox
                                aria-label={`${t('suite.caseSensitive')} ${entry.source}`}
                                checked={entry.caseSensitive}
                                disabled={busy}
                                onCheckedChange={checked => toggleRow(group, { caseSensitive: Boolean(checked) })}
                              />
                            </div>
                          </TableCell>
                          <TableCell>
                            <Switch checked={entry.enabled} disabled={busy} aria-label={t('suite.active') + ' ' + entry.source}
                              onCheckedChange={enabled => toggleRow(group, { enabled })}>
                              <SwitchThumb />
                            </Switch>
                          </TableCell>
                          <TableCell>
                            <div className="text-processing-actions">
                              <ProcessingIconButton label={t('suite.edit')} disabled={busy} onClick={() => void editRow(group)}><Pencil /></ProcessingIconButton>
                              <Tooltip>
                                <TooltipTrigger render={
                                  <ProcessingIconButton label={t('suite.delete') + ' ' + entry.source} disabled={busy} onClick={() => setDeleting({
                                    name: entry.source, command: { action: 'deleteTerms', libraryId: library.id, entryIds: group.map(item => item.id) },
                                  })}><Trash2 /></ProcessingIconButton>
                                } />
                                <TooltipContent>{t('suite.delete')}</TooltipContent>
                              </Tooltip>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle compact>{t('suite.noMatches')}</EmptyTitle>
                  </EmptyHeader>
                  {query && (
                    <Button size="sm" variant="secondary" onClick={() => setQuery('')}>{t('suite.textClearSearch')}</Button>
                  )}
                </Empty>
              )}
              {entries.length > 50 && (
                <div className="flex items-center justify-end gap-2">
                  <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(value => value - 1)}>{t('suite.previous')}</Button>
                  <span className="type-muted tabular-nums">{page + 1} / {Math.ceil(entries.length / 50)}</span>
                  <Button variant="secondary" size="sm" disabled={(page + 1) * 50 >= entries.length} onClick={() => setPage(value => value + 1)}>{t('suite.next')}</Button>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <Dialog open={!!directions} onOpenChange={open => { if (!open && !busy) setDirections(undefined) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('suite.edit')}</DialogTitle><DialogCloseButton /></DialogHeader>
          {directions && library && <form className="grid gap-4" onSubmit={event => {
            event.preventDefault()
            const replacements = new Map(directions.map(row => [row.id, row]))
            const updated = library.entries.map(row => replacements.get(row.id) ?? row)
            void mutate({ action: 'importTerms', libraryId: library.id, entries: updated, mode: 'replace' }, formRevision)
              .then(ok => { if (ok) setDirections(undefined) })
          }}>
            <div className="grid max-h-[50vh] gap-2 overflow-y-auto">
              {directions.map(row => {
                const update = (patch: Partial<GlossaryEntry>) => setDirections(directions.map(item => item === row ? { ...item, ...patch } : item))
                return <div key={row.id} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                  <Input required maxLength={200} disabled={busy} aria-label={t('suite.source')} value={row.source}
                    onChange={event => update({ source: event.target.value })} />
                  <Input maxLength={200} disabled={busy} aria-label={t('suite.translation')} placeholder={t('suite.keep')}
                    value={row.target} onChange={event => update({ target: event.target.value })} />
                  <Select value={row.targetLanguage} disabled={busy} onValueChange={value => { if (value) update({ targetLanguage: value }) }}>
                    <SelectTrigger aria-label={t('suite.targetLanguage')}><SelectValue>{label(row.targetLanguage)}</SelectValue></SelectTrigger>
                    <SelectContent><SelectGroup>
                      {['*', ...LANGUAGE_CODES].map(code => <SelectItem key={code} value={code}>{label(code)}</SelectItem>)}
                    </SelectGroup></SelectContent>
                  </Select>
                </div>
              })}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setDirections(undefined)}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={busy || directions.some(row => !row.source.trim())}>{t('suite.save')}</Button>
            </div>
          </form>}
        </DialogContent>
      </Dialog>
      <Dialog open={!!concept} onOpenChange={open => { if (!open && !busy) setConcept(undefined) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{library?.entries.some(row => row.id === concept?.id) ? t('suite.edit') : t('suite.addTerm')}</DialogTitle><DialogCloseButton /></DialogHeader>
          {concept && library && <form className="flex min-h-0 flex-col gap-4" onSubmit={event => {
            event.preventDefault()
            if (!conceptEntry || !glossaryEntrySchema.safeParse(conceptEntry).success) return
            void mutate({ action: 'saveTerm', libraryId: library.id, entry: conceptEntry }, formRevision).then(ok => {
              if (ok) setConcept(undefined)
            })
          }}>
            <div className="grid max-h-[50vh] gap-2 overflow-y-auto">
              {forms.map((form, index) => <div key={index} className="grid grid-cols-[2fr_3fr_auto] items-center gap-2">
                <Select value={form.language} disabled={busy} onValueChange={language => {
                  if (language) setConcept({ ...concept, forms: forms.map(row => row === form ? { ...form, language } : row) })
                }}>
                  <SelectTrigger aria-label={t('suite.termLanguage')}><SelectValue>{label(form.language)}</SelectValue></SelectTrigger>
                  <SelectContent><SelectGroup>
                    {[form.language, ...availableLanguages].map(code => <SelectItem key={code} value={code}>{label(code)}</SelectItem>)}
                  </SelectGroup></SelectContent>
                </Select>
                <Input maxLength={200} disabled={busy} aria-label={label(form.language)} value={form.text}
                  onChange={event => setConcept({ ...concept, forms: forms.map(row => row === form ? { ...form, text: event.target.value } : row) })} />
                <ProcessingIconButton label={t('suite.delete') + ' ' + label(form.language)} disabled={busy || forms.length <= 1}
                  onClick={() => setConcept({ ...concept, forms: forms.filter(row => row !== form) })}><X /></ProcessingIconButton>
              </div>)}
            </div>
            <Button type="button" variant="secondary" disabled={busy || !availableLanguages.length}
              onClick={() => setConcept({ ...concept, forms: [...forms, { language: availableLanguages[0], text: '' }] })}>
              <Plus />{t('suite.addLanguage')}
            </Button>
            <FieldLabel className="flex items-center gap-2"><Checkbox checked={concept.caseSensitive}
              onCheckedChange={checked => setConcept({ ...concept, caseSensitive: !!checked })} />{t('suite.caseSensitive')}</FieldLabel>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setConcept(undefined)}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={busy || !glossaryEntrySchema.safeParse(conceptEntry).success}>{t('suite.save')}</Button>
            </div>
          </form>}
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(libraryDraft)} onOpenChange={open => { if (!open && !busy) setLibraryDraft(undefined) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{libraryDraft?.id === library?.id ? t('suite.edit') + ' ' + library?.name : t('suite.newLibrary')}</DialogTitle>
            <DialogCloseButton disabled={busy} />
          </DialogHeader>
          {libraryDraft && (
            <form onSubmit={event => {
              event.preventDefault()
              void mutate(libraryDraft.entries
                ? { action: 'mergeLibrary', library: { ...libraryDraft, entries: libraryDraft.entries } }
                : { action: 'saveLibrary', library: libraryDraft }, formRevision).then(ok => { if (ok) setLibraryDraft(undefined) })
            }}>
              <CardContent className="px-0 pb-4">
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="glossary-name">{t('suite.title')}</FieldLabel>
                    <Input id="glossary-name" required maxLength={100} value={libraryDraft.name} disabled={busy}
                      onChange={event => setLibraryDraft({ ...libraryDraft, name: event.target.value })} />
                  </Field>
                  <TableVersion value={libraryDraft.version} onChange={version => setLibraryDraft({ ...libraryDraft, version })} />
                  <Field>
                    <FieldLabel htmlFor="glossary-description">{t('suite.description')}</FieldLabel>
                    <Textarea id="glossary-description" maxLength={500} value={libraryDraft.description} disabled={busy}
                      onChange={event => setLibraryDraft({ ...libraryDraft, description: event.target.value })} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="glossary-scope">{t('suite.scope')}</FieldLabel>
                    <ProcessingScopeSelect id="glossary-scope" name={libraryDraft.name} kind="glossary" scope={libraryDraft.scope}
                      disabled={busy} onChange={scope => setLibraryDraft({ ...libraryDraft, scope })} />
                  </Field>
                </FieldGroup>
              </CardContent>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setLibraryDraft(undefined)}>{t('common.cancel')}</Button>
                <Button type="submit" disabled={busy || !libraryDraft.name.trim()}>{t('suite.save')}</Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(deleting)} onOpenChange={open => { if (!open && !busy) setDeleting(undefined) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting ? t('suite.deleteConfirm', { name: deleting.name }) : ''}</AlertDialogTitle>
            <AlertDialogDescription>{t('suite.deleteHint')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="danger" disabled={busy} onClick={() => {
              if (!deleting) return
              void mutate(deleting.command).then(ok => {
                if (!ok) return
                setDeleting(undefined)
                if (deleting.command.action === 'deleteLibrary') location.hash = base
              })
            }}>{t('suite.delete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={Boolean(csv)} onOpenChange={open => { if (!open && !busy) setCsv(undefined) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('suite.importCsv')}</DialogTitle>
            <DialogCloseButton disabled={busy} />
          </DialogHeader>
          {csv && (
            <>
              <CardContent className="flex flex-col gap-[var(--field-gap)] px-0 pb-4">
                <Field>
                  <FieldLabel htmlFor="glossary-csv">{t('suite.importCsv')}</FieldLabel>
                  <Input id="glossary-csv" type="file" accept=".csv,text/csv" disabled={busy} onChange={event => {
                    const file = event.target.files?.[0]; if (!file) return
                    setCsv({ entries: [], errors: [] })
                    if (file.size > 40 * 1024 * 1024) { notifyError(t('notice.csvLimit')); return }
                    void file.text().then(text => {
                      try { setCsv(parseGlossaryCsv(text)) }
                      catch { setCsv({ entries: [], errors: [{ line: 0, reason: 'invalidCsv' }] }); notifyError(t('suite.csvInvalid')) }
                    }).catch(error => notifyError(t('notice.load'), { cause: error }))
                  }} />
                </Field>
                <p>{t('suite.terms', { count: csv.entries.length })}</p>
                {!!csvPlan?.conflicts && (
                  <>
                    <p>{t('suite.importConflicts', { count: csvPlan.conflicts })}</p>
                    <Field>
                      <FieldLabel htmlFor="glossary-csv-policy">{t('suite.conflictPolicy')}</FieldLabel>
                      <Select value={csvPolicy} disabled={busy} onValueChange={value => { if (value) setCsvPolicy(value as 'skip' | 'replace') }}>
                        <SelectTrigger id="glossary-csv-policy"><SelectValue>{t(csvPolicy === 'skip' ? 'suite.skipExisting' : 'suite.replaceExisting')}</SelectValue></SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="skip">{t('suite.skipExisting')}</SelectItem>
                            <SelectItem value="replace">{t('suite.replaceExisting')}</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  </>
                )}
                {!!csv.errors.length && <Alert variant="danger"><AlertDescription>{t('suite.csvErrors', { count: csv.errors.length })}</AlertDescription></Alert>}
                {csv.entries.length > 0 && (
                  <Table>
                    <TableHeader><TableRow><TableHead>{t('suite.source')}</TableHead><TableHead>{t('suite.translation')}</TableHead><TableHead>{t('suite.currentTranslation')}</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {csv.entries.slice(0, 5).map(entry => (
                        <TableRow key={entry.id}>
                          <TableCell>{entry.source}</TableCell>
                          <TableCell>{entry.target || t('suite.keep')}</TableCell>
                          <TableCell>{csvExisting.has(glossaryEntryKey(entry)) ? csvExisting.get(glossaryEntryKey(entry))!.target || t('suite.keep') : t('suite.newTerm')}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setCsv(undefined)}>{t('common.cancel')}</Button>
                <Button disabled={busy || !csv.entries.length || !!csv.errors.length || !library} onClick={() => {
                  if (library) void mutate({ action: 'importTerms', libraryId: library.id, entries: csvPlan!.entries, mode: 'replace' }, formRevision).then(ok => {
                    if (ok) { setCsv(undefined); notifySuccess(t('suite.saved')) }
                  })
                }}>{t('suite.importCsv')}</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(testing && library)} onOpenChange={open => { if (!open) setTesting(false) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('suite.matchTest')}</DialogTitle>
            <DialogCloseButton />
          </DialogHeader>
          {library && (
            <>
              <CardContent className="px-0 pb-4">
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="glossary-test-scenario">{t('suite.testScenario')}</FieldLabel>
                    <Select value={testScenario} onValueChange={value => { if (value) { setTestScenario(value as typeof testScenario); setTestResult(undefined) } }}>
                      <SelectTrigger id="glossary-test-scenario"><SelectValue>{t(scopeLabels[testScenario])}</SelectValue></SelectTrigger>
                      <SelectContent><SelectGroup>{scopeOptions.map(scenario => <SelectItem key={scenario} value={scenario}>{t(scopeLabels[scenario])}</SelectItem>)}</SelectGroup></SelectContent>
                    </Select>
                  </Field>
                  {(!!projectOptions.length || restrictedProjects) && (
                    <Field>
                      <FieldLabel htmlFor="glossary-test-project">{t('suite.testProject')}</FieldLabel>
                      <Select value={testProjectId || null} disabled={!projectOptions.length} onValueChange={value => { if (value) { setTestProjectId(value); setTestResult(undefined) } }}>
                        <SelectTrigger id="glossary-test-project"><SelectValue placeholder={t('suite.testProject')}>{projectOptions.find(project => project.id === testProjectId)?.name}</SelectValue></SelectTrigger>
                        <SelectContent><SelectGroup>{projectOptions.map(project => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}</SelectGroup></SelectContent>
                      </Select>
                    </Field>
                  )}
                  <Field>
                    <FieldLabel htmlFor="glossary-test-language">{t('suite.targetLanguage')}</FieldLabel>
                    <Select value={testLanguage} onValueChange={value => { if (value) { setTestLanguage(value); setTestResult(undefined) } }}>
                      <SelectTrigger id="glossary-test-language"><SelectValue>{label(testLanguage)}</SelectValue></SelectTrigger>
                      <SelectContent><SelectGroup>{LANGUAGE_CODES.map(code => <SelectItem key={code} value={code}>{label(code)}</SelectItem>)}</SelectGroup></SelectContent>
                    </Select>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="glossary-test">{t('suite.source')}</FieldLabel>
                    <Textarea id="glossary-test" value={testText} maxLength={64000} onChange={event => { setTestText(event.target.value); setTestResult(undefined) }} />
                  </Field>
                  {testResult && (
                    <Alert>
                      <AlertDescription role="status">
                        {testResult.hits.length ? testResult.hits.map(hit => (
                          <p key={`${hit.entryId}:${hit.start}`}>{hit.actual} → {hit.term.mode === 'keep' ? t('suite.keep') : hit.term.target}</p>
                        )) : t('suite.noMatches')}
                      </AlertDescription>
                    </Alert>
                  )}
                </FieldGroup>
              </CardContent>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setTesting(false)}>{t('common.close')}</Button>
                <Button disabled={!testText.trim() || busy || restrictedProjects && !testProjectId}
                  onClick={() => {
                    if (api) void api.testMatch({
                      text: testText, targetLanguage: testLanguage,
                      context: { scenario: testScenario, ...(testProjectId ? { projectId: testProjectId } : {}) },
                      selection: { mode: 'selected', libraryIds: [library.id] },
                    }).then(setTestResult).catch(error => notifyError(t('suite.actionFailed'), { cause: error }))
                  }}>{t('suite.matchTest')}</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
