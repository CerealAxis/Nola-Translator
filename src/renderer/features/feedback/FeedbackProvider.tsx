import { createContext, lazy, Suspense, useContext, useEffect, useEffectEvent, useState } from 'react'
import type { ReactNode } from 'react'
import { notifyError, notifyInfo, notifySuccess } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import type { NolaAccountAction, NolaAccountApi, NolaAccountSnapshot } from '../../../shared/nola-account'

const FeedbackDialog = lazy(() => import('./FeedbackDialog'))

interface FeedbackContextValue {
  account: NolaAccountApi | undefined
  snapshot: NolaAccountSnapshot | undefined
  run: (action: NolaAccountAction) => void
  openFeedback: () => void
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null)

export function useAccountFeedback() {
  const context = useContext(FeedbackContext)
  if (!context) throw new Error('FeedbackProvider is required')
  return context
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const account = getBridge()?.nolaAccount
  const [snapshot, setSnapshot] = useState<NolaAccountSnapshot>()
  const [feedback, setFeedback] = useState<'unopened' | 'open' | 'closed'>('unopened')
  const profile = snapshot?.status === 'signed-in' ? snapshot.profile : undefined

  const receive = useEffectEvent((next: NolaAccountSnapshot) => {
    setSnapshot(next)
    if (next.status !== 'signed-in' || next.profile.email !== profile?.email) setFeedback('unopened')
    if (next.status === 'pending') notifyInfo(t('shellAccount.continueInBrowser'))
    if (next.status === 'signed-in') notifySuccess(t('shellAccount.signedIn'))
    if (next.status === 'expired') notifyError(t('shellAccount.expired'))
    if (next.status === 'failed') notifyError(t('shellAccount.failed'))
  })

  useEffect(() => {
    if (!account) return
    let reading = true
    const unsubscribe = account.onChanged(next => {
      reading = false
      receive(next)
    })
    void account.command('status').then(next => {
      if (reading) setSnapshot(next)
    }, () => {
      if (reading) receive({ status: 'failed' })
    })
    return () => { reading = false; unsubscribe() }
  }, [account])

  function run(action: NolaAccountAction) {
    void account?.command(action).catch(() => notifyError(t('shellAccount.failed')))
  }

  function openFeedback() {
    if (account && profile) {
      setFeedback('open')
      return
    }
    notifyInfo(t('feedback.signInRequired'), account && snapshot?.status !== 'pending' ? {
      action: { label: t('shellAccount.signIn'), onPress: () => run('sign-in') },
    } : {})
  }

  return (
    <FeedbackContext value={{ account, snapshot, run, openFeedback }}>
      {children}
      {account && profile && feedback !== 'unopened' && (
        <Suspense>
          <FeedbackDialog
            open={feedback === 'open'}
            onOpenChange={open => setFeedback(open ? 'open' : 'closed')}
            onPublished={() => setFeedback('unopened')}
            account={account}
            author={profile.name || profile.email || t('shellAccount.account')}
            authorEmail={profile.email}
            onSignIn={() => run('sign-in')}
          />
        </Suspense>
      )}
    </FeedbackContext>
  )
}
