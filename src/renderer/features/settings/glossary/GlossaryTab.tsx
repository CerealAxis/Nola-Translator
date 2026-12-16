import { ExportTable, ImportTable, TableVersion } from '../text-processing/TableTransfer'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { motion, useMotionValue, useReducedMotion } from 'motion/react'
import { Braces, Download, FlaskConical, GripVertical, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react'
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
import {
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogHeader,
  DialogFooter,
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
import { editorLabels } from '../../../../shared/editor-labels'
import { exportTermsTsv, exportGlossaryCsv, parseGlossaryCsv, planGlossaryImport, type GlossaryCsvResult } from '../../../../shared/glossary-csv'
import { glossaryDirections, glossaryEntryKey, glossaryNames } from '../../../../shared/glossary-match'

type Forms = NonNullable<GlossaryEntry['forms']>
type TermRow = { entries: GlossaryEntry[]; forms: Forms; directional?: boolean }

// Older exports saved only the translation directions that were not already taken.
function glossaryRows(entries: GlossaryEntry[]) {
  const rows: TermRow[] = []
  const sources = new Map<string, GlossaryEntry[]>()
  const languages = new Set<string>()
  const key = (entry: GlossaryEntry, text: string) => JSON.stringify([entry.enabled, entry.caseSensitive, entry.note, text])
  for (const entry of entries) {
    if (entry.forms) {
      for (const form of entry.forms) languages.add(form.language)
      continue
    }
    languages.add(entry.targetLanguage)
    const id = key(entry, (entry.sourceLanguage ?? '') + ':' + entry.source)
    const group = sources.get(id) ?? []
    group.push(entry)
    sources.set(id, group)
  }

  const index = new Map<string, Set<TermRow>>()
  const keys = (entry: GlossaryEntry, forms: Forms) => forms.flatMap(form =>
    glossaryNames(form).map(name => key(entry, form.language + ':' + name)))
  const register = (row: TermRow) => {
    for (const id of keys(row.entries[0], row.forms)) {
      const matches = index.get(id) ?? new Set()
      matches.add(row)
      index.set(id, matches)
    }
  }
  for (const entry of entries) {
    if (entry.forms) {
      const row = { entries: [entry], forms: entry.forms }
      rows.push(row)
      register(row)
    }
  }
  for (const group of sources.values()) {
    const [entry] = group
    const forms: Forms = group.map(item => ({ language: item.targetLanguage, text: item.target }))
    const reverse = group.flatMap(item => sources.get(key(item, ':' + item.target)) ?? [])
      .find(item => item.target === entry.source && !forms.some(form => form.language === item.targetLanguage))
    const missing = [...languages].filter(code => !forms.some(form => form.language === code))
    const sourceLanguage = entry.sourceLanguage ?? reverse?.targetLanguage ?? (languages.size > 2 && missing.length === 1 ? missing[0] : undefined)
    if (sourceLanguage) forms.unshift({ language: sourceLanguage, text: entry.source })
    if (!forms.some(form => form.text === entry.source) || group.some(item => !item.target || item.targetLanguage === '*')) {
      rows.push({ entries: group, directional: true, forms: group.map(item => ({
        language: item.targetLanguage, text: item.source + (item.target ? ' → ' + item.target : ''),
      })) })
      continue
    }
    const ids = keys(entry, forms)
    const candidates = new Map<TermRow, number>()
    for (const id of ids) {
      for (const row of index.get(id) ?? []) candidates.set(row, (candidates.get(row) ?? 0) + 1)
    }
    // Require agreement across languages. A shared callout alone is ambiguous.
    const [best, runnerUp] = [...candidates].sort((a, b) => b[1] - a[1])
    const [match, overlap] = best ?? []
    if (match && overlap !== runnerUp?.[1] && overlap >= 2 && (overlap === ids.length || overlap >= 3 && overlap >= ids.length - 1)) {
      const merged = match.forms.map(form => ({ ...form }))
      for (const form of forms) {
        const existing = merged.find(item => item.language === form.language)
        if (!existing) merged.push(form)
        else if (!glossaryNames(existing).includes(form.text)) existing.aliases = [...(existing.aliases ?? []), form.text]
      }
      match.entries.push(...group)
      match.forms = merged
      register(match)
      continue
    }
    const row = { entries: [...group], forms }
    rows.push(row)
    register(row)
  }
  const order = new Map(entries.map((entry, i) => [entry.id, i]))
  return rows.sort((a, b) => order.get(a.entries[0].id)! - order.get(b.entries[0].id)!)
}

function groupReplacements(entries: GlossaryEntry[], row: TermRow, updated: GlossaryEntry) {
  const ids = new Set(row.entries.map(entry => entry.id))
  const occupied = new Set(entries.filter(entry => !ids.has(entry.id)).flatMap(entry => glossaryDirections(entry).map(glossaryEntryKey)))
  // Keep the group (including alias order) intact without taking over shared callouts.
  const previous = new Set(glossaryDirections({ ...updated, forms: row.forms }).map(glossaryEntryKey))
  const excluded = glossaryDirections(updated).filter(pair => {
    const key = glossaryEntryKey(pair)
    return occupied.has(key) && previous.has(key)
  }).map(({ source, targetLanguage }) => ({ source, targetLanguage }))
  return [{ ...updated, ...(excluded.length ? { excluded } : {}) }]
}

function TermTags({ names, label, disabled, onChange }: {
  names: string[]; label: string; disabled: boolean; onChange: (names: string[]) => void
}) {
  const { t } = useI18n()
  const reducedMotion = useReducedMotion()
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const [drag, setDrag] = useState<{ from: number; to: number; dialog: HTMLElement; width: number; height: number; groupHeight: number }>()
  const pointer = useRef<{ id: number; offsets: DOMRect[]; grip: number; startX: number; startY: number; from: number; dialog: HTMLElement } | null>(null)
  const inputs = useRef<Array<HTMLElement | null>>([])
  const move = (from: number, to: number) => {
    setDrag(undefined)
    if (disabled || from === to || to < 0 || to >= names.length) return
    const ordered = names.slice()
    ordered.splice(to, 0, ...ordered.splice(from, 1))
    onChange(ordered)
    inputs.current[to]?.focus()
  }

  const cancel = () => {
    pointer.current = null
    setDrag(undefined)
  }
  const dragging = !!drag
  useEffect(() => {
    if (!dragging) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
    }
  }, [dragging])

  const start = (event: PointerEvent<HTMLDivElement>, from: number) => {
    if (disabled || names.length < 2 || event.button !== 0 || !event.isPrimary ||
      (event.target as Element).closest('input, button')) return
    const group = event.currentTarget.parentElement!
    const dialog = group.closest<HTMLElement>('[data-slot="dialog-content"]')
    if (!dialog) return
    event.preventDefault()
    group.setPointerCapture(event.pointerId)
    // Use the original slots for hit testing so moving neighbors cannot move the drop target.
    const origin = group.getBoundingClientRect()
    const offsets = Array.from(group.children, child => {
      const box = child.getBoundingClientRect()
      return new DOMRect(box.left - origin.left, box.top - origin.top, box.width, box.height)
    })
    pointer.current = { id: event.pointerId, offsets, grip: event.clientX - origin.left - offsets[from].left, startX: event.clientX, startY: event.clientY, from, dialog }
  }

  const track = (event: PointerEvent<HTMLDivElement>) => {
    const active = pointer.current
    if (!active || event.pointerId !== active.id) return
    const { from, offsets, dialog, grip, startX, startY } = active
    if (!drag && Math.hypot(event.clientX - startX, event.clientY - startY) < 4) return
    const origin = event.currentTarget.getBoundingClientRect()
    const bounds = dialog.getBoundingClientRect()
    const slot = offsets[from]
    const left = event.clientX - origin.left
    const top = event.clientY - origin.top
    x.set(Math.max(0, Math.min(bounds.width - slot.width, event.clientX - bounds.left - grip)))
    y.set(Math.max(0, Math.min(bounds.height - slot.height, event.clientY - bounds.top - slot.height * 0.8)))
    let to = -1
    if (left >= 0 && left <= origin.width && top >= 0 && top <= origin.height) {
      let nearest = Infinity
      offsets.forEach((box, index) => {
        const distance = Math.abs(top - box.top - box.height / 2) * origin.width +
          Math.max(box.left - left, 0, left - box.right)
        if (distance < nearest) { nearest = distance; to = index }
      })
    }
    if (to !== drag?.to) setDrag({ from, to, dialog, width: slot.width, height: slot.height, groupHeight: drag?.groupHeight ?? origin.height })
  }

  const order = names.map((_, i) => i)
  if (drag && drag.to >= 0) order.splice(drag.to, 0, ...order.splice(drag.from, 1))
  return <div className="flex min-w-0 flex-wrap content-start items-center gap-1.5 max-sm:col-span-2 max-sm:row-start-2"
    style={drag && { minHeight: drag.groupHeight, cursor: 'grabbing' }}
    onPointerMove={track} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onPointerUp={event => {
      if (event.pointerId !== pointer.current?.id) return
      if (drag) move(drag.from, drag.to)
      cancel()
    }}>
    {order.map(i => {
      const name = names[i]
      const lifted = drag?.from === i
      return <motion.div key={i} layout={drag && !lifted && !reducedMotion ? 'position' : false}
        transition={{ layout: { duration: 0.16, ease: 'easeOut' } }}
        onPointerDown={event => start(event, i)}
        data-lifted={lifted}
        className="flex max-w-full items-center rounded-md border border-nola-ui-primary/25 bg-nola-ui-card px-1 focus-within:border-nola-ui-primary data-[lifted=true]:border-dashed data-[lifted=true]:border-nola-ui-primary/60 data-[lifted=true]:bg-nola-ui-primary/5 data-[lifted=true]:[&>*]:invisible">
        {names.length > 1 && <GripVertical aria-hidden className="size-3.5 shrink-0 touch-none cursor-grab opacity-60 hover:opacity-100" />}
        <Input ref={node => { inputs.current[i] = node }} className="h-7! w-auto min-w-0 field-sizing-content border-0 bg-transparent px-1 text-ellipsis focus:text-clip dark:bg-transparent"
          placeholder={i ? t('suite.addAlias') : t('suite.glossaryTerm')} title={name}
          maxLength={200} disabled={disabled} autoFocus={i > 0 && !name}
          aria-label={i ? label + ' ' + t('suite.addAlias') + ' ' + i : label} value={name}
          onKeyDown={event => {
            if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
            event.preventDefault()
            move(i, i + (event.key === 'ArrowLeft' ? -1 : 1))
          }}
          onChange={event => onChange(names.with(i, event.target.value))} />
        {names.length > 1 && <ProcessingIconButton size="icon-xs" className="opacity-60 hover:opacity-100"
          label={t('suite.delete') + ' ' + name} disabled={disabled}
          onClick={() => onChange(names.filter((_, j) => j !== i))}><X /></ProcessingIconButton>}
      </motion.div>
    })}
    {drag && createPortal(
      <motion.div aria-hidden style={{ x, y, width: drag.width, height: drag.height }}
        className="pointer-events-none absolute top-0 left-0 z-overlay flex items-center gap-1 rounded-md border border-nola-ui-primary bg-nola-ui-card px-1 shadow-overlay">
        <GripVertical className="size-3.5 shrink-0 text-nola-ui-primary" />
        <span className="truncate">{names[drag.from]}</span>
      </motion.div>, drag.dialog)}
  </div>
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

  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [libraryDraft, setLibraryDraft] = useState<Omit<GlossaryLibrary, 'entries'> & { entries?: GlossaryEntry[] }>()
  const [concept, setConcept] = useState<GlossaryEntry>()
  const [editingRow, setEditingRow] = useState<TermRow>()
  const [directions, setDirections] = useState<GlossaryEntry[]>()
  const [formRevision, setFormRevision] = useState(0)
  const [deleting, setDeleting] = useState<{ name: string; command: GlossaryCommand }>()
  const [tsvPreview, setTsvPreview] = useState(false)
  const copy = editorLabels(language)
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
    setBusy(true)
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
      } finally { setBusy(false) }
    })
    queue.current = run.then(() => {})
    return run
  }
  const editRow = (row: TermRow) => {
    setFormRevision(document!.revision)
    if (row.directional) { setDirections(row.entries); return }
    setEditingRow(row)
    setConcept({ ...row.entries[0], forms: row.forms })
  }
  const rows = useMemo(() => glossaryRows(library?.entries ?? []), [library])
  const columns = useMemo(() => [...new Set(rows.flatMap(row => row.forms.map(form => form.language)))], [rows])
  const entries = useMemo(() => !query ? rows : rows.filter(row =>
    row.entries[0].note?.toLocaleLowerCase().includes(query.toLocaleLowerCase()) || row.forms.some(form => glossaryNames(form).some(name => name.toLocaleLowerCase().includes(query.toLocaleLowerCase())))), [rows, query])
  const shown = entries.slice(page * 50, (page + 1) * 50)
  useEffect(() => { setPage(value => Math.min(value, Math.max(0, Math.ceil(entries.length / 50) - 1))) }, [entries.length])
  const label = (code: string) => code === '*' ? t('suite.allLanguages') : LANGUAGE_LABELS[code]?.[language === 'zh-CN' ? 'zh' : language === 'zh-TW' ? 'zhTW' : language === 'zh-HK' ? 'zhHK' : language] ?? code
  const newLibrary = () => { setFormRevision(document!.revision); setLibraryDraft({ id: crypto.randomUUID(), name: '', version: '1.0.0', description: '', enabled: true, scope: { mode: 'global' } }) }
  const download = (kind: 'csv' | 'json' | 'tsv') => {
    if (!library) return
    const url = URL.createObjectURL(new Blob([kind === 'tsv' ? exportTermsTsv(library.entries).text : kind === 'csv' ? exportGlossaryCsv(library.entries) : JSON.stringify({ ...library, version: library.version ?? '1.0.0' }, null, 2)], { type: kind === 'tsv' ? 'text/tab-separated-values;charset=utf-8' : kind === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' }))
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
    setEditingRow(undefined)
    setFormRevision(document!.revision)
    setConcept({
      id: crypto.randomUUID(), enabled: true, caseSensitive: false, source: '', target: '', targetLanguage: 'en',
      forms: ['zh', 'en', 'ja'].map(language => ({ language, text: '' })),
    })
  }

  const forms = concept?.forms ?? []
  const filled = forms.flatMap(form => {
    const [text, ...aliases] = new Set(glossaryNames(form).map(name => name.trim()).filter(Boolean))
    return text ? [{ language: form.language, text, ...(aliases.length ? { aliases } : {}) }] : []
  })
  const conceptEntry = concept && filled.length ? {
    ...concept, note: concept.note?.trim() || undefined, sourceLanguage: undefined, forms: filled, source: filled[0].text, target: filled[1]?.text ?? '',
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
              <Button variant="bare" size="sm" disabled={busy || !library.entries.length} aria-label={copy.tsv}
                onClick={() => setTsvPreview(true)}>TSV</Button>
              <Tooltip>
                <TooltipTrigger render={
                  <ProcessingIconButton label={t('suite.exportJson')} disabled={busy} onClick={() => download('json')}><Braces /></ProcessingIconButton>
                } />
                <TooltipContent>{t('suite.exportJson')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger render={
                  <ProcessingIconButton label={t('suite.importCsv') + ' / TSV'} disabled={busy} onClick={() => {
                    setFormRevision(document.revision); setCsvPolicy('skip'); setCsv({ entries: [], errors: [] })
                  }}><Upload /></ProcessingIconButton>
                } />
                <TooltipContent>{t('suite.importCsv')} / TSV</TooltipContent>
              </Tooltip>
              <Button size="sm" disabled={busy} onClick={() => editConcept()}>
                <Plus data-icon="inline-start" />{t('suite.addTerm')}
              </Button>
            </div>
          </div>

          <Card>
            <CardContent className="flex flex-col gap-3">
              {shown.length > 0 ? (
                <Table aria-label={library.name} className="table-fixed">
                  <TableHeader>
                    <TableRow>
                      {columns.map(code => <TableHead key={code} scope="col" className="truncate" title={label(code)}>
                        {label(code)}
                      </TableHead>)}
                      <TableHead scope="col">{t('suite.termNote')}</TableHead>
                      <TableHead scope="col" className="w-24 text-center">{t('suite.textActions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map(row => {
                      const group = row.entries
                      const [entry] = group
                      const cells = new Map(row.forms.map(form => [form.language, glossaryNames(form).join('、') || t('suite.keep')]))
                      return (
                        <TableRow key={entry.id}>
                          {columns.map(code => {
                            const names = cells.get(code)
                            return <TableCell key={code} className={entry.enabled ? undefined : 'text-muted line-through'}>
                              <span className="block truncate" title={names}>{names ?? '—'}</span>
                            </TableCell>
                          })}
                          <TableCell><span className="block truncate" title={entry.note}>{entry.note || '—'}</span></TableCell>
                          <TableCell className="processing-fit">
                            <div className="flex justify-center">
                              <ProcessingIconButton label={t('suite.edit') + ' ' + entry.source} disabled={busy}
                                onClick={() => editRow(row)}><Pencil /></ProcessingIconButton>
                              <ProcessingIconButton label={t('suite.delete') + ' ' + entry.source} disabled={busy}
                                onClick={() => setDeleting({
                                  name: entry.source, command: { action: 'deleteTerms', libraryId: library.id, entryIds: group.map(item => item.id) },
                                })}><Trash2 /></ProcessingIconButton>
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
                  <Input className="col-span-full" maxLength={300} disabled={busy} value={row.note ?? ''}
                    aria-label={t('suite.termNote')} placeholder={t('suite.termNoteHint')}
                    onChange={event => update({ note: event.target.value || undefined })} />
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
        <DialogContent className="w-[min(48rem,calc(100vw-var(--space-4)))] overflow-hidden">
          <DialogHeader><DialogTitle>{library?.entries.some(row => row.id === concept?.id) ? t('suite.edit') : t('suite.addTerm')}</DialogTitle><DialogCloseButton /></DialogHeader>
          {concept && library && <form className="flex min-h-0 flex-col gap-4" onSubmit={event => {
            event.preventDefault()
            if (!conceptEntry || !glossaryEntrySchema.safeParse(conceptEntry).success) return
            if (editingRow && JSON.stringify(editingRow.forms) === JSON.stringify(filled)) {
              if (editingRow.entries[0].note === conceptEntry.note) setConcept(undefined)
              else void mutate({ action: 'replaceTerms', libraryId: library.id,
                entryIds: editingRow.entries.map(entry => entry.id),
                entries: editingRow.entries.map(entry => ({ ...entry, note: conceptEntry.note })),
              }, formRevision).then(ok => { if (ok) setConcept(undefined) })
              return
            }
            const command: GlossaryCommand = editingRow && (editingRow.entries.length > 1 || !editingRow.entries[0].forms)
              ? { action: 'replaceTerms', libraryId: library.id, entryIds: editingRow.entries.map(entry => entry.id),
                  entries: groupReplacements(library.entries, editingRow, conceptEntry) }
              : { action: 'saveTerm', libraryId: library.id, entry: conceptEntry }
            void mutate(command, formRevision).then(ok => {
              if (ok) setConcept(undefined)
            })
          }}>
            <p className="type-muted">{t('suite.termOrder')}</p>
            <div className="min-h-0 divide-y divide-nola-ui-border overflow-y-auto border-y border-nola-ui-border">
              {forms.map((form, index) => <div key={index} className="group/language grid grid-cols-[9rem_minmax(0,1fr)_auto] items-start gap-2 py-2 max-sm:grid-cols-[1fr_auto]">
                <Select value={form.language} disabled={busy} onValueChange={language => {
                  if (language) setConcept({ ...concept, forms: forms.map(row => row === form ? { ...form, language } : row) })
                }}>
                  <SelectTrigger size="sm" className="border-transparent bg-transparent font-medium hover:bg-surface-tertiary" aria-label={t('suite.termLanguage')}><SelectValue>{label(form.language)}</SelectValue></SelectTrigger>
                  <SelectContent><SelectGroup>
                    {[form.language, ...availableLanguages].map(code => <SelectItem key={code} value={code}>{label(code)}</SelectItem>)}
                  </SelectGroup></SelectContent>
                </Select>
                <TermTags key={form.language} names={glossaryNames(form)} label={label(form.language)} disabled={busy}
                  onChange={([text, ...aliases]) => setConcept({ ...concept,
                    forms: forms.map(row => row === form ? { ...row, text, aliases } : row) })} />
                <div className="flex">
                  <ProcessingIconButton label={t('suite.addAlias') + ' ' + label(form.language)}
                    disabled={busy || (form.aliases?.length ?? 0) >= 32}
                    onClick={() => setConcept({ ...concept, forms: forms.map(row => row === form
                      ? { ...row, aliases: [...(row.aliases ?? []), ''] } : row) })}><Plus /></ProcessingIconButton>
                  <ProcessingIconButton className="opacity-0 group-hover/language:opacity-100 group-focus-within/language:opacity-100"
                    label={t('suite.delete') + ' ' + label(form.language)} disabled={busy || forms.length <= 1}
                    onClick={() => setConcept({ ...concept, forms: forms.filter(row => row !== form) })}><X /></ProcessingIconButton>
                </div>
              </div>)}
            </div>
            <Field>
              <FieldLabel htmlFor="glossary-note">{t('suite.termNote')}</FieldLabel>
              <Input id="glossary-note" maxLength={300} disabled={busy} value={concept.note ?? ''}
                placeholder={t('suite.termNoteHint')} onChange={event => setConcept({ ...concept, note: event.target.value })} />
            </Field>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button className="mr-auto" type="button" variant="secondary" disabled={busy || !availableLanguages.length}
                onClick={() => setConcept({ ...concept, forms: [...forms, { language: availableLanguages[0], text: '' }] })}>
                <Plus />{t('suite.addLanguage')}
              </Button>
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
                else { setConcept(undefined); setDirections(undefined) }
              })
            }}>{t('suite.delete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={tsvPreview} onOpenChange={setTsvPreview}>
        <DialogContent>
          <DialogHeader><DialogTitle>{copy.tsv}</DialogTitle><DialogCloseButton /></DialogHeader>
          <p>{copy.resetScope}</p>
          <p>{library?.name} · {t('suite.terms', { count: tsvPreview && library ? exportTermsTsv(library.entries).count : 0 })}</p>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setTsvPreview(false)}>{t('common.cancel')}</Button>
            <Button onClick={() => { download('tsv'); setTsvPreview(false) }}>{copy.tsv}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(csv)} onOpenChange={open => { if (!open && !busy) setCsv(undefined) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('suite.importCsv')} / TSV</DialogTitle>
            <DialogCloseButton disabled={busy} />
          </DialogHeader>
          {csv && (
            <>
              <CardContent className="flex flex-col gap-[var(--field-gap)] px-0 pb-4">
                <Field>
                  <FieldLabel htmlFor="glossary-csv">{t('suite.importCsv')} / TSV</FieldLabel>
                  <Input id="glossary-csv" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" disabled={busy} onChange={event => {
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
                          <TableCell>{entry.target || t('suite.keep')}{entry.note && ' · ' + entry.note}</TableCell>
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
                          <p key={`${hit.entryId}:${hit.start}`}>{hit.actual} → {hit.term.mode === 'keep' ? t('suite.keep') : hit.term.target}{hit.term.note && ' · ' + hit.term.note}</p>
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
