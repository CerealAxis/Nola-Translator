import { useEffect, useState } from 'react'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { languageName, type CaptionSegment } from '@/bridge'
import type { RecordEdit } from '../../../shared/meeting-record'
import type { GlossaryDocument } from '../../../shared/glossary'
import { Button, Input } from '@/components/ui'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { SettingSelect } from '../settings/SettingsPage'

type Action = 'one' | 'rename' | 'merge' | 'scope' | 'glossary'
const speakerKey = (row: CaptionSegment) => row.speakerId || (row.speakerNumber ? '#' + row.speakerNumber : row.speakerName)
const targetText = (row: CaptionSegment, code: string) => row.translations.find(item => item.targetLanguage === code)?.text ?? ''

export function RecordCorrection({ row, rows, speaker, target, term, onSave, close }: {
  row: CaptionSegment; rows: CaptionSegment[]; speaker: boolean; target: string; term: string
  onSave: (edit: RecordEdit) => Promise<void>; close: () => void
}) {
  const { t, language } = useI18n()
  const targetLabel = target && (languageName(target, language) || target)
  const copy = useMeetingCopy()
  const [action, setAction] = useState<Action>('one')
  const [name, setName] = useState(row.speakerName ?? '')
  const [source, setSource] = useState(row.sourceText)
  const [value, setValue] = useState(targetText(row, target))
  const [find, setFind] = useState(term)
  const [inSource, setInSource] = useState(!target || !!term && row.sourceText.includes(term) && !targetText(row, target).includes(term))
  const [replacement, setReplacement] = useState('')
  const [ids, setIds] = useState(new Set<string>())
  const [busy, setBusy] = useState(false)
  const [speakerId, setSpeakerId] = useState('')
  const [glossary, setGlossary] = useState<GlossaryDocument>()
  const [library, setLibrary] = useState('')
  useEffect(() => {
    if (action !== 'glossary') return
    void getBridge()?.glossary?.snapshot().then(doc => {
      setGlossary(doc)
      const active = doc.libraries.find(item => item.enabled && (item.scope.mode === 'global' ||
        item.scope.targets.some(entry => entry.kind === (row.direction ? 'meeting' : 'realtime'))))
      setLibrary(active?.id ?? '')
    }).catch(cause => notifyError(t('suite.actionFailed'), { cause }))
  }, [action, t])

  const sameSide = rows.filter(item => item.direction === row.direction)
  const speakerRows = new Map(sameSide.flatMap(item => {
    const key = speakerKey(item)
    return key && key !== speakerKey(row) ? [[key, item] as const] : []
  }))
  const to = speakerRows.get(speakerId)
  const who = (item: CaptionSegment) => item.speakerName || (item.speakerNumber
    ? t('meeting.speaker', { number: item.speakerNumber }) : item.speakerId || t('meeting.unknownSpeaker'))
  const matchingText = (item: CaptionSegment) => inSource ? item.sourceText : targetText(item, target)
  const candidates = !find ? [] : sameSide.filter(item => !item.corrected && matchingText(item).includes(find))
  const affected = action === 'one' ? [row] : action === 'scope' ? candidates.filter(item => ids.has(item.segmentId))
    : sameSide.filter(item => speakerKey(item) === speakerKey(row))
  const affectedIds = affected.map(item => item.segmentId)
  const termEntry = action === 'glossary'
  const invalid = speaker ? action === 'merge' ? !to : !name.trim() : termEntry
    ? !glossary || !find.trim() || !replacement.trim() || !target
    : !affected.length || (action === 'one' ? !source.trim() : !find)
  const choices: Action[] = speaker ? speakerKey(row) ? ['one', 'rename', 'merge'] : ['one']
    : target ? ['one', 'scope', 'glossary'] : ['one', 'scope']
  async function submit() {
    if (busy || invalid) return
    setBusy(true)
    try {
      if (termEntry && glossary) {
        const api = getBridge()?.glossary
        if (!api) throw new Error('GLOSSARY_UNAVAILABLE')
        const entry = { id: crypto.randomUUID(), enabled: true, caseSensitive: false, source: find.trim(),
          target: replacement.trim(), targetLanguage: target }
        await api.command({ operationId: crypto.randomUUID(), expectedRevision: glossary.revision,
          command: library ? { action: 'saveTerm', libraryId: library, entry }
            : { action: 'mergeLibrary', library: { id: crypto.randomUUID(), name: copy('terms'), description: '',
              enabled: true, scope: { mode: 'selected', targets: [{ kind: 'meeting' }, { kind: 'realtime' }] }, entries: [entry] } } })
        notifySuccess(t('suite.saved'))
      } else if (speaker) {
        await onSave({ kind: 'speaker', ids: affectedIds, name: action === 'merge' && to ? who(to) : name,
          ...(action === 'merge' && to && { speaker: speakerId, number: to.speakerNumber }),
          ...(action === 'one' && { speaker: crypto.randomUUID() }) })
      } else {
        await onSave({ kind: 'correct', ids: affectedIds, language: target,
          ...(action === 'one' ? { source, value } : { find, inSource, value: replacement }) })
      }
      close()
    } catch (cause) { notifyError(copy('reviewError'), { cause }) }
    finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) close() }}>
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>{speaker ? copy('speaker') : copy('correct')}</DialogTitle></DialogHeader>
      <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
        <Field><FieldLabel htmlFor="record-scope">{copy('editMode')}</FieldLabel>
        <SettingSelect id="record-scope" ariaLabel={copy('editMode')} value={action}
          options={choices.map(key => ({ value: key, label: copy(key), isDisabled: key === 'merge' && !speakerRows.size }))}
          onChange={v => setAction(v as Action)} /></Field>
        {speaker ? action === 'merge' ? <Field><FieldLabel htmlFor="record-merge">{copy('mergeTarget')}</FieldLabel>
          <SettingSelect id="record-merge" ariaLabel={copy('mergeTarget')} value={speakerId}
            options={[{ value: '', label: copy('chooseSpeaker'), isDisabled: true },
              ...[...speakerRows].map(([id, item]) => ({ value: id, label: who(item) }))]} onChange={setSpeakerId} /></Field>
          : <Field><FieldLabel htmlFor="record-name">{copy('name')}</FieldLabel>
            <Input id="record-name" maxLength={100} value={name} onChange={e => setName(e.target.value)} /></Field>
          : action === 'one' ? <>
            <Field><FieldLabel htmlFor="source-edit">{t('videoTranslation.source')}</FieldLabel>
              <Textarea id="source-edit" value={source} onChange={e => setSource(e.target.value)} /></Field>
            {target && <Field><FieldLabel htmlFor="target-edit">{t('videoTranslation.target')} · {targetLabel}</FieldLabel>
              <Textarea id="target-edit" value={value} onChange={e => setValue(e.target.value)} /></Field>}
          </> : <>
            {termEntry && glossary && <Field><FieldLabel htmlFor="record-library">{copy('library')}</FieldLabel>
            <SettingSelect id="record-library" ariaLabel={copy('library')} value={library || 'new'}
              options={[{ value: 'new', label: copy('newTerms') }, ...glossary.libraries.map(item => ({ value: item.id, label: item.name }))]}
              onChange={v => setLibrary(v === 'new' ? '' : v)} /></Field>}
            {!termEntry && !!target && <Field><FieldLabel htmlFor="record-bulk">{copy('editSide')}</FieldLabel>
            <SettingSelect id="record-bulk" ariaLabel={copy('editSide')} value={inSource ? 'source' : 'target'}
              options={[{ value: 'source', label: t('videoTranslation.source') }, { value: 'target', label: t('videoTranslation.target') }]}
              onChange={v => { setInSource(v === 'source'); setIds(new Set()) }} /></Field>}
            <Field><FieldLabel htmlFor="record-find">{copy(termEntry || inSource ? 'sourceWord' : 'find')}</FieldLabel>
              <Input id="record-find" value={find} onChange={e => { setFind(e.target.value); setIds(new Set()) }} /></Field>
            <Field><FieldLabel htmlFor="record-replace">{copy('replace')} · {termEntry || !inSource ? targetLabel : t('videoTranslation.source')}</FieldLabel>
              <Input id="record-replace" value={replacement} onChange={e => setReplacement(e.target.value)} /></Field>
            {!termEntry && candidates.map((item, i) => <Field key={item.segmentId} className="flex-row items-center gap-2">
              <Checkbox id={'pick-' + i} checked={ids.has(item.segmentId)} onCheckedChange={value => {
                const next = new Set(ids)
                if (value) next.add(item.segmentId)
                else next.delete(item.segmentId)
                setIds(next)
              }} />
              <FieldLabel className="min-w-0 break-words" htmlFor={'pick-' + i}>{matchingText(item)} → {matchingText(item).split(find).join(replacement)}</FieldLabel>
            </Field>)}
          </>}
        {!termEntry && <p className="type-muted">{copy('count')} · {affected.length}</p>}
      </div>
      <DialogFooter><Button variant="secondary" disabled={busy} onClick={close}>{t('common.cancel')}</Button>
        <Button disabled={busy || invalid} onClick={() => void submit()}>{t('suite.save')}</Button></DialogFooter>
    </DialogContent>
  </Dialog>
}
