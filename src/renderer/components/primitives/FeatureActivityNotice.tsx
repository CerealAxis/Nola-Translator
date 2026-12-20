import { useEffect, useState } from 'react'
import { getBridge } from '@/store'
import { useI18n } from '@/i18n'
import type { ActiveFeature } from '../../../shared/feature-activity'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { notifyError } from './notify'

/** Independent consumers share gateway capabilities without stopping another feature. */
export async function requestFeatureStart<T>(action: () => Promise<T>, _feature?: ActiveFeature): Promise<T> {
  return action()
}

export function FeatureActivityNotice() {
  const { t } = useI18n()
  const [quit, setQuit] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => getBridge()?.onQuitRequested?.(() => setQuit(true)), [])
  const confirm = async () => {
    setBusy(true)
    try {
      await getBridge()?.confirmQuit?.(); setQuit(false)
    } catch (error) { console.error('[feature-activity]', error); if (quit) notifyError(t('notice.quit'), { cause: error }) }
    finally { setBusy(false) }
  }
  return <Dialog open={quit} onOpenChange={open => { if (!open && !busy) setQuit(false) }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t('gateway.quitTitle')}</DialogTitle>
        <DialogDescription>{t('gateway.quitDescription')}</DialogDescription></DialogHeader>
      <DialogFooter><Button variant="secondary" disabled={busy} onClick={() => setQuit(false)}>{t('common.cancel')}</Button>
        <Button disabled={busy} onClick={() => void confirm()}>{t('gateway.quit')}</Button></DialogFooter>
    </DialogContent>
  </Dialog>
}
