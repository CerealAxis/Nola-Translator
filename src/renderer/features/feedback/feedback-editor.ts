import { SlashCommand } from '@editorcn/block-editor'
import { Link } from '@editorcn/editor'
import { Color } from '@tiptap/extension-color'
import { FontFamily } from '@tiptap/extension-font-family'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extension-placeholder'
import { Subscript } from '@tiptap/extension-subscript'
import { Superscript } from '@tiptap/extension-superscript'
import { TextAlign } from '@tiptap/extension-text-align'
import { TextStyle } from '@tiptap/extension-text-style'
import { Node, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import type { I18nContextValue } from '@/i18n'
import { localizedSlashSuggestion } from './editorcn/slash/suggestion'
import { Callout, calloutSlashCommandItem } from './editorcn/extensions/callout'
import { CodeBlock } from './editorcn/extensions/code-block'
import { Emoji, emojiSlashCommandItem } from './editorcn/extensions/emoji'
import { ResizableImage } from './editorcn/extensions/image-placeholder/image'
import { Markdown, getMarkdownSlashCommandItems } from './editorcn/extensions/markdown'
import { Mention, type MentionItem } from './editorcn/extensions/mention'
import { Mermaid, mermaidSlashCommandItem } from './editorcn/extensions/mermaid'
import { PasteCleanup } from './editorcn/extensions/paste-cleanup'
import { Table, tableSlashCommandItem } from './editorcn/extensions/table'
import { Toggle, toggleSlashCommandItem } from './editorcn/extensions/toggle'

import '@editorcn/editor/style.css'
import '@editorcn/block-editor/style.css'
import './editorcn/extensions/callout/style.css'
import './editorcn/extensions/code-block/style.css'
import './editorcn/extensions/image-placeholder/style.css'
import './editorcn/extensions/mention/style.css'
import './editorcn/extensions/table/style.css'
import './editorcn/extensions/toggle/style.css'

const CommunityVideo = Node.create({
  name: 'video',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: '' }, previewSrc: { default: '' }, mimeType: { default: '' }, title: { default: '' } }
  },
  renderHTML({ node }) {
    return ['video', {
      src: node.attrs.previewSrc || node.attrs.src,
      title: node.attrs.title,
      'aria-label': node.attrs.title,
      controls: 'controls',
      preload: 'metadata',
      playsinline: 'playsinline',
      contenteditable: 'false',
      class: 'my-2 block max-h-80 max-w-full rounded-nola-ui-sm bg-muted',
    }]
  },
  renderMarkdown(node) {
    return `[${node.attrs?.title ?? ''}](<${node.attrs?.src ?? ''}>)`
  },
})

interface FeedbackEditorOptions {
  t: I18nContextValue['t']
  placeholder: string
  imageLabel: string
  videoLabel: string
  selectImage: (position: number) => void
  selectVideo: (position: number) => void
  searchMentions: (query: string) => Promise<MentionItem[]>
}

export function feedbackEditorExtensions(options: FeedbackEditorOptions) {
  return [
    StarterKit.configure({ link: false, codeBlock: false }),
    Link.configure({ openOnClick: false }),
    TextStyle, Color, FontFamily, Highlight.configure({ multicolor: true }), Subscript, Superscript,
    TaskList, TaskItem.configure({ nested: true }), TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Placeholder.configure({ placeholder: options.placeholder }),
    Markdown.configure({ pasteMarkdown: true }), PasteCleanup,
    CodeBlock, Table, Callout, Emoji, Toggle, Mermaid,
    ResizableImage.configure({ allowBase64: false }),
    Mention.configure({ items: options.searchMentions }),
    CommunityVideo,
    SlashCommand.configure({ suggestion: localizedSlashSuggestion([
      {
        id: 'image', title: options.imageLabel, description: options.imageLabel, keywords: ['image', 'picture', '图片', '圖片'],
        command: ({ editor, range }) => {
          editor.commands.deleteRange(range)
          options.selectImage(editor.state.selection.to)
        },
      },
      {
        id: 'video', title: options.videoLabel, description: options.videoLabel, keywords: ['video', '视频', '影片'],
        command: ({ editor, range }) => {
          editor.commands.deleteRange(range)
          options.selectVideo(editor.state.selection.to)
        },
      },
      tableSlashCommandItem, calloutSlashCommandItem, emojiSlashCommandItem,
      mermaidSlashCommandItem, toggleSlashCommandItem, ...getMarkdownSlashCommandItems(),
    ], options.t) }),
  ]
}

export function communityContent(nodes: JSONContent[]): JSONContent[] {
  return nodes.flatMap((node): JSONContent[] => {
    const content = node.content && communityContent(node.content)
    switch (node.type) {
      case 'video': {
        const { src, title, mimeType } = node.attrs ?? {}
        return [{ type: 'video', attrs: { src, title, mimeType } }]
      }
      case 'callout': return content?.length ? [{ type: 'blockquote', content }] : []
      case 'details':
      case 'detailsContent': return content ?? []
      case 'detailsSummary': return [{ type: 'paragraph', content }]
      case 'mermaid': {
        const text = String(node.attrs?.value ?? '')
        return text ? [{ type: 'codeBlock', attrs: { language: 'mermaid' }, content: [{ type: 'text', text }] }] : []
      }
      default: return [{ ...node, ...(content && { content }) }]
    }
  })
}
