import { useEffect, useRef, useState } from 'react'

import type { ModelDownloadSource, ResourceRecord } from '@/bridge'
import { Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { downloadSourceFor, downloadSourcesFor } from '../../../shared/model-download-sources'
import { DownloadSourceTabs } from './DownloadSourceTabs'

export interface DownloadSourceDialogProps {
  record: Pick<ResourceRecord, 'resourceId' | 'name'> | null
  onClose: () => void
  onSelect: (source?: ModelDownloadSource) => void
}

export function DownloadSourceDialog({ record, onClose, onSelect }: DownloadSourceDialogProps) {
  const { t } = useI18n()
  const popupRef = useRef<HTMLDivElement>(null)
  const [selectedSource, setSelectedSource] = useState<ModelDownloadSource | 'auto'>('auto')
  const options = record ? downloadSourcesFor(record.resourceId) : []
  const activeSource = record && selectedSource !== 'auto' ? downloadSourceFor(record.resourceId, selectedSource) : undefined

  useEffect(() => {
    setSelectedSource('auto')
  }, [record?.resourceId])

  if (!record) return null
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
        <DialogContent
          ref={popupRef}
          initialFocus={popupRef}
          className="models-source-dialog modal__dialog"
        >
          <DialogCloseButton aria-label={t('common.close')} />
          <DialogHeader className="models-source-dialog__header">
            <DialogTitle className="modal__heading">
              {t('models.downloadSources.title')}
            </DialogTitle>
            <DialogDescription>{record.name}</DialogDescription>
          </DialogHeader>
          <div className="modal__body models-source-dialog__body">
            <DownloadSourceTabs
              options={options}
              value={activeSource ?? 'auto'}
              onValueChange={setSelectedSource}
              ariaLabel={t('models.downloadSources.title')}
              getLabel={option => t(option.labelKey)}
            />
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
            <Button onClick={() => onSelect(activeSource)}>{t('models.retry')}</Button>
          </DialogFooter>
        </DialogContent>
    </Dialog>
  )
}
