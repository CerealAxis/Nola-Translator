import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { notifyError } from '@/components/primitives/notify'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { hotwordLibrariesSchema, hotwordLibrarySchema, type HotwordLibrary } from '../../../../shared/text-processing'
import { useWordRuleText } from '../word-rules/word-rules-copy'
import { ProcessingIconButton, ProcessingPageHeading, textProcessingPath } from './ProcessingPage'
import { ExportTable, ImportTable, TableVersion } from './TableTransfer'
import { usePreviewSetting } from './text-processing-preview'

export function HotwordLibraries() {
  const { t } = useI18n()
  const p = useWordRuleText()
  const title = t('suite.hotwordLibraries')
  const [libraries, save] = usePreviewSetting<HotwordLibrary[]>('hotwordLibraries', [])
  const [draft, setDraft] = useState<HotwordLibrary>()
  const [deleting, setDeleting] = useState<HotwordLibrary>()
  const [busy, setBusy] = useState(false)

  async function commit(next: HotwordLibrary[]) {
    if (busy) return
    const parsed = hotwordLibrariesSchema.safeParse(next)
    if (!parsed.success) return notifyError(t('suite.hotwordLimit'))
    setBusy(true)
    try {
      if (await save(parsed.data)) {
        setDraft(undefined)
        setDeleting(undefined)
      }
    } finally {
      setBusy(false)
    }
  }

  function update(item: HotwordLibrary) {
    const found = libraries.some(library => library.id === item.id)
    return commit(found ? libraries.map(library => library.id === item.id ? item : library) : [...libraries, item])
  }

  return <div className="settings-panel">
    <ProcessingPageHeading title={title} breadcrumbs={[
      { label: t('modelsSettingsUi.textRules'), href: textProcessingPath },
      { label: t('suite.recognitionOptimize'), href: textProcessingPath + '/recognition' },
      { label: title },
    ]} actions={<>
      <ImportTable disabled={busy} onImport={value => {
        setDraft({ ...hotwordLibrarySchema.parse(value), id: crypto.randomUUID() })
      }} />
      <Button size="sm" disabled={busy} onClick={() => setDraft({
        id: crypto.randomUUID(), name: '', version: '1.0.0', enabled: true, words: [],
      })}><Plus data-icon="inline-start" />{p('newLibrary')}</Button>
    </>} />
    <Card>
      <CardContent>
        {libraries.length ? <Table aria-label={title}>
          <TableHeader><TableRow>
            <TableHead scope="col">{t('suite.title')}</TableHead>
            <TableHead scope="col">{t('suite.tableVersion')}</TableHead>
            <TableHead scope="col" className="processing-fit">{p('entries')}</TableHead>
            <TableHead scope="col" className="processing-fit">{t('suite.active')}</TableHead>
            <TableHead scope="col" className="processing-fit">{t('suite.textActions')}</TableHead>
          </TableRow></TableHeader>
          <TableBody>{libraries.map(item => <TableRow key={item.id}>
            <TableCell className="processing-text-cell">
              <button type="button" disabled={busy} onClick={() => setDraft(item)}>{item.name}</button>
            </TableCell>
            <TableCell>{item.version}</TableCell>
            <TableCell>{item.words.length}</TableCell>
            <TableCell>
              <Switch aria-label={t('suite.active') + ' ' + item.name} checked={item.enabled} disabled={busy}
                onCheckedChange={enabled => void update({ ...item, enabled })}><SwitchThumb /></Switch>
            </TableCell>
            <TableCell><div className="flex">
              <ExportTable table={item} />
              <ProcessingIconButton label={t('suite.edit') + ' ' + item.name} disabled={busy}
                onClick={() => setDraft(item)}><Pencil /></ProcessingIconButton>
              <ProcessingIconButton label={t('suite.delete') + ' ' + item.name} disabled={busy}
                onClick={() => setDeleting(item)}><Trash2 /></ProcessingIconButton>
            </div></TableCell>
          </TableRow>)}</TableBody>
        </Table> : <Empty><EmptyHeader><EmptyTitle compact>{p('empty')}</EmptyTitle></EmptyHeader></Empty>}
      </CardContent>
    </Card>
    <Dialog open={!!draft} onOpenChange={open => { if (!open && !busy) setDraft(undefined) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{libraries.some(item => item.id === draft?.id) ? t('suite.edit') + ' ' + title : p('newLibrary')}</DialogTitle>
          <DialogDescription>{t('suite.hotwordHint')}</DialogDescription>
          <DialogCloseButton disabled={busy} />
        </DialogHeader>
        {draft && <form onSubmit={event => {
          event.preventDefault()
          void update({ ...draft, words: draft.words.map(word => word.trim()).filter(Boolean) })
        }}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="hotword-name">{t('suite.title')}</FieldLabel>
              <Input id="hotword-name" required maxLength={100} value={draft.name}
                onChange={event => setDraft({ ...draft, name: event.target.value })} />
            </Field>
            <TableVersion value={draft.version} onChange={version => setDraft({ ...draft, version })} />
            <Field>
              <FieldLabel htmlFor="hotword-entries">{t('suite.asrHotwords')}</FieldLabel>
              <Textarea id="hotword-entries" rows={6} value={draft.words.join('\n')}
                onChange={event => setDraft({ ...draft, words: event.target.value.split('\n') })} />
            </Field>
            <Field className="nola-settings-field">
              <FieldLabel htmlFor="hotword-enabled">{t('suite.active')}</FieldLabel>
              <Switch id="hotword-enabled" checked={draft.enabled}
                onCheckedChange={enabled => setDraft({ ...draft, enabled })}><SwitchThumb /></Switch>
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setDraft(undefined)}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={busy || !draft.name.trim() || !draft.version.trim()}>{t('suite.save')}</Button>
            </div>
          </FieldGroup>
        </form>}
      </DialogContent>
    </Dialog>
    <AlertDialog open={!!deleting} onOpenChange={open => { if (!open && !busy) setDeleting(undefined) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{deleting && t('suite.deleteConfirm', { name: deleting.name })}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="danger" disabled={busy} onClick={() => {
            if (deleting) void commit(libraries.filter(item => item.id !== deleting.id))
          }}>{t('suite.delete')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
}
