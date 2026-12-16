import { editorLabels } from '../../../../shared/editor-labels'
import { useRef, useState } from 'react'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useI18n, type TranslationKey } from '@/i18n'
import { promptVariables, renderPrompt, translationPrompts, validPrompt, type PromptName, type PromptVariable } from '../../../../shared/text-processing'
import { usePreviewSetting } from './text-processing-preview'

const titles = {
  subtitle: 'videoTranslation.subs', general: 'suite.promptGeneral', gameVoice: 'suite.gameVoicePrompt', comicProof: 'suite.promptComicProof',
} satisfies Record<PromptName, TranslationKey>

const hints = {
  subtitle: 'suite.promptScope', general: 'suite.promptScope', gameVoice: 'suite.promptHint', comicProof: 'suite.promptProofHint',
} satisfies Record<PromptName, TranslationKey>

const labels = {
  source: 'suite.promptSource', target: 'suite.targetLanguage', context: 'suite.promptContext',
  glossary: 'suite.glossaryTitle', text: 'suite.source',
} satisfies Record<PromptVariable, TranslationKey>

function example(name: PromptName) {
  if (name === 'subtitle') return {
    source: 'English', target: '中文', glossary: 'Robin → 罗宾',
    text: JSON.stringify([{ id: '1', text: 'Robin, wait!', reference: ['Where is he going?'] }]),
  }
  if (name === 'gameVoice') return {
    source: '英语', target: '中文', text: 'One A ramp.',
    context: '上文：["We are playing Mirage."]',
    glossary: '当地图或场景为"荒漠迷城 (Mirage)"时，"A Ramp" 必须译为 "A1"。\n当地图或场景为"殒命大厦 (Vertigo)"时，"A Ramp" 必须译为 "大坡"。',
  }
  return {
    source: '英语', target: '中文',
    glossary: '[{"source":"Luna","target":"露娜","note":"角色名"}]',
    text: name === 'comicProof' ? '[{"id":"1","source":"Hello, Luna!","translation":"你好，月亮！"}]' : 'Hello, Luna!',
  }
}

export function PromptEditor() {
  const { t, language } = useI18n()
  const copy = editorLabels(language)
  const title = (id: PromptName) => id === 'subtitle' ? copy.prompt : t(titles[id])
  const [name, setName] = useState<PromptName>('general')
  const [drafts, setDrafts] = useState<Partial<Record<PromptName, string>>>({})
  const [busy, setBusy] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const key = 'prompt:' + name
  const [saved, save] = usePreviewSetting<string | null>(key, null)
  const current = saved ?? translationPrompts[name]
  const draft = drafts[name] ?? current
  const change = (value: string | undefined) => setDrafts(previous => ({ ...previous, [name]: value }))
  const insert = (variable: PromptVariable) => {
    const input = editor.current
    if (!input) return
    input.focus()
    input.setRangeText('{{' + variable + '}}', input.selectionStart, input.selectionEnd, 'end')
    change(input.value)
  }
  const submit = async () => {
    const value = draft.trim()
    if (!validPrompt(name, value)) {
      notifyError(t('suite.promptInvalid'))
      return
    }
    setBusy(true)
    try {
      if (await save(value === translationPrompts[name] ? null : value)) {
        change(undefined)
        notifySuccess(t('suite.saved'))
      }
    } finally {
      setBusy(false)
    }
  }
  const valid = validPrompt(name, draft)
  return (
    <form className="settings-panel" onSubmit={event => { event.preventDefault(); void submit() }}>
      <Field>
        <FieldLabel htmlFor="prompt-select">{t('suite.promptTemplate')}</FieldLabel>
        <Select value={name} disabled={busy} onValueChange={value => { if (value) setName(value) }}>
          <SelectTrigger id="prompt-select">
            <SelectValue>{title(name)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {(Object.keys(titles) as PromptName[]).map(id => <SelectItem key={id} value={id}>{title(id)}</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
        <p className="type-muted">{name === 'subtitle' ? copy.hint : t(hints[name])}</p>
      </Field>
      <div className="text-processing-columns">
        <Field>
          <FieldLabel htmlFor="prompt-editor">
            {title(name)}
            <Badge variant="secondary">{t(draft === translationPrompts[name] ? 'suite.textScriptSummaryDefault' : 'suite.textScriptSummaryCustom')}</Badge>
          </FieldLabel>
          <Textarea ref={editor} id="prompt-editor" className="field-sizing-fixed resize-y" rows={14}
            maxLength={3000} disabled={busy} spellCheck={false} value={draft} onChange={event => change(event.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="prompt-example">{t('suite.promptPreview')}</FieldLabel>
          <Textarea id="prompt-example" className="field-sizing-fixed resize-y" rows={14} readOnly
            value={valid ? renderPrompt(name, { [key]: draft }, example(name)) : ''} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="type-muted">{t('suite.promptInsert')}</span>
        {promptVariables(name).map(variable => <Button key={variable} type="button" variant="secondary" size="sm"
          disabled={busy} onClick={() => insert(variable)}>
          {t(labels[variable])} <code>{'{{' + variable + '}}'}</code>
        </Button>)}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="secondary" className="mr-auto" disabled={busy || draft === translationPrompts[name]}
          onClick={() => change(translationPrompts[name])}>{t('suite.promptRestore')}</Button>
        <Button type="button" variant="secondary" disabled={busy || draft === current} onClick={() => change(undefined)}>{t('common.cancel')}</Button>
        <Button type="submit" disabled={busy || draft === current}>{t('suite.save')}</Button>
      </div>
    </form>
  )
}
