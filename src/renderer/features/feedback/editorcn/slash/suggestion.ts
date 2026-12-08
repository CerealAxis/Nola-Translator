import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import { posToDOMRect } from '@tiptap/core'
import { ReactRenderer } from '@tiptap/react'
import { defaultSlashCommandItems, getSlashCommandSuggestion, type SlashCommandSuggestionItem } from '@editorcn/block-editor'
import type { I18nContextValue } from '@/i18n'
import SuggestionList, { type SuggestionListHandle, type SuggestionListProps } from './suggestion-list'

export function localizedSlashSuggestion(customItems: SlashCommandSuggestionItem[], t: I18nContextValue['t']): ReturnType<typeof getSlashCommandSuggestion> {
  const items = [...customItems, ...defaultSlashCommandItems.filter(item => !customItems.some(custom => custom.id === item.id))]
  const base = getSlashCommandSuggestion(customItems)
  return {
    ...base,
    items: ({ query }) => {
      const labels: Record<string, string> = {
        image: t('feedback.insertMenu.image'), video: t('feedback.insertMenu.video'), table: t('feedback.insertMenu.table'),
        blockquote: t('feedback.insertMenu.quote'), codeBlock: t('feedback.insertMenu.codeBlock'), divider: t('feedback.insertMenu.divider'),
        text: t('feedback.editor.text'), h1: t('feedback.editor.heading', { level: 1 }),
        h2: t('feedback.editor.heading', { level: 2 }), h3: t('feedback.editor.heading', { level: 3 }),
        bulletList: t('feedback.editor.bulletList'), orderedList: t('feedback.editor.orderedList'), taskList: t('feedback.editor.taskList'),
        callout: t('feedback.editor.callout'), toggle: t('feedback.editor.toggle'), emoji: t('feedback.editor.emoji'),
        mermaid: t('feedback.editor.diagram'), importMarkdown: t('feedback.editor.importMarkdown'), exportMarkdown: t('feedback.editor.exportMarkdown'),
      }
      const term = query.toLowerCase()
      return items.map(item => {
        const title = labels[item.id] ?? item.title
        return { ...item, title, description: title, keywords: [...item.keywords, item.title.toLowerCase(), title.toLowerCase()] }
      }).filter(item => item.keywords.some(keyword => keyword.startsWith(term)))
    },
    render: () => {
      let component: ReactRenderer<SuggestionListHandle, SuggestionListProps> | undefined
      let stop: (() => void) | undefined
      return {
        onStart: props => {
          component = new ReactRenderer(SuggestionList, { editor: props.editor, props })
          const element = component.element
          if (!(element instanceof HTMLElement)) return
          const editor = props.editor
          const reference = {
            contextElement: editor.view.dom,
            getBoundingClientRect: () => posToDOMRect(editor.view, editor.state.selection.from, editor.state.selection.to),
          }
          Object.assign(element.style, { position: 'absolute', zIndex: 'var(--z-popup, 65)', width: 'max-content' })
          document.body.append(element)
          stop = autoUpdate(reference, element, () => {
            void computePosition(reference, element, {
              placement: 'bottom-start', middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 })],
            }).then(({ x, y }) => Object.assign(element.style, { left: `${x}px`, top: `${y}px` }))
          })
        },
        onUpdate: props => component?.updateProps(props),
        onKeyDown: props => component?.ref?.onKeyDown(props) ?? false,
        onExit: () => {
          stop?.()
          component?.element.remove()
          component?.destroy()
        },
      }
    },
  }
}
