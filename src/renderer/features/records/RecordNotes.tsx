import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import { z } from 'zod'
import type { CaptionSegment, MeetingMeta } from '@/bridge'
import { getBridge } from '@/store'
import { useI18n } from '@/i18n'
import { useAvailableModels } from '@/available-models'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { useIsMobile } from '@/hooks/use-mobile'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { SettingSelect } from '../settings/SettingsControls'
import { formatClock } from './recordLogic'
import './record-notes.css'

const minutesSchema = z.array(z.object({ text: z.string().min(1).max(2000), line: z.number().int().positive() })).min(1)
const links = /\[([^\]\n]+)\]\(#line-([a-z0-9%_.!~*'-]+)-r(\d+)\)/gi
export function RecordNotes({ meta, rows, selection, go, close, initial, onSave }: {
  meta: MeetingMeta; rows: CaptionSegment[]; selection: CaptionSegment[]; go: (id: string) => void
  initial: string; close: (text: string) => void; onSave: (value: string) => Promise<void>
}) {
  const copy = useMeetingCopy()
  const { t } = useI18n()
  const compact = useIsMobile(1025)
  const models = useAvailableModels().llm.filter(item => item.binding.startsWith('resource:'))
  const [binding, setBinding] = useState('')
  const [notes, setNotes] = useState(initial)
  const [draft, setDraft] = useState('')
  const [preview, setPreview] = useState(!!initial)
  const [busy, setBusy] = useState(false)
  const ref = (row: CaptionSegment) => {
    const stamp = meta.untimed ? String(rows.indexOf(row) + 1) : formatClock(row.startedAtMs)
    const key = encodeURIComponent(row.segmentId).replace(/\(/g, '%28').replace(/\)/g, '%29')
    return '[' + stamp + '](#line-' + key + '-r' + row.revision + ')'
  }
  const append = (text: string) => {
    setPreview(false)
    setNotes(current => [current.trimEnd(), text].filter(Boolean).join('\n\n'))
  }
  const targets = selection.length ? selection : rows
  const selectedModel = binding || models[0]?.binding
  async function generate() {
    const api = getBridge()?.meetings.draft
    if (!api || !selectedModel) return notifyError(copy('noModel'))
    const text = JSON.stringify(targets.map((row, index) => ({ line: index + 1, speaker: row.speakerName ?? row.speakerNumber,
      side: row.direction, text: row.sourceText })))
    if (text.length > 16000) return notifyError(copy('draftTooLong'))
    setBusy(true)
    try {
      const raw = await api(selectedModel, text)
      const points = minutesSchema.parse(JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')))
      setDraft(points.map(point => {
        const row = targets[point.line - 1]
        if (!row) throw new Error('INVALID_CITATION')
        return '- ' + point.text + ' ' + ref(row)
      }).join('\n'))
    } catch (cause) { notifyError(t('workbench.taskFailed'), { cause }) }
    finally { setBusy(false) }
  }
  async function save() {
    setBusy(true)
    try {
      await onSave(notes)
      notifySuccess(t('suite.saved'))
      close(notes)
    } catch (cause) { notifyError(copy('reviewError'), { cause }) }
    finally { setBusy(false) }
  }
  const byId = new Map(rows.map(row => [row.segmentId, row]))
  function citation(label: string, key: string, revision: string, index?: number) {
    let id: string
    try { id = decodeURIComponent(key) } catch { return null }
    const row = byId.get(id)
    return <Button key={index} variant="bare" size="sm" disabled={!row || busy} tooltip={row?.sourceText}
      onClick={() => { close(notes); go(id) }}>
      {label} {!row ? copy('missing') : row.revision !== Number(revision) ? copy('changed') : ''}
    </Button>
  }
  const body = <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        {preview ? <div className="nola-record-notes-markdown type-body flex-1 break-words">
          <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, [rehypeSanitize, {
            ...defaultSchema, tagNames: [...defaultSchema.tagNames ?? [], 'u'],
          }]]} components={{ img: () => null, a: ({ children, href }) => {
            const match = href?.match(/^#line-([a-z0-9%_.!~*'-]+)-r(\d+)$/i)
            return match ? citation(String(children), match[1], match[2]) : <span>{children}</span>
          } }}>{notes}</ReactMarkdown>
        </div> : <Textarea aria-label={copy('notes')} value={notes} rows={10} className="flex-1"
          onChange={event => setNotes(event.target.value)} />}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" aria-pressed={preview}
            onClick={() => setPreview(value => !value)}>{copy(preview ? 'edit' : 'preview')}</Button>
          <Button variant="secondary" size="sm" disabled={!selection.length}
            onClick={() => append(selection.map(row => '> ' + row.sourceText + ' ' + ref(row)).join('\n'))}>
            {copy('cite')} · {selection.length}
          </Button>
          {!preview && [...notes.matchAll(links)].map(([, stamp, key, rev], index) => citation(stamp, key, rev, index))}
        </div>
        {models.length > 1 && <Field><FieldLabel htmlFor="minutes-model">{copy('noteModel')}</FieldLabel>
          <SettingSelect id="minutes-model" ariaLabel={copy('noteModel')} value={selectedModel} isDisabled={busy}
            options={models.map(item => ({ value: item.binding, label: item.name }))} onChange={setBinding} /></Field>}
        <Button disabled={busy || !targets.length || !selectedModel} variant="secondary" className="h-auto whitespace-normal"
          onClick={() => void generate()}>{copy('draft')} · {targets.length}</Button>
        {!selectedModel && <span className="type-muted">{copy('noModel')}</span>}
        {draft && <>
          <Field><FieldLabel htmlFor="draft-minutes">{copy('draft')}</FieldLabel>
            <Textarea id="draft-minutes" rows={5} value={draft} onChange={e => setDraft(e.target.value)} /></Field>
          <Button variant="secondary" onClick={() => { append(draft); setDraft('') }}>{copy('append')}</Button>
        </>}
      </div>
      <DialogFooter><Button variant="secondary" disabled={busy} onClick={() => close(notes)}>{t('common.close')}</Button>
        <Button disabled={busy} onClick={() => void save()}>{t('suite.save')}</Button></DialogFooter>
  </>
  if (!compact) return <Card className="w-1/3 min-w-0">
    <CardHeader><CardTitle>{copy('notes')}</CardTitle></CardHeader>
    <CardContent className="flex min-h-0 flex-1 flex-col gap-3">{body}</CardContent>
  </Card>
  return <Dialog open onOpenChange={value => { if (!value && !busy) close(notes) }}>
    <DialogContent className="model-detail-drawer record-notes-drawer">
      <DialogHeader><DialogTitle>{copy('notes')}</DialogTitle></DialogHeader>
      {body}
    </DialogContent>
  </Dialog>
}
