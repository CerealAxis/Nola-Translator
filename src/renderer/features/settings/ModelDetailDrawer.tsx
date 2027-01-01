import { Drawer } from '@base-ui/react/drawer'
import { GripHorizontal, X } from 'lucide-react'
import { useId, useState } from 'react'
import type { HubModelSummary } from '@/bridge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DialogHeader, DialogFooter } from '@/components/ui/dialog'
import { useIsMobile } from '@/hooks/use-mobile'
import { useI18n } from '@/i18n'
import { formatBytes } from '../models/ModelCard'

export interface HubHit { summary: HubModelSummary; kind: 'quant' }

function repoName(repo: string) { return repo.slice(repo.indexOf('/') + 1) }

export function DetailDrawer({ hit, description, onClose, onInstall }: {
  hit: HubHit | null; description: string; onClose: () => void; onInstall: (hit: HubHit) => void
}) {
  const { t } = useI18n()
  const bottom = useIsMobile()
  const [closing, setClosing] = useState(false)
  const [snapPoint, setSnapPoint] = useState(MODEL_DRAWER_SNAP_POINTS[1])
  const detailsId = useId()
  const expanded = snapPoint === MODEL_DRAWER_SNAP_POINTS[1]
  const summary = hit?.summary
  return <Drawer.Root
    open={hit !== null && !closing}
    swipeDirection={bottom ? 'down' : 'left'}
    snapPoints={bottom ? MODEL_DRAWER_SNAP_POINTS : undefined}
    snapPoint={bottom ? snapPoint : undefined}
    onSnapPointChange={point => { if (typeof point === 'number') setSnapPoint(point) }}
    onOpenChange={open => { if (!open) setClosing(true) }}
    onOpenChangeComplete={open => {
      if (open || !closing) return
      onClose()
      setSnapPoint(MODEL_DRAWER_SNAP_POINTS[1])
      setClosing(false)
    }}
  >
    <Drawer.Portal>
      <Drawer.Backdrop data-slot="prism-drawer-backdrop" className="fixed inset-0 z-overlay bg-nola-ui-backdrop" />
      <Drawer.Viewport className="prism-drawer-viewport">
      <Drawer.Popup data-prism-drawer="" className="model-detail-drawer nola-dialog-content z-overlay" render={<Card data-slot="dialog-content" />}>
        {bottom && <Button type="button" className="prism-drawer-grip" variant="bare" size="icon-xs"
          tooltip={t('models.details')} aria-label={t('models.details')} aria-expanded={expanded} aria-controls={detailsId}
          onClick={() => setSnapPoint(MODEL_DRAWER_SNAP_POINTS[expanded ? 0 : 1])}
        ><GripHorizontal aria-hidden="true" /></Button>}
        <DialogHeader>
          <Drawer.Title data-slot="dialog-title" render={<h4 />}>{summary ? repoName(summary.repo) : t('models.details')}</Drawer.Title>
        </DialogHeader>
        <Drawer.Close aria-label={t('common.close')} render={<Button variant="secondary" size="icon" className="nola-dialog-close" />}>
          <X aria-hidden="true" />
        </Drawer.Close>
        <Drawer.Content id={detailsId} className="nola-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
          {summary ? <>
            <p className="type-body text-muted">{description || t('models.noDescription')}</p>
            {summary.author ? <Row label={t('models.author')} value={summary.author} /> : null}
            {summary.pipelineTag ? <Row label={t('models.taskType')} value={summary.pipelineTag} /> : null}
            {summary.libraryName ? <Row label={t('models.loader')} value={summary.libraryName} /> : null}
            {summary.downloadBytes !== undefined ? <Row label={t('models.size')} value={formatBytes(summary.downloadBytes)} /> : null}
            <Row label={t('models.fileCount')} value={String(summary.fileCount)} />
            <a className="text-primary underline" href={`https://huggingface.co/${summary.repo}`} target="_blank" rel="noreferrer">
              {t('models.viewOnHub')}
            </a>
          </> : null}
        </Drawer.Content>
        <DialogFooter>{hit ? <Button variant="default" onClick={() => onInstall(hit)}>
          {t('models.install')}
        </Button> : null}</DialogFooter>
      </Drawer.Popup>
      </Drawer.Viewport>
    </Drawer.Portal>
  </Drawer.Root>
}

const MODEL_DRAWER_SNAP_POINTS = [0.55, 0.9]

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex items-baseline justify-between gap-4 border-b border-separator pb-2">
    <span className="type-muted text-muted">{label}</span>
    <span className="type-body font-semibold text-foreground tabular">{value}</span>
  </div>
}
