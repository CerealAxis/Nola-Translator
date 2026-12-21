import { useDeferredDelete } from '@/components/primitives/deferred-delete'
import { useContext, useState, type DragEvent, type ReactNode } from 'react'
import { FilePenLine, GripVertical, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { notifyError } from '@/components/primitives/notify'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { defaultLocalRules, localRulesSchema, type LocalRule } from '../../../../shared/text-processing'
import { SettingGroup, SettingSwitch } from '../SettingsControls'
import { SettingsRow } from '../SettingsRow'
import { ProcessingIconButton, RuleSelection, RuleSwitch } from './ProcessingPage'
import { readPreviewSetting, usePreviewSetting, useProcessingPreview } from './text-processing-preview'
import { batchText, builtIn, newRule, parseBatch, phrases } from './LocalRulesBatch'
import { useLocalRulesCopy } from './LocalRulesCopy'

type Edit = { rule: LocalRule; blacklist: string } | { text: string }
type Drop = { id: string; position: 'before' | 'after' }

function dropPosition(event: DragEvent) {
  const rect = event.currentTarget.getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

function RuleFields({ draft, change }: {
  draft: Extract<Edit, { rule: LocalRule }>
  change: (draft: Edit) => void
}) {
  const { t } = useI18n()
  const { l } = useLocalRulesCopy()
  const { rule } = draft
  const update = (patch: Partial<LocalRule>) => change({ ...draft, rule: { ...rule, ...patch } })
  const options = { g: l('global'), i: l('ignore'), m: l('multiline'), s: l('dotAll') }

  return <>
    <Field>
      <FieldLabel htmlFor="rule-name">{t('suite.title')}</FieldLabel>
      <Input id="rule-name" maxLength={256} value={rule.name} onChange={e => update({ name: e.target.value })} />
    </Field>
    <Field>
      <FieldLabel htmlFor="rule-pattern">{t('suite.textRegex')}</FieldLabel>
      <Input id="rule-pattern" required maxLength={4096} spellCheck={false}
        className="font-mono" value={rule.pattern}
        onChange={e => update({ pattern: e.target.value })} />
    </Field>
    <Field>
      <FieldLabel htmlFor="rule-replacement">{t('suite.textReplacement')}</FieldLabel>
      <Input id="rule-replacement" maxLength={8192} value={rule.replacement} placeholder={l('remove')}
        onChange={e => update({ replacement: e.target.value })} />
    </Field>
    <Field>
      <FieldLabel htmlFor="rule-blacklist">{l('blacklist')}</FieldLabel>
      <Textarea id="rule-blacklist" rows={2} value={draft.blacklist} placeholder={l('separated')}
        onChange={e => change({ ...draft, blacklist: e.target.value })} />
    </Field>
    <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
      {Object.entries(options).map(([flag, text]) =>
        <span className="inline-flex items-center gap-2" key={flag}>
          <SettingSwitch ariaLabel={text} isSelected={rule.flags.includes(flag)}
            onChange={on => update({ flags: on ? rule.flags + flag : rule.flags.replace(flag, '') })} />
          {text} ({flag})
        </span>
      )}
    </div>
  </>
}

export function LocalRules({ pythonRule }: { pythonRule: ReactNode }) {
  const { t } = useI18n()
  const { l, name } = useLocalRulesCopy()
  const [stored, save] = usePreviewSetting<LocalRule[]>('localRules', defaultLocalRules)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<Edit>()
  const [confirmReset, setConfirmReset] = useState(false)
  const { pendingIds, deferDelete } = useDeferredDelete('localRules', t)
  const [dragging, setDragging] = useState<LocalRule>()
  const [target, setTarget] = useState<Drop>()
  const [announcement, setAnnouncement] = useState('')
  const [sample, setInput] = useState('')
  const selection = useContext(RuleSelection)
  const output = useProcessingPreview(sample, selection?.rules)
  const rules = stored.filter(rule => rule.mode === 'regex')
  const visibleRules = rules.filter(rule => !pendingIds.has(rule.id))
  const title = t('suite.textRegex')
  const display = (rule: LocalRule) => name(rule) || '/' + rule.pattern + '/' + rule.flags

  async function commit(items: LocalRule[]) {
    if (busy) return
    // Preserve retired entries in existing profiles without running them.
    const result = localRulesSchema.safeParse([...items, ...stored.filter(rule => rule.mode === 'find')])
    if (!result.success) return notifyError(l('invalid'))
    setBusy(true)
    try {
      if (await save(result.data)) {
        setConfirmReset(false)
        setDraft(undefined)
      }
    } finally {
      setBusy(false)
    }
  }

  function edit(rule: LocalRule) {
    setDraft({ rule: { ...rule, name: name(rule) }, blacklist: rule.blacklist.join('\n') })
  }

  function submit(editor: Edit) {
    if ('text' in editor) {
      const next = parseBatch(editor.text, rules)
      if (typeof next === 'number') return notifyError(l('invalidLine').replace('{n}', String(next)))
      return commit(next)
    }
    const { rule } = editor
    const original = defaultLocalRules.find(item => item.id === rule.id)
    const next = {
      ...rule, name: original && rule.name.trim() === name(original) ? original.name : rule.name.trim(),
      blacklist: editor.blacklist === rule.blacklist.join('\n') ? rule.blacklist : phrases(editor.blacklist),
    }
    return commit(rules.some(item => item.id === rule.id)
      ? rules.map(item => item.id === rule.id ? next : item) : [...rules, next])
  }

  function move(rule: LocalRule, to: number) {
    const group = [...rules]
    const from = group.findIndex(item => item.id === rule.id)
    if (busy || from === to || from < 0 || to < 0 || to >= group.length) return
    const [item] = group.splice(from, 1)
    group.splice(to, 0, item)
    void commit(group)
    setAnnouncement(t('suite.textMovedToPosition', { position: to + 1 }))
  }

  const sortable = !busy && visibleRules.length > 1
  return <div className="settings-panel">
    <div className="sr-only" aria-live="polite">{announcement}</div>
    <SettingGroup legend={title} headingAction={
      <div className="text-processing-actions">
        <Button variant="bare" size="sm" disabled={busy} onClick={() => setConfirmReset(true)}>
          <RotateCcw data-icon="inline-start" />{t('shortcuts.restoreAll')}
        </Button>
        <Button variant="bare" size="sm" aria-label={l('batch') + ' · ' + title} disabled={busy}
          onClick={() => setDraft({ text: batchText(rules) })}>
          <FilePenLine data-icon="inline-start" />{l('batch')}
        </Button>
        <Button size="sm" variant="secondary" aria-label={t('suite.textAddRule') + ' · ' + title}
          disabled={busy} onClick={() => edit(newRule())}>
          <Plus data-icon="inline-start" />{t('suite.textAddRule')}
        </Button>
      </div>
    }>
      {!visibleRules.length && <p className="type-muted py-3">{t('suite.textNoRules')}</p>}
      {visibleRules.map((rule, visibleIndex) => {
        const index = rules.indexOf(rule)
        const label = display(rule)
        const custom = !builtIn(rule)
        return <div className="processing-sortable-item" key={rule.id} draggable={sortable}
          data-dragging={dragging?.id === rule.id || undefined}
          data-drop-position={target?.id === rule.id ? target.position : undefined}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', rule.id)
            setDragging(rule)
          }}
          onDragOver={event => {
            if (!dragging || dragging.id === rule.id) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            const position = dropPosition(event)
            if (target?.id !== rule.id || target.position !== position) setTarget({ id: rule.id, position })
          }}
          onDragLeave={() => setTarget(current => current?.id === rule.id ? undefined : current)}
          onDragEnd={() => { setDragging(undefined); setTarget(undefined) }}
          onDrop={event => {
            event.preventDefault()
            if (!dragging || dragging.id === rule.id) return
            const from = rules.findIndex(item => item.id === dragging.id)
            move(dragging, index + Number(dropPosition(event) === 'after') - Number(from < index))
            setDragging(undefined)
            setTarget(undefined)
          }}>
          <SettingsRow className="processing-sortable-row grid-cols-[minmax(0,1fr)_auto]!" label={
            <span className="inline-flex min-w-0 max-w-full items-center gap-2">
              <ProcessingIconButton className="processing-drag-handle"
                label={t('suite.textDragReorder') + ' ' + label} disabled={!sortable} focusableWhenDisabled={busy}
                onKeyDown={event => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  move(rule, rules.indexOf(visibleRules[visibleIndex + (event.key === 'ArrowUp' ? -1 : 1)]))
                }}><GripVertical /></ProcessingIconButton>
              <span className="truncate" title={label}>{label}</span>
            </span>
          }>
            <ProcessingIconButton label={t('suite.edit') + ' ' + label} disabled={busy}
              onClick={() => edit(rule)}><Pencil /></ProcessingIconButton>
            {custom && <ProcessingIconButton label={t('suite.delete') + ' ' + label} disabled={busy}
              onClick={() => void deferDelete([rule.id], () => save(
                readPreviewSetting('localRules', defaultLocalRules).filter(item => item.id !== rule.id)), label)}><Trash2 /></ProcessingIconButton>}
            <RuleSwitch group="regex" label={label} ids={[rule.id]} />
          </SettingsRow>
        </div>
      })}
    </SettingGroup>
    {pythonRule}
    {output !== undefined && <SettingGroup legend={t('suite.textPreviewTest')}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="rules-sample">{t('suite.textPreviewInput')}</FieldLabel>
          <Textarea id="rules-sample" rows={4} value={sample} onChange={e => setInput(e.target.value)}
            placeholder={l('sample')} maxLength={64000} />
        </Field>
        <Field>
          <FieldLabel htmlFor="rules-output">{t('suite.textPreviewOutput')}</FieldLabel>
          <Textarea id="rules-output" rows={4} readOnly value={output} />
        </Field>
      </FieldGroup>
    </SettingGroup>}
    <Dialog open={!!draft} onOpenChange={open => { if (!open && !busy) setDraft(undefined) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{draft && ('rule' in draft
            ? (rules.some(rule => rule.id === draft.rule.id) ? t('suite.edit') + ' ' + title : t('suite.textAddRule'))
            : l('batch') + ' · ' + title)}</DialogTitle>
          {draft && 'text' in draft && <DialogDescription>
            {l('regexHelp')}
          </DialogDescription>}
          <DialogCloseButton disabled={busy} />
        </DialogHeader>
        {draft && <form onSubmit={event => { event.preventDefault(); void submit(draft) }}>
          <FieldGroup>
            {'rule' in draft ? <RuleFields draft={draft} change={setDraft} /> : <Field>
              <FieldLabel htmlFor="rules-batch" className="font-mono">
                {'/' + title + '/gi => ' + t('suite.textReplacement') + ' ! ' + l('blacklist')}
              </FieldLabel>
              <Textarea id="rules-batch" className="font-mono" spellCheck={false} rows={10}
                value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} />
            </Field>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setDraft(undefined)}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={busy || ('rule' in draft && !draft.rule.pattern)}>{t('suite.save')}</Button>
            </div>
          </FieldGroup>
        </form>}
      </DialogContent>
    </Dialog>
    <AlertDialog open={confirmReset} onOpenChange={open => { if (!open && !busy) setConfirmReset(false) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('shortcuts.restoreAll')}</AlertDialogTitle>
          <AlertDialogDescription>{l('reset')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="danger" disabled={busy} onClick={() => void commit(defaultLocalRules)}>
            {t('shortcuts.restoreAll')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
}
