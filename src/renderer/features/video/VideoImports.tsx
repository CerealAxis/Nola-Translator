import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogCloseButton } from '@/components/ui/dialog'
import { ChoiceField } from '@/components/primitives/ChoiceField'
import { subtitleEncodings } from '../../../shared/video-subtitles'
import type { ProjectControls } from './useVideoProject'
import { videoText } from './video-text'

export function VideoImports({ controls }: { controls: ProjectControls }) {
  const { subtitleImport, setSubtitleImport, inspectSubtitle, acceptSubtitle, report } = controls
  const { language, t } = useI18n()
  const l = videoText(language)
  if (!subtitleImport) return null
  const { name, bytes, doc } = subtitleImport
  const locked = doc?.cues.filter(row => row.protected).length
  const close = () => setSubtitleImport(undefined)
  return <Dialog open onOpenChange={value => { if (!value) close() }}>
    <DialogContent size="wide" className="video-job-dialog">
      <DialogHeader><DialogTitle>{l('inspect')}</DialogTitle><DialogCloseButton /></DialogHeader>
      <CardContent className="flex min-h-0 flex-col gap-3 overflow-auto">
        <span className="truncate" title={name}>{name}</span>
        <ChoiceField id="subtitle-encoding" label={l('encoding')} value={doc?.encoding ?? ''}
          items={subtitleEncodings.map(value => ({ value, label: value.toUpperCase() }))}
          onChange={encoding => { void inspectSubtitle(name, bytes, encoding) }} />
        {doc && <p className="type-muted">{doc.format.toUpperCase()} · {doc.cues.length} · {doc.cues[0]?.source.slice(0, 160)}</p>}
        {!!locked && <span>{l('protect')} · {locked}</span>}
      </CardContent>
      <DialogFooter>
        <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button>
        <Button disabled={!doc?.cues.length} onClick={() => { if (doc) void acceptSubtitle(name, doc).catch(report) }}>{l('load')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
