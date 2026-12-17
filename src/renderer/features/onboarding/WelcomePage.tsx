import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import type { NolaAccountSnapshot } from '../../../shared/nola-account'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { useI18n } from '@/i18n'
import { getLegalDocuments } from '@/lib/legal-documents'
import { getBridge } from '@/store'
import nolaLogoUrl from '../../../../assets/brand/nola-logo.svg'

function SoundMark() {
  const wave = [2, 4, 2, 6, 12, 7, 4, 10, 22, 30, 16, 8, 13, 24, 11, 5, 3, 6, 3]
  return <div className="nola-welcome__mark" aria-hidden="true">
    <svg viewBox="0 0 252 60" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
      {wave.map((height, i) => <path key={i} opacity={(i + 2) / wave.length}
        d={`M${3 + i * 4.5} ${30 - height / 2}v${height} M${249 - i * 4.5} ${30 - height / 2}v${height}`} />)}
    </svg>
    <img src={nolaLogoUrl} alt="" />
  </div>
}

export function WelcomePage({ onContinue }: { onContinue: () => void }) {
  const { language, t } = useI18n()
  const account = getBridge()?.nolaAccount
  const [accountState, setAccountState] = useState<NolaAccountSnapshot>()
  const status = accountState?.status
  const [command, setCommand] = useState<'sign-in' | 'cancel'>()
  const heading = useRef<HTMLHeadingElement>(null)
  const pending = status === 'pending' || command === 'sign-in'
  const signedIn = accountState?.status === 'signed-in'

  const receive = useEffectEvent((snapshot: NolaAccountSnapshot) => {
    setAccountState(snapshot)
    if (snapshot.status === 'signed-in' && pending) onContinue()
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
      if (reading) setAccountState(snapshot)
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
      setAccountState(result)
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
      setAccountState(await account.command('cancel'))
    } catch {
      notifyError(t('shellAccount.failed'))
    } finally {
      setCommand(undefined)
    }
  }

  const links = new Map(getLegalDocuments(language).map(({ key, href }) => [
    `{${key}}`,
    <a key={key} href={href} target="_blank" rel="noreferrer">{t(`onboarding.${key}`)}</a>,
  ]))

  return <Card className="nola-welcome">
    <CardHeader className="nola-onboarding__heading">
      <SoundMark />
      <h1 id="nola-onboarding-heading" className="type-h4" tabIndex={-1} ref={heading}>{t('onboarding.welcomeTitle')}</h1>
      {signedIn && <p className="type-muted text-muted-foreground wrap-anywhere">
        {accountState.profile.name || accountState.profile.email || t('onboarding.signedIn')}
      </p>}
    </CardHeader>
    <CardContent className="nola-welcome__body">
      <div className="nola-welcome__actions">
        <Button type="button" disabled={pending || Boolean(account && !status)} onClick={() => void authorize()}>
          {pending && <Spinner data-icon="inline-start" />}
          <span role="status">{t(pending ? 'onboarding.waitForBrowser' : signedIn ? 'onboarding.continue' : 'onboarding.browserLogin')}</span>
          {!pending && (signedIn ? <ArrowRight data-icon="inline-end" /> : <ArrowUpRight data-icon="inline-end" />)}
        </Button>
        {!signedIn && <Button type="button" variant="secondary" disabled={command !== undefined}
          onClick={pending ? () => void cancel() : onContinue}>
          {t(pending ? 'onboarding.cancelLogin' : 'onboarding.skipLogin')}
        </Button>}
      </div>
      {!signedIn && <p className="nola-welcome__legal type-muted">
        {t('onboarding.legal').split(/(\{terms\}|\{privacy\}|\{billing\}|\{acceptableUse\})/).map(part => links.get(part) ?? part)}
      </p>}
    </CardContent>
  </Card>
}
