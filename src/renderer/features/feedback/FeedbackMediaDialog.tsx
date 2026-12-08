import { useRef, useState } from 'react'
import { Link2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogCloseButton, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useI18n } from '@/i18n'
import { feedbackMediaType, feedbackMediaTypes } from '../../../shared/nola-account'
import { notifyError } from '@/components/primitives/notify'

export type FeedbackMediaKind = 'image' | 'video'

interface FeedbackMediaDialogProps {
  kind: FeedbackMediaKind
  onClose: () => void
  onUpload: (files: File[]) => void
  onEmbed: (url: string) => void
  returnFocus: () => HTMLElement | null
}

export function FeedbackMediaDialog({ kind, onClose, onUpload, onEmbed, returnFocus }: FeedbackMediaDialogProps) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const [link, setLink] = useState('')
  const image = kind === 'image'
  const accept = Object.entries(feedbackMediaTypes)
    .filter(([, type]) => type.startsWith(`${kind}/`))
    .map(([extension]) => `.${extension}`)
    .join(',')
  const value = link.trim()
  const url = URL.canParse(value) ? new URL(value) : null
  const validUrl = url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password

  function upload(files: File[]) {
    if (!files.length) return
    const media = files.filter(file => feedbackMediaType(file.name)?.startsWith(`${kind}/`))
    if (media.length !== files.length) notifyError(t(image ? 'feedback.mediaDialog.invalidFile' : 'feedback.mediaDialog.invalidVideo'))
    if (!media.length) return
    onClose()
    onUpload(media)
  }

  function embed() {
    if (validUrl) onEmbed(url.href)
  }

  const uploader = <>
    <button type="button" onClick={() => input.current?.click()}
      onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); upload(Array.from(event.dataTransfer.files)) }}
      className="flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-nola-ui-lg border border-dashed border-border px-4 py-3 type-body hover:bg-muted">
      <Upload aria-hidden="true" className="size-5" />
      {t(image ? 'feedback.mediaDialog.select' : 'feedback.mediaDialog.selectVideo')}
    </button>
    <input ref={input} type="file" accept={accept} multiple hidden onChange={event => {
      const files = Array.from(event.currentTarget.files ?? [])
      event.currentTarget.value = ''
      upload(files)
    }} />
  </>

  return <Dialog open disablePointerDismissal onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent finalFocus={returnFocus}>
      <DialogHeader>
        <DialogTitle>{t(image ? 'feedback.insertMenu.image' : 'feedback.insertMenu.video')}</DialogTitle>
        <DialogCloseButton />
      </DialogHeader>
      {image ? <Tabs defaultValue="upload">
        <TabsList aria-label={t('feedback.insertMenu.image')}>
          <TabsTrigger value="upload"><Upload aria-hidden="true" />{t('feedback.mediaDialog.upload')}</TabsTrigger>
          <TabsTrigger value="link"><Link2 aria-hidden="true" />{t('feedback.mediaDialog.link')}</TabsTrigger>
        </TabsList>
        <TabsContent value="upload" className="pt-3">{uploader}</TabsContent>
        <TabsContent value="link" className="pt-3">
          <form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); embed() }}>
            <Input aria-label={t('feedback.mediaDialog.url')} type="url" placeholder="https://" value={link}
              onChange={event => setLink(event.target.value)} />
            <Button type="submit" disabled={!validUrl}>{t('feedback.insertMenu.label')}</Button>
          </form>
        </TabsContent>
      </Tabs> : <div>{uploader}</div>}
    </DialogContent>
  </Dialog>
}
