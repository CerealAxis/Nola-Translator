import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CodeXml } from 'lucide-react'
import { notifyWarning } from '@/components/primitives/notify'
import { PageLoading } from '@/components/primitives/PageLoading'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useI18n, type TranslationKey } from '@/i18n'
import { editorLabels } from '../../../../shared/editor-labels'
import { PromptDraft } from './PromptDraft'
import { PromptTemplateField } from './PromptTemplateField'
import { glossaryPrompt } from '../../../../shared/glossary-match'
import { promptContext, promptVariables, renderPrompt, translationPrompts, validPrompt, type PromptName, type PromptVariable } from '../../../../shared/text-processing'
import { readPreviewSetting, useTextProcessingReady, writePreviewSetting } from './text-processing-preview'

const labels = {
  source: 'suite.promptSource', target: 'suite.targetLanguage', context: 'suite.promptContext',
  glossary: 'suite.glossaryTitle', text: 'suite.source',
} satisfies Record<PromptVariable, TranslationKey>

const incompleteDrafts = new Map<PromptName, string>()

function example() {
  const glossary = glossaryPrompt([{ source: 'Luna', target: '露娜', mode: 'fixed', caseSensitive: false }])
  const context = promptContext([
    { label: '同页已定稿对白', text: '露娜要走了。' },
    { label: '同页气泡位置（序号及左上角坐标）', text: '1=(346,80)，2=(120,115)' },
  ])
  const text = JSON.stringify([{ id: '1', source: 'Hello, Luna!', translation: '你好，月亮！' },
    { id: '2', source: 'Are you leaving?', translation: '你要走了吗？' }])
  return { source: '英语', target: '中文', context, glossary, text }
}

export function PromptEditor({ headingActionTarget, mtBinding }: {
  headingActionTarget: HTMLElement | null
  mtBinding?: string
}) {
  const { t, language } = useI18n()
  const copy = editorLabels(language)
  const name = 'comicProof'
  const [drafts, setDrafts] = useState<Partial<Record<PromptName, string>>>(() => Object.fromEntries(incompleteDrafts))
  const ready = useTextProcessingReady()
  const [mode, setMode] = useState('translation')
  const [raw, setRaw] = useState(false)
  const warning = useRef('')
  const key = 'prompt:' + name
  const original = translationPrompts[name]
  const draft = drafts[name] ?? readPreviewSetting<string | null>(key, null) ?? original
  const valid = validPrompt(name, draft)

  function save(text: string) {
    const value = text.trim()
    if (!validPrompt(name, value)) {
      incompleteDrafts.set(name, text)
      const missing = (['target', 'glossary', 'text'] as const)
        .filter(variable => !value.includes('{{' + variable + '}}'))
        .map(variable => t(labels[variable]))
      const message = missing.length
        ? copy.missingTags.replace('{tags}', new Intl.ListFormat(language).format(missing))
        : t('suite.promptInvalid')
      if (warning.current !== message) notifyWarning(message, { description: copy.draftKept })
      warning.current = message
      return
    }
    incompleteDrafts.delete(name)
    warning.current = ''
    const next = value === original ? null : value
    if (next !== readPreviewSetting<string | null>(key, null)) void writePreviewSetting(key, next)
  }

  if (!ready) return <PageLoading />
  return (
    <div className="settings-panel">
      {headingActionTarget && createPortal(
        <Button type="button" variant="secondary" size="sm" aria-pressed={raw} onClick={() => setRaw(!raw)}>
          <CodeXml data-icon="inline-start" />{copy.raw}
        </Button>, headingActionTarget,
      )}
      <div className="flex flex-wrap items-center gap-(--field-gap)">
        <ToggleGroup value={[mode]} aria-label={t('suite.promptTemplate')}
          onValueChange={([next]) => { if (next) setMode(next) }}>
          <ToggleGroupItem value="translation">{t('suite.promptGeneral')}</ToggleGroupItem>
          <ToggleGroupItem value="proof">{t('suite.promptComicProof')}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {mode === 'translation' ? <PromptDraft raw={raw} mtBinding={mtBinding} /> : (
        <>
          <PromptTemplateField key={name} id="prompt-editor" label={t('suite.promptComicProof')} raw={raw}
            value={draft} original={original} valid={valid}
            options={promptVariables(name).map(variable => ({
              name: variable, label: t(labels[variable]), token: '{{' + variable + '}}',
            }))}
            onChange={text => setDrafts(previous => ({ ...previous, [name]: text }))}
            onCommit={save} />
          <Field>
            <FieldLabel htmlFor="prompt-example">{t('suite.promptPreview')}</FieldLabel>
            <Textarea id="prompt-example" className="field-sizing-fixed resize-y" rows={9} readOnly
              value={valid ? renderPrompt(name, { [key]: draft }, example()) : ''} />
          </Field>
        </>
      )}
    </div>
  )
}
