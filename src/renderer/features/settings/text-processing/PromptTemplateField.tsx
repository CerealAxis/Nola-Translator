import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Compartment, EditorState, StateField } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view'
import { Badge, badgeVariants } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { useI18n } from '@/i18n'
import { placeholderPattern } from '../../../../shared/text-processing'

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

interface Tag {
  name: string
  label: string
  token: string
}

function placeholderTags(options: Tag[]) {
  function tags(state: EditorState) {
    return Decoration.set(Array.from(state.doc.toString().matchAll(placeholderPattern)).flatMap(match => {
      const tag = options.find(item => item.name === match[1])
      if (!tag) return []
      const widget = new PlaceholderTag(tag.label, match[0])
      return [Decoration.replace({ widget }).range(match.index, match.index + match[0].length)]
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

interface Props {
  id: string
  label: string
  value: string
  original: string
  options: Tag[]
  raw?: boolean
  valid: boolean
  onChange: (value: string) => void
  onCommit: (value: string) => void
}

export function PromptTemplateField({ id, label, value, original, options, raw, valid, onChange, onCommit }: Props) {
  const { t, language } = useI18n()
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const tags = useRef(new Compartment())
  const initialText = useEffectEvent(() => value)
  const decorations = useEffectEvent(() => raw ? [] : placeholderTags(options))
  const change = useEffectEvent(onChange)
  const commit = useEffectEvent(onCommit)

  useLayoutEffect(() => {
    if (!host.current) return
    let timer: number | undefined
    function flush() {
      if (timer === undefined) return
      window.clearTimeout(timer)
      timer = undefined
      commit(view.state.doc.toString())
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
        tags.current.of(decorations()),
        EditorView.contentAttributes.of({
          id, 'aria-labelledby': id + '-label', 'aria-multiline': 'true', spellcheck: 'false',
        }),
        EditorState.changeFilter.of(transaction => transaction.newDoc.length <= 3000),
        EditorView.updateListener.of(update => {
          if (update.docChanged) {
            change(update.state.doc.toString())
            window.clearTimeout(timer)
            timer = window.setTimeout(autosave, 600)
          }
          if (update.focusChanged && !update.view.hasFocus) flush()
        }),
      ],
    })
    editor.current = view
    return () => {
      flush()
      editor.current = null
      view.destroy()
    }
  }, [id])

  useLayoutEffect(() => {
    editor.current?.dispatch({ effects: tags.current.reconfigure(decorations()) })
  }, [raw, language])

  useLayoutEffect(() => {
    editor.current?.contentDOM.setAttribute('aria-invalid', String(!valid))
  }, [valid])

  function insert(token: string) {
    const view = editor.current
    if (!view) return
    view.dispatch({ ...view.state.replaceSelection(token), scrollIntoView: true })
    view.focus()
  }

  return (
    <Field data-invalid={!valid || undefined}>
      <div className="flex min-h-7 items-center gap-(--label-gap)">
        <FieldLabel id={id + '-label'} onClick={() => editor.current?.focus()}>{label}</FieldLabel>
        {value !== original && (
          <Button type="button" className="ms-auto" size="xs" variant="bare" onClick={() => {
            const view = editor.current
            view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: original } })
          }}>{t('suite.promptRestore')}</Button>
        )}
      </div>
      <div ref={host} data-slot="textarea"
        className="prompt-template-editor type-body" />
      <div className="flex flex-wrap items-center gap-(--label-gap)">
        <span className="type-muted">{t('suite.promptInsert')}</span>
        {options.map(option => (
          <Badge key={option.name} variant="secondary" className="cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            render={<button type="button" title={option.token} onMouseDown={event => event.preventDefault()} onClick={() => insert(option.token)} />}>
            {option.label}
          </Badge>
        ))}
      </div>
    </Field>
  )
}
