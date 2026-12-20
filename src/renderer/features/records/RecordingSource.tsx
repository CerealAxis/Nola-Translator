import type { ReactNode } from 'react'
import { FileAudio, FileUp } from 'lucide-react'
import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import '../video/video.css'

export function RecordingSource({ name, progress, dragging, formats, onSelect, children }: {
  name?: string
  progress?: ReactNode
  dragging?: boolean
  formats?: string
  onSelect: () => void
  children?: ReactNode
}) {
  const { t } = useI18n()
  return <div className="video-canvas recording-source" data-loaded="false" data-dragging={dragging}>
    {progress ? typeof progress === 'string' ? <ContentProgress label={progress} /> : progress :
      <EmptyState icon={FileAudio} label={name ?? t('recording.drop')} className="wrap-anywhere">
        <Button variant="secondary" tooltip={formats} onClick={onSelect}>
          <FileUp data-icon="inline-start" />{t(name ? 'recording.replace' : 'recording.select')}
        </Button>
      </EmptyState>}
    {children}
  </div>
}
