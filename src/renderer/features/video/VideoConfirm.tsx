import { useEffect, useRef, useState } from 'react'
import { useI18n } from '@/i18n'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

interface Confirmation {
  title: string
  detail: string
  action: string
  alternative?: string
  danger?: boolean
}

type Decision = boolean | 'alternative'

export function useVideoConfirm() {
  const { t } = useI18n()
  const [prompt, setPrompt] = useState<Confirmation>()
  const cancel = useRef<HTMLButtonElement>(null)
  const resolve = useRef<((decision: Decision) => void) | undefined>(undefined)
  const confirm = (question: Confirmation) => new Promise<Decision>(done => {
    if (resolve.current) return done(false)
    resolve.current = done
    setPrompt(question)
  })
  function decide(decision: Decision) {
    const done = resolve.current
    resolve.current = undefined
    setPrompt(undefined)
    done?.(decision)
  }
  useEffect(() => () => { resolve.current?.(false); resolve.current = undefined }, [])
  const confirmation = <AlertDialog open={!!prompt} onOpenChange={open => { if (!open) decide(false) }}>
    {prompt && <AlertDialogContent initialFocus={cancel}>
      <AlertDialogHeader className="min-w-0">
        <AlertDialogTitle className="wrap-anywhere">{prompt.title}</AlertDialogTitle>
        <AlertDialogDescription className="max-h-[50dvh] max-w-full overflow-auto whitespace-pre-line wrap-anywhere">{prompt.detail}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter className="flex-wrap">
        <AlertDialogCancel ref={cancel}>{t('common.cancel')}</AlertDialogCancel>
        {prompt.alternative && <Button variant="secondary" onClick={() => decide('alternative')}>{prompt.alternative}</Button>}
        <AlertDialogAction variant={prompt.danger ? 'danger' : 'default'} onClick={() => decide(true)}>{prompt.action}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>}
  </AlertDialog>
  return { confirm, confirmation }
}
