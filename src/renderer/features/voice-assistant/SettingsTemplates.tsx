import { useState } from 'react'
import { Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { notifyError } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { SettingSelect } from '../settings/SettingsControls'
import { defaultTemplates, type AssistantSettings, type Task, type Template } from '../../../shared/voice-assistant'
import { assistantLabels } from './SettingsCopy'
import { SettingsCard, useUndoDelete, type Change } from './SettingsFields'

export function SettingsTemplates({ task, library, save }: {
  task: Task
  library: AssistantSettings[Task]
  save: Change
}) {
  const { t, language } = useI18n()
  const l = assistantLabels(language)
  const undoDelete = useUndoDelete()
  const change = (update: Partial<Pick<typeof library, 'templates' | 'active' | 'trash'>>, onSaved?: () => void) =>
    save({ [task]: { ...library, ...update } }, onSaved)
  const defaults = defaultTemplates(task, language)
  const templates = library.templates.length ? library.templates : defaults
  const current = templates.find(item => item.id === library.active) ?? templates[0]
  const original = defaults.find(item => item.id === current.id)
  const [trashId, setTrashId] = useState('')
  const deleted = library.trash.find(item => item.id === trashId) ?? library.trash[0]
  const full = templates.length >= 20
  const options = (entries: Template[]) => entries.map(item => ({ value: item.id, label: item.name }))
  const add = () => {
    const id = crypto.randomUUID()
    change({ active: id, templates: [...templates, { id, name: `${l.custom} ${templates.length + 1}`, prompt: current.prompt }] })
  }
  const remove = () => {
    const next = templates.filter(item => item.id !== current.id)
    if (!next.length) return
    const index = templates.indexOf(current)
    const undo = undoDelete(current.name, latest => {
      const group = latest[task]
      if (group.templates.length >= 20 || !group.trash.some(item => item.id === current.id)) return
      const restored = [...group.templates]
      restored.splice(index, 0, current)
      save({ [task]: { ...group, active: current.id, templates: restored, trash: group.trash.filter(item => item.id !== current.id) } })
    })
    setTrashId(current.id)
    change({ active: next[0].id, templates: next, trash: [current, ...library.trash].slice(0, 20) }, undo)
  }
  const restore = () => {
    if (!deleted || full) return
    change({ active: deleted.id, templates: [...templates, deleted], trash: library.trash.filter(item => item.id !== deleted.id) })
  }
  const update = (value: Template) => {
    change({ active: current.id, templates: templates.map(item => item.id === current.id ? value : item) })
  }
  const commit = (field: 'name' | 'prompt', element: HTMLInputElement | HTMLTextAreaElement) => {
    const value = element.value.trim()
    if (!value) {
      element.value = current[field]
      notifyError(l.required)
    } else if (value !== current[field]) update({ ...current, [field]: value })
  }
  return (
    <SettingsCard legend={l.templates} legendHint={`${templates.length} / 20`} headingAction={
      <div className="flex flex-wrap gap-1">
        <Button variant="bare" size="sm" disabled={full} onClick={add}><Plus data-icon="inline-start" />{l.add}</Button>
        <Button variant="bare" size="sm" disabled={!original || original.name === current.name && original.prompt === current.prompt}
          onClick={() => { if (original) update(original) }}
        ><RotateCcw data-icon="inline-start" />{t('shortcuts.restoreAll')}</Button>
      </div>
    }>
      <FieldGroup className="col-span-full">
        <Field>
          <FieldLabel htmlFor="assistant-active-template">{l.active}</FieldLabel>
          <div className="nola-inline-field-controls">
            <SettingSelect id="assistant-active-template" ariaLabel={l.active} value={current.id}
              options={options(templates)} onChange={active => change({ active })} />
            <Button size="icon-sm" variant="bare" disabled={templates.length === 1} onClick={remove}
              aria-label={t('workbench.delete')} tooltip={t('workbench.delete')}
            ><Trash2 /></Button>
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor="assistant-template-name">{l.templateName}</FieldLabel>
          <Input id="assistant-template-name" key={current.id + current.name} defaultValue={current.name} maxLength={80}
            onBlur={event => commit('name', event.currentTarget)}
            onKeyDown={event => { if (!event.nativeEvent.isComposing && event.key === 'Enter') event.currentTarget.blur() }}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="assistant-template">{l.prompt}</FieldLabel>
          <Textarea id="assistant-template" key={current.id + current.prompt} defaultValue={current.prompt}
            onBlur={event => commit('prompt', event.currentTarget)} maxLength={12000} rows={5}
            className="min-h-28 max-h-72 resize-y"
          />
        </Field>
        {deleted && <Field>
          <FieldLabel htmlFor="assistant-template-trash">{l.trash}</FieldLabel>
          <div className="nola-inline-field-controls">
            <SettingSelect id="assistant-template-trash" ariaLabel={l.trash} value={deleted.id}
              options={options(library.trash)} onChange={setTrashId} />
            <Button variant="bare" disabled={full} onClick={restore}>{l.restore}</Button>
          </div>
        </Field>}
      </FieldGroup>
    </SettingsCard>
  )
}
