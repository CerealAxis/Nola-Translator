import type { ReactNode } from 'react'
import { Check, Languages, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { offlineText } from './offline-text'

export function GameOfflineTable({ total, rowCount, children }: { total: number; rowCount: number; children: ReactNode }) {
  const { language, t } = useI18n()
  const l = offlineText(language)
  return <Table aria-label={l('offline')} aria-rowcount={rowCount + 1} className="table-fixed">
    <TableHeader className="sticky top-0 z-10 bg-card">
      <TableRow>
        <TableHead scope="col"><span className="inline-flex items-center gap-2">
          {t('suite.source')}<Badge className="tabular-nums">{total.toLocaleString(language)}</Badge>
        </span></TableHead>
        <TableHead scope="col">{l('target')}</TableHead>
        <TableHead scope="col" className="w-20 text-center">{t('suite.textActions')}</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>{children}</TableBody>
  </Table>
}

export function GameOfflineRow({ index, rowIndex, source, value, locked, draft, onEdit, onDraft, onSave, onCancel, onTranslate }: {
  index: number
  rowIndex: number
  source: string
  value: string
  locked: boolean
  draft?: string
  onEdit: () => void
  onDraft: (text: string) => void
  onSave: () => void
  onCancel: () => void
  onTranslate: () => void
}) {
  const { language, t } = useI18n()
  const l = offlineText(language)
  const translate = value.trim() ? l('retry') : t('suite.translate')
  const save = t('suite.save')
  const cancel = t('common.cancel')
  return <TableRow data-offline-row="" aria-rowindex={rowIndex}>
    <TableCell><span className="block truncate" title={source}>{source}</span></TableCell>
    <TableCell id={'game-target-' + index} tabIndex={locked ? -1 : 0}
      className={locked ? undefined : 'cursor-text'} aria-keyshortcuts={locked ? undefined : 'Enter F2'}
      onDoubleClick={locked ? undefined : onEdit} onKeyDown={locked ? undefined : event => {
        if (event.key !== 'Enter' && event.key !== 'F2') return
        event.preventDefault()
        onEdit()
      }}>
      {draft === undefined ? <span className="block truncate" title={value || l('edit')}>{value}</span> : <Textarea
        autoFocus={!locked} rows={1} className="game-offline-editor" aria-label={l('edit')}
        value={draft} onChange={event => onDraft(event.target.value)} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            onSave()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          }
        }} />}
    </TableCell>
    <TableCell><div className="flex justify-center">
      {draft === undefined ? <Button type="button" variant="bare" size="icon-sm" aria-label={translate} tooltip={translate} disabled={locked} onClick={onTranslate}>
        <Languages />
      </Button> : <>
        <Button type="button" variant="bare" size="icon-sm" aria-label={save} tooltip={save} onClick={onSave}><Check /></Button>
        <Button type="button" variant="bare" size="icon-sm" aria-label={cancel} tooltip={cancel} onClick={onCancel}><X /></Button>
      </>}
    </div></TableCell>
  </TableRow>
}
