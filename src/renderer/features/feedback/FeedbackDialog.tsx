import { useEffect, useRef, useState } from 'react'
import { BlockEditor } from '@editorcn/block-editor'
import { RichTextEditor } from '@editorcn/editor'
import { useEditor, useEditorState, type JSONContent } from '@tiptap/react'
import { Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { feedbackMediaLimit, feedbackMediaType, type NolaAccountApi } from '../../../shared/nola-account'
import { Toolbar } from './editorcn/document/toolbar'
import { SCROLLBAR } from './editorcn/document/constants'
import { readState } from './editorcn/document/utils'
import { ToolbarProvider } from './editorcn/extensions/core'
import { TableHoverOverlay } from './editorcn/extensions/table/table-hover-overlay'
import { communityContent, feedbackEditorExtensions } from './feedback-editor'
import { FeedbackMediaDialog, type FeedbackMediaKind } from './FeedbackMediaDialog'
import './feedback-editor-theme.css'

interface FeedbackDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPublished: () => void
  account: NolaAccountApi
  author: string
  authorEmail?: string
  onSignIn: () => void
}

export default function FeedbackDialog({ open, onOpenChange, onPublished, account, author, authorEmail, onSignIn }: FeedbackDialogProps) {
  const { t } = useI18n()
  const translate = useRef(t)
  translate.current = t
  const titleInput = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)
  const uploadFromEditor = useRef<(files: File[], position?: number) => void>(() => {})
  const accountRef = useRef(account)
  accountRef.current = account
  const videoPreviews = useRef(new Set<string>())
  const [title, setTitle] = useState('')
  const [uploading, setUploading] = useState('')
  const [publishing, setPublishing] = useState(false)
  const [media, setMedia] = useState<{ kind: FeedbackMediaKind; position: number } | null>(null)
  const editor = useEditor({
    extensions: feedbackEditorExtensions({
      t: (key, values) => translate.current(key, values),
      placeholder: t('feedback.placeholder'),
      imageLabel: t('feedback.insertMenu.image'),
      videoLabel: t('feedback.insertMenu.video'),
      selectImage: position => setMedia({ kind: 'image', position }),
      selectVideo: position => setMedia({ kind: 'video', position }),
      searchMentions: query => accountRef.current?.searchFeedbackMentions?.(query.slice(0, 80)).catch(() => []) ?? Promise.resolve([]),
    }),
    editorProps: {
      attributes: { role: 'textbox', 'aria-label': t('feedback.body'), 'aria-multiline': 'true' },
      handlePaste: (_view, event) => {
        const files = event.clipboardData?.files
        if (!files?.length) return false
        uploadFromEditor.current(Array.from(files))
        return true
      },
      handleDrop: (view, event) => {
        const files = event.dataTransfer?.files
        if (!files?.length) return false
        const drop = view.posAtCoords({ left: event.clientX, top: event.clientY })
        uploadFromEditor.current(Array.from(files), drop?.pos)
        return true
      },
    },
    shouldRerenderOnTransaction: false,
  })
  const editorState = useEditorState({
    editor,
    selector: ({ editor: current }) => current ? { ...readState(current), empty: current.isEmpty } : null,
  })

  const busy = publishing || Boolean(uploading)
  const canPublish = Boolean(title.trim() && editor && !editorState?.empty && !busy)

  useEffect(() => {
    const previews = videoPreviews.current
    return () => { for (const preview of previews) URL.revokeObjectURL(preview) }
  }, [])
  useEffect(() => {
    if (!editor) return
    editor.setOptions({ editorProps: { ...editor.options.editorProps, attributes: {
      role: 'textbox', 'aria-label': t('feedback.body'), 'aria-multiline': 'true', 'data-placeholder': t('feedback.placeholder'),
    } } })
  }, [editor, t])

  function showError(error: unknown, media = false) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('FEEDBACK_SIGN_IN_REQUIRED')) {
      notifyError(t('feedback.signInRequired'), { action: { label: t('shellAccount.signIn'), onPress: onSignIn } })
    } else if (message.includes('FEEDBACK_VERIFY_EMAIL')) notifyError(t('feedback.verifyEmail'))
    else if (message.includes('FEEDBACK_ACCOUNT_CONFLICT')) notifyError(t('feedback.accountConflict'))
    else if (message.includes('FEEDBACK_MEDIA_TOO_LARGE')) notifyError(t('feedback.mediaLimit'))
    else if (message.includes('FEEDBACK_POST_TOO_LARGE')) notifyError(t('feedback.postLimit'))
    else if (message.includes('FEEDBACK_INVALID_MEDIA')) notifyError(t('feedback.invalidMedia'))
    else if (message.includes('FEEDBACK_RATE_LIMITED')) notifyError(t('feedback.rateLimited'))
    else notifyError(t(media ? 'feedback.uploadFailed' : 'feedback.failed'))
  }

  async function uploadFiles(files: File[], position?: number) {
    if (!editor || inFlight.current || !files.length) return
    const insertAt = position ?? editor.state.selection.to
    const inserted: JSONContent[] = []
    inFlight.current = true
    editor.setEditable(false)
    setUploading(t('feedback.uploading', { current: 1, total: files.length }))
    try {
      for (const [index, file] of files.entries()) {
        const mimeType = feedbackMediaType(file.name)
        if (!mimeType || !file.size || file.name.length > 255) { notifyError(t('feedback.invalidMedia')); continue }
        if (file.size > feedbackMediaLimit(mimeType)) { notifyError(t('feedback.mediaLimit')); continue }
        setUploading(t('feedback.uploading', { current: index + 1, total: files.length }))
        try {
          const { publicUrl } = await account.uploadFeedbackMedia({ name: file.name, bytes: await file.arrayBuffer() })
          if (mimeType.startsWith('video/')) {
            const previewSrc = URL.createObjectURL(new File([file], file.name, { type: mimeType }))
            videoPreviews.current.add(previewSrc)
            inserted.push({ type: 'video', attrs: { src: publicUrl, previewSrc, title: file.name, mimeType } })
          } else inserted.push({ type: 'image', attrs: { src: publicUrl, alt: file.name, width: '60%' } })
        } catch (error) {
          showError(error, true)
        }
      }
    } finally {
      if (!editor.isDestroyed) {
        editor.setEditable(true)
        if (inserted.length) {
          editor.commands.insertContentAt(insertAt, inserted)
          editor.commands.focus()
        }
      }
      setUploading('')
      inFlight.current = false
    }
  }

  uploadFromEditor.current = (files, position) => void uploadFiles(files, position)

  async function submit() {
    if (!canPublish || !editor || inFlight.current) return
    const text = editor.getMarkdown()
    if (text.length > 10_000) { notifyError(t('feedback.postLimit')); return }
    const content = communityContent(editor.getJSON().content ?? [])
    if (!content.some(node => node.type !== 'paragraph' || node.content?.length)) return
    inFlight.current = true
    editor.setEditable(false)
    setPublishing(true)
    try {
      const result = await account.submitFeedback({ title, content: text, contentJson: { type: 'doc', content } })
      const target = result.pendingReview ? result.submissionUrl : result.publicUrl
      const url = target && URL.canParse(target) && new URL(target).protocol === 'https:'
        ? target
        : `https://community.nolax.org/b/${encodeURIComponent(result.boardSlug)}/posts/${encodeURIComponent(result.id)}`
      notifySuccess(t(result.pendingReview ? 'feedback.pendingReview' : 'feedback.published'), {
        duration: 12_000,
        action: { label: t('feedback.viewPost'), onPress: () => window.open(url, '_blank', 'noopener,noreferrer') },
      })
      onPublished()
    } catch (error) {
      showError(error)
    } finally {
      if (!editor.isDestroyed) editor.setEditable(true)
      inFlight.current = false
      setPublishing(false)
    }
  }

  return <Dialog open={open} disablePointerDismissal onOpenChange={next => { if (!inFlight.current) onOpenChange(next) }}>
    <DialogContent size="wide" initialFocus={titleInput} className="nola-feedback-dialog">
      <DialogHeader>
        <DialogTitle>{t('feedback.title')}</DialogTitle>
        <DialogDescription>{t('feedback.description')}</DialogDescription>
        <DialogCloseButton disabled={busy} />
      </DialogHeader>
      <div className="flex min-h-0 min-w-0 flex-col gap-[var(--space-2)]">
        <Input ref={titleInput} aria-label={t('feedback.subject')} placeholder={t('feedback.subject')}
          value={title} onChange={event => setTitle(event.target.value)} maxLength={200} disabled={publishing} />
        <ToolbarProvider editor={editor}>
          <div className="nola-feedback-editor min-h-0">
            <BlockEditor editor={editor} preset="document">
              <RichTextEditor editor={editor} variant="subtle" labels={{
                undoControlLabel: t('feedback.editor.undo'), redoControlLabel: t('feedback.editor.redo'),
                boldControlLabel: t('feedback.editor.bold'), italicControlLabel: t('feedback.editor.italic'),
                underlineControlLabel: t('feedback.editor.underline'), strikeControlLabel: t('feedback.editor.strike'),
                codeControlLabel: t('feedback.editor.inlineCode'), highlightControlLabel: t('feedback.editor.highlight'),
                clearFormattingControlLabel: t('feedback.editor.clearFormatting'),
                superscriptControlLabel: t('feedback.editor.superscript'), subscriptControlLabel: t('feedback.editor.subscript'),
                bulletListControlLabel: t('feedback.editor.bulletList'), orderedListControlLabel: t('feedback.editor.orderedList'),
                linkControlLabel: t('feedback.link'), unlinkControlLabel: t('feedback.editor.unlink'),
                linkEditorInputLabel: t('feedback.link'), linkEditorSave: t('feedback.editor.saveLink'),
              }}
                className="flex min-w-0 flex-col gap-[var(--space-2)] rounded-none! border-0! bg-transparent! shadow-none!">
                <div inert={busy}>
                  <Toolbar editor={editor} state={editorState}
                    onImage={() => { if (editor) setMedia({ kind: 'image', position: editor.state.selection.to }) }}
                    onVideo={() => { if (editor) setMedia({ kind: 'video', position: editor.state.selection.to }) }} />
                </div>
                <article className={cn('nola-feedback-editor__body overflow-y-auto overscroll-y-contain', SCROLLBAR)}>
                  <RichTextEditor.Content className="[&_mark]:rounded-sm [&_mark]:px-0.5 [&_mark]:text-inherit [&_mark:not([style])]:bg-yellow-400/40" />
                </article>
              </RichTextEditor>
            </BlockEditor>
            <TableHoverOverlay editor={editor} />
          </div>
        </ToolbarProvider>
      </div>
      <DialogFooter className="flex-wrap">
        <span className="mr-auto min-w-0 truncate type-muted text-muted-foreground" title={authorEmail}>{t('feedback.author', { name: author })}</span>
        {uploading && <span role="status" className="type-muted text-muted-foreground">{uploading}</span>}
        <Button type="button" disabled={!canPublish} onClick={() => void submit()}>{t(publishing ? 'feedback.publishing' : 'feedback.publish')}</Button>
      </DialogFooter>
    </DialogContent>
    {open && editor && media && <FeedbackMediaDialog
      kind={media.kind}
      onClose={() => setMedia(null)}
      onUpload={files => void uploadFiles(files, media.position)}
      onEmbed={url => {
        editor.commands.insertContentAt(media.position, { type: 'image', attrs: { src: url, width: '60%' } })
        setMedia(null)
      }}
      returnFocus={() => editor.isDestroyed ? null : editor.view.dom}
    />}
  </Dialog>
}
