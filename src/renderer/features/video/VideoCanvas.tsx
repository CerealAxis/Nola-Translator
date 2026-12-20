import type { ReactNode } from 'react'
import { Captions } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty'
import { useI18n } from '@/i18n'
import { videoText } from './video-text'

export function VideoCanvas({ dragging, loaded, children }: { dragging: boolean; loaded: boolean; children?: ReactNode }) {
  const { language } = useI18n()
  return <div className="video-canvas" data-dragging={dragging} data-loaded={loaded}>
    {!loaded && <EmptyState icon={Captions} label={videoText(language)('drop')} />}
    {children}
  </div>
}
