import { editorLabels } from '../../../../shared/editor-labels'
import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { EditorState, StateField } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view'
import { notifyWarning } from '@/components/primitives/notify'
import { PageLoading } from '@/components/primitives/PageLoading'
import { Badge, badgeVariants } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useI18n, type TranslationKey } from '@/i18n'
import { glossaryPrompt } from '../../../../shared/glossary-match'
import { promptContext, promptVariables, renderPrompt, translationPrompts, validPrompt, type PromptName, type PromptVariable } from '../../../../shared/text-processing'
import { readPreviewSetting, useTextProcessingReady, writePreviewSetting } from './text-processing-preview'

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

const incompleteDrafts = new Map<PromptName, string>()

function example(name: PromptName) {
  const game = name === 'gameVoice'
  const subtitle = name === 'subtitle'
  const proof = name === 'comicProof'
  const glossary = glossaryPrompt([{
    source: game ? 'A Ramp' : 'Luna', target: game ? 'A1' : '露娜', note: game ? '荒漠迷城（Mirage）' : '角色名',
    mode: 'fixed', caseSensitive: false,
  }])
  const context = promptContext(proof ? [
    { label: '同页已定稿对白', text: '露娜要走了。' },
    { label: '同页气泡位置（序号及左上角坐标）', text: '1=(346,80)，2=(120,115)' },
  ] : [{ label: subtitle ? '第1条前文' : '前文', text: game ? 'We are playing Mirage.' : 'Luna is leaving.' }])
  const text = subtitle ? JSON.stringify([{ id: '1', text: 'Luna, wait!' }])
    : proof ? JSON.stringify([{ id: '1', source: 'Hello, Luna!', translation: '你好，月亮！' },
      { id: '2', source: 'Are you leaving?', translation: '你要走了吗？' }])
      : game ? 'One A ramp.' : 'Hello, Luna!'
  return { source: '英语', target: '中文', context, glossary, text }
}

class PlaceholderTag extends WidgetType {
  constructor(readonly label: string, readonly token: string) { super() }

  eq(other: PlaceholderTag) { return this.token === other.token && this.label === other.label }

  toDOM() {
    const tag = document.createElement('span')
    tag.className = badgeVariants({ variant: 'secondary', className: 'mx-0.5 align-middle' })
    tag.textContent = this.label
    tag.title = this.token
    return tag
  }
}

function placeholderTags(name: PromptName, translate: (key: TranslationKey) => string) {
  const pattern = new RegExp('{{(' + promptVariables(name).join('|') + ')}}', 'g')
  function tags(state: EditorState) {
    return Decoration.set(Array.from(state.doc.toString().matchAll(pattern), match => {
      const label = translate(labels[match[1] as PromptVariable])
      const widget = new PlaceholderTag(label, match[0])
      return Decoration.replace({ widget }).range(match.index, match.index + match[0].length)
    }))
  }
  return StateField.define({
    create: tags,
    update: (previous, transaction) => transaction.docChanged ? tags(transaction.state) : previous,
    provide: field => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of(view => view.state.field(field)),
    ],
  })
}

export function PromptEditor({ headingActionTarget }: { headingActionTarget: HTMLElement | null }) {
  const { t, language } = useI18n()
  const copy = editorLabels(language)
  const title = (id: PromptName) => id === 'subtitle' ? copy.prompt : t(titles[id])
  const [name, setName] = useState<PromptName>('general')
  const [drafts, setDrafts] = useState<Partial<Record<PromptName, string>>>(() => Object.fromEntries(incompleteDrafts))
  const ready = useTextProcessingReady()
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<{ view: EditorView; flush: () => void }>(null)
  const key = 'prompt:' + name
  const original = translationPrompts[name]
  const draft = drafts[name] ?? readPreviewSetting<string | null>(key, null) ?? original
  const initialText = useEffectEvent(() => draft)
  const valid = validPrompt(name, draft)

  useLayoutEffect(() => {
    if (!ready || !host.current) return
    let timer: number | undefined
    let warning = ''

    function flush() {
      if (timer === undefined) return
      window.clearTimeout(timer)
      timer = undefined
      const text = view.state.doc.toString()
      const value = text.trim()
      if (!validPrompt(name, value)) {
        incompleteDrafts.set(name, text)
        const missing = (['target', 'glossary', 'text'] as const)
          .filter(variable => !value.includes('{{' + variable + '}}'))
          .map(variable => t(labels[variable]))
        const message = missing.length
          ? copy.missingTags.replace('{tags}', new Intl.ListFormat(language).format(missing))
          : t('suite.promptInvalid')
        if (warning !== message) notifyWarning(message, { description: copy.draftKept })
        warning = message
        return
      }
      incompleteDrafts.delete(name)
      warning = ''
      const next = value === original ? null : value
      if (next !== readPreviewSetting<string | null>(key, null)) void writePreviewSetting(key, next)
    }

    function autosave() {
      if (view.composing) timer = window.setTimeout(autosave, 600)
      else flush()
    }

    const view = new EditorView({
      parent: host.current,
      doc: initialText(),
      extensions: [
        history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping,
        placeholderTags(name, t),
        EditorView.contentAttributes.compute(['doc'], state => ({
          id: 'prompt-editor', 'aria-labelledby': 'prompt-label', 'aria-multiline': 'true', spellcheck: 'false',
          'aria-invalid': String(!validPrompt(name, state.doc.toString())),
        })),
        EditorState.changeFilter.of(transaction => transaction.newDoc.length <= 3000),
        EditorView.updateListener.of(update => {
          if (update.docChanged) {
            const text = update.state.doc.toString()
            setDrafts(previous => ({ ...previous, [name]: text }))
            window.clearTimeout(timer)
            timer = window.setTimeout(autosave, 600)
          }
          if (update.focusChanged && !update.view.hasFocus) flush()
        }),
      ],
    })
    editor.current = { view, flush }
    return () => {
      flush()
      editor.current = null
      view.destroy()
    }
  }, [ready, name, key, original, t, language, copy.missingTags, copy.draftKept])

  function insert(variable: PromptVariable) {
    const view = editor.current?.view
    if (!view) return
    view.dispatch({ ...view.state.replaceSelection('{{' + variable + '}}'), scrollIntoView: true })
    view.focus()
  }

  function restore() {
    const instance = editor.current
    if (!instance) return
    instance.view.dispatch({ changes: { from: 0, to: instance.view.state.doc.length, insert: original } })
    instance.flush()
  }

  if (!ready) return <PageLoading />
  return (
    <div className="settings-panel">
      {headingActionTarget && createPortal(
        <Button type="button" variant="secondary" size="sm" disabled={draft === original}
          onMouseDown={event => event.preventDefault()} onClick={restore}>
          {t('suite.promptRestore')}
        </Button>, headingActionTarget,
      )}
      <Field>
        <FieldLabel htmlFor="prompt-select">{t('suite.promptTemplate')}</FieldLabel>
        <Select value={name} onValueChange={value => { if (value) setName(value) }}>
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
      <Field data-invalid={!valid || undefined}>
        <FieldLabel id="prompt-label" onClick={() => editor.current?.view.focus()}>
          {title(name)}
          <Badge variant="secondary">{t(draft === original ? 'suite.textScriptSummaryDefault' : 'suite.textScriptSummaryCustom')}</Badge>
        </FieldLabel>
        <div ref={host} data-slot="textarea" className="prompt-template-editor type-body" />
        <div className="flex flex-wrap items-center gap-(--label-gap)">
          <span className="type-muted">{t('suite.promptInsert')}</span>
          {promptVariables(name).map(variable => (
            <Badge key={variable} variant="secondary" className="cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              render={<button type="button" title={'{{' + variable + '}}'} onMouseDown={event => event.preventDefault()} onClick={() => insert(variable)} />}>
              {t(labels[variable])}
            </Badge>
          ))}
        </div>
      </Field>
      <Field>
        <FieldLabel htmlFor="prompt-example">{t('suite.promptPreview')}</FieldLabel>
        <Textarea id="prompt-example" className="field-sizing-fixed resize-y" rows={9} readOnly
          value={valid ? renderPrompt(name, { [key]: draft }, example(name)) : ''} />
      </Field>
    </div>
  )
}
