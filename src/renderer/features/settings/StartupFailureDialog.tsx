import { RotateCw } from 'lucide-react'
import { useRef } from 'react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { openLogs } from '@/store'

export interface StartupFailureDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  timedOut: boolean
}

export function StartupFailureDialog({ isOpen, onOpenChange, timedOut }: StartupFailureDialogProps) {
  const { t } = useI18n()
  const continueButton = useRef<HTMLButtonElement>(null)
  return <AlertDialog open={isOpen} onOpenChange={onOpenChange}>
    <AlertDialogContent initialFocus={continueButton}>
      <AlertDialogHeader>
        <AlertDialogTitle>{t('startup.failedTitle')}</AlertDialogTitle>
        <AlertDialogDescription>
          {t(timedOut ? 'startup.timedOut' : 'startup.engineFailed')}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <Button variant="bare" aria-label={t('settings.openLogs')}
          onClick={() => { void openLogs().catch(() => undefined) }}>{t('startup.logs')}</Button>
        <AlertDialogCancel ref={continueButton}>{t('startup.continue')}</AlertDialogCancel>
        <AlertDialogAction onClick={() => window.location.reload()}>
          <RotateCw data-icon="inline-start" aria-hidden="true" />{t('errors.pageCrashedAction')}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}
