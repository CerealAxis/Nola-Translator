/**
 * Export dialog, opened by the primary action on the record detail page.
 *
 * Every outcome says something — success closes and leaves the path to the engine's
 * save dialog, while a thrown channel reports EXP-009 through the shared Toast style.
 */

import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { TabsRoot, TabsList, TabsTrigger } from '@/components/ui'

import { LoaderCircle } from 'lucide-react'

import { useI18n } from '@/i18n'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { actions, getBridge, stores, useStore } from '@/store'
import { languageName, type ExportFormat, type CaptionSegment } from '@/bridge'
import { projectExport, type RecordExport } from '../../../shared/meeting-record'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { SettingSelect } from '../settings/SettingsPage'
import { Field, FieldLabel } from '@/components/ui/field'
import { Checkbox } from '@/components/ui/checkbox'

/** The only formats offered, in display order. */
const FORMATS: readonly ExportFormat[] = ['txt', 'srt', 'vtt', 'md']

export interface ExportDialogProps {
  meetingId: string | null
  selection?: string[]
  target?: string
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  /** Export finished; the engine returned the path it wrote. */
  onExported?: (format: ExportFormat) => void
}

export function ExportDialog({
  meetingId,
  selection,
  target,
  isOpen,
  onOpenChange,
  onExported,
}: ExportDialogProps): ReactNode {
  const { t, language } = useI18n()
  const copy = useMeetingCopy()
  const [rows, setRows] = useState<CaptionSegment[]>([])
  const meta = useStore(stores.meetings, state => state.detail?.meta.meetingId === meetingId
    ? state.detail.meta : state.meetings.find(item => item.meetingId === meetingId))
  const untimed = meta?.untimed
  const [code, setCode] = useState('')
  const [direction, setDirection] = useState<RecordExport['direction']>()
  const [order, setOrder] = useState<RecordExport['order']>('both')
  const [speakers, setSpeakers] = useState(false)
  const options: RecordExport = { ids: selection?.length ? selection : undefined, language: code || undefined,
    direction, order, speakers, labels: [copy('mine'), copy('other'), t('meeting.speaker'), t('meeting.unknownSpeaker')] }
  const preview = projectExport(rows, options)
  const codes = [...new Set(rows.flatMap(row => row.translations.map(item => item.targetLanguage)))]
  const exporting = useStore(stores.meetings, (state) => state.exporting)

  const [format, setFormat] = useState<ExportFormat>('txt')

  // Opening resets the format and clears the last error, which belonged to another meeting.
  useEffect(() => {
    if (!isOpen || !meetingId) return
    let active = true
    setRows([])
    setFormat('txt')
    setCode(target ?? '')
    setDirection(undefined)
    setOrder('both')
    actions.meetings.clearMeetingsError()
    void getBridge()?.meetings.read(meetingId).then(result => {
      if (!active) return
      const languages = result.flatMap(row => row.translations.map(item => item.targetLanguage))
      const preferred = target || meta?.targetLanguage
      setCode(meta?.sourceKind === 'conversation' && !target ? ''
        : preferred && languages.includes(preferred) ? preferred : languages[0] ?? '')
      setRows(result)
      setSpeakers(result.some(row => !!row.direction || !!row.speakerName))
    }).catch(cause => { if (active) notifyError(t('errors.meetingsLoadFailed'), { cause }) })
    return () => { active = false }
  }, [isOpen, meetingId, target, t, meta?.sourceKind, meta?.targetLanguage])

  const submit = useCallback(() => {
    if (meetingId === null) return
    void actions.meetings
      .exportMeeting(meetingId, format, options)
      .then((path) => {
        // A null path means the user dismissed the save dialog, not a failure: end quietly.
        if (path === null) return
        onExported?.(format)
        onOpenChange(false)
      })
      .catch((cause: unknown) => { notifyError(t('errors.exportFailed'), { cause }) })
  }, [meetingId, format, onExported, onOpenChange, t, options])

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle data-slot="dialog-title">
            {t('records.exportTitle')}
          </DialogTitle>
        </DialogHeader>

        <div className="flex min-h-0 flex-col gap-[var(--space-2)] overflow-y-auto">
          <TabsRoot value={format} onValueChange={value => { if (FORMATS.includes(value as ExportFormat)) setFormat(value as ExportFormat) }}>
            <TabsList className="nola-segmented" aria-label={t('records.export')}>
              {FORMATS.filter(value => !untimed || value === 'md' || value === 'txt').map(value => <TabsTrigger key={value} value={value} disabled={exporting} className="uppercase">{value}</TabsTrigger>)}
            </TabsList>
          </TabsRoot>
          {codes.length > 1 && <Field><FieldLabel htmlFor="export-target">{copy('language')}</FieldLabel>
            <SettingSelect id="export-target" ariaLabel={copy('language')} value={code || 'all'}
              options={[{ value: 'all', label: copy('all') }, ...codes.map(value => ({ value, label: languageName(value, language) || value }))]}
              onChange={value => setCode(value === 'all' ? '' : value)} /></Field>}
          {rows.some(row => row.direction) && <Field><FieldLabel htmlFor="export-direction">{copy('direction')}</FieldLabel>
            <SettingSelect id="export-direction" ariaLabel={copy('direction')} value={direction ?? 'all'}
              options={[{ value: 'all', label: copy('all') }, { value: 'uplink', label: copy('mine') }, { value: 'downlink', label: copy('other') }]}
              onChange={value => setDirection(value === 'uplink' || value === 'downlink' ? value : undefined)} /></Field>}
          <Field><FieldLabel htmlFor="export-order">{copy('order')}</FieldLabel>
          <SettingSelect id="export-order" ariaLabel={copy('order')} value={order}
            options={[{ value: 'both', label: copy('both') }, { value: 'reverse', label: copy('reverse') },
              { value: 'source', label: t('videoTranslation.source') }, { value: 'target', label: t('videoTranslation.target') }]}
            onChange={value => setOrder(value as RecordExport['order'])} /></Field>
          <Field className="flex-row items-center gap-2"><Checkbox id="export-speaker" checked={speakers} onCheckedChange={setSpeakers} />
            <FieldLabel htmlFor="export-speaker">{copy('includeSpeaker')}</FieldLabel></Field>
          <span className="type-muted">{copy('preview')} · {preview.length} {copy('lines')}</span>
          <div className="max-h-40 shrink-0 overflow-y-auto whitespace-pre-wrap break-words rounded-[var(--field-radius)] border p-[var(--space-2)] type-body">
            {preview.map(row => row.sourceText).join('\n\n')}
          </div>
        </div>

        <DialogFooter>
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" disabled={exporting || meetingId === null || !preview.length} onClick={submit}>
            {exporting ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
            {t('records.exportConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

