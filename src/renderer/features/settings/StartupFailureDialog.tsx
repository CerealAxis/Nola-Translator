import { FileWarning, RotateCw } from 'lucide-react'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui'
import { useI18n } from '@/i18n'
import { openLogs } from '@/store'

export interface StartupFailureDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  timedOut: boolean
}

export function StartupFailureDialog({ isOpen, onOpenChange, timedOut }: StartupFailureDialogProps) {
  const { t } = useI18n()
  return <Dialog open={isOpen} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-md text-center">
      <DialogHeader className="justify-items-center">
        <FileWarning className="size-[var(--space-4)] text-muted-foreground" aria-hidden="true" />
        <DialogTitle>{t('startup.failedTitle')}</DialogTitle>
        <DialogDescription className="type-body text-muted-foreground">
          {t(timedOut ? 'startup.timedOut' : 'startup.engineFailed')}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter className="flex-wrap justify-center">
        <Button variant="default" size="sm" onClick={() => window.location.reload()}>
          <RotateCw aria-hidden="true" />{t('errors.pageCrashedAction')}
        </Button>
        <Button variant="bare" size="sm" onClick={() => onOpenChange(false)}>{t('startup.continue')}</Button>
        <Button variant="bare" size="sm" aria-label={t('settings.openLogs')}
          onClick={() => { void openLogs().catch(() => undefined) }}>{t('startup.logs')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
