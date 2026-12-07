import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ArrowRight, ExternalLink } from 'lucide-react'
import type { NolaAccountSnapshot } from '../../../shared/nola-account'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { OnboardingBackdrop } from './OnboardingBackdrop'

export function WelcomePage({ onContinue }: { onContinue: () => void }) {
  const { language, t } = useI18n()
  const account = getBridge()?.nolaAccount
  const [status, setStatus] = useState<NolaAccountSnapshot['status']>()
  const [command, setCommand] = useState<'sign-in' | 'cancel'>()
  const heading = useRef<HTMLHeadingElement>(null)
  const pending = status === 'pending' || command === 'sign-in'
  const signedIn = status === 'signed-in'

  const receive = useEffectEvent((snapshot: NolaAccountSnapshot) => {
    setStatus(snapshot.status)
    if (snapshot.status === 'signed-in') onContinue()
    if (snapshot.status === 'expired') notifyError(t('shellAccount.expired'))
    if (snapshot.status === 'failed') notifyError(t('shellAccount.failed'))
  })

  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    if (!account) return
    let reading = true
    const unsubscribe = account.onChanged(snapshot => {
      reading = false
      receive(snapshot)
    })
    void account.command('status').then(snapshot => {
      if (reading) setStatus(snapshot.status)
    }, () => {
      if (reading) receive({ status: 'failed' })
    })
    return () => { reading = false; unsubscribe() }
  }, [account])

  async function authorize() {
    if (signedIn) {
      onContinue()
      return
    }
    if (!account) {
      notifyError(t('onboarding.desktopLogin'))
      return
    }
    setCommand('sign-in')
    try {
      const result = await account.command('sign-in')
      if (result.status === 'signed-in') onContinue()
    } catch {
      notifyError(t('shellAccount.failed'))
    } finally {
      setCommand(undefined)
    }
  }

  async function cancel() {
    if (!account) return
    setCommand('cancel')
    try {
      await account.command('cancel')
    } catch {
      notifyError(t('shellAccount.failed'))
    } finally {
      setCommand(undefined)
    }
  }

  const legalRoot = `https://docs.nolax.org/${language}/legal`
  const links = {
    '{terms}': <a key="terms" href={`${legalRoot}/user-agreement`} target="_blank" rel="noreferrer">{t('onboarding.terms')}</a>,
    '{privacy}': <a key="privacy" href={`${legalRoot}/privacy-policy`} target="_blank" rel="noreferrer">{t('onboarding.privacy')}</a>,
    '{billing}': <a key="billing" href={`${legalRoot}/billing`} target="_blank" rel="noreferrer">{t('onboarding.billing')}</a>,
    '{acceptableUse}': <a key="acceptableUse" href={`${legalRoot}/acceptable-use`} target="_blank" rel="noreferrer">{t('onboarding.acceptableUse')}</a>,
  }

  return <main className="nola-welcome" aria-labelledby="nola-welcome-heading">
    <OnboardingBackdrop />
    <div className="nola-welcome__scroll nola-scrollbar">
      <Card className="nola-welcome__card">
        <CardHeader className="nola-onboarding__heading">
          <h1 id="nola-welcome-heading" className="type-h3" tabIndex={-1} ref={heading}>{t('onboarding.welcomeTitle')}</h1>
          <p className="type-body text-muted-foreground">{t(signedIn ? 'onboarding.signedIn' : 'onboarding.welcomeIntro')}</p>
        </CardHeader>
        <CardContent className="nola-welcome__body">
          <div className="nola-welcome__actions">
            <Button type="button" size="sm" disabled={pending || Boolean(account && !status)} onClick={() => void authorize()}>
              {pending && <Spinner data-icon="inline-start" />}
              <span role="status">{t(pending ? 'onboarding.waitForBrowser' : signedIn ? 'onboarding.continue' : 'onboarding.browserLogin')}</span>
              {!pending && (signedIn ? <ArrowRight data-icon="inline-end" /> : <ExternalLink data-icon="inline-end" />)}
            </Button>
            <Button type="button" size="sm" variant="secondary" disabled={command !== undefined}
              onClick={pending ? () => void cancel() : onContinue}>
              {t(pending ? 'onboarding.cancelLogin' : 'onboarding.skipLogin')}
            </Button>
          </div>
          <p className="nola-welcome__legal type-muted">
            {t('onboarding.legal').split(/(\{terms\}|\{privacy\}|\{billing\}|\{acceptableUse\})/).map(part => links[part as keyof typeof links] ?? part)}
          </p>
        </CardContent>
      </Card>
    </div>
  </main>
}
