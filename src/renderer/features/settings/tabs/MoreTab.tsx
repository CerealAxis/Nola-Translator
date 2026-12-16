import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { Check, ExternalLink, Github, LoaderCircle, RefreshCw } from 'lucide-react'

import type { AppUpdateCheckResult } from '@/bridge'
import { notifyError, notifyInfo, notifyRetryableFailure, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { useAccountFeedback } from '@/features/feedback/FeedbackProvider'
import { useI18n } from '@/i18n'
import { getLegalDocuments } from '@/lib/legal-documents'
import { ONBOARDING_PATH, useRoute } from '@/routes'
import { actions } from '@/store'
import { stores, useStore } from '@/store'
import { reportSettingsFailure } from '../settingsErrorChannel'
import { SettingGroup } from '../SettingsPage'
import { SettingsRow } from '../SettingsRow'
import { SubscriberAvatars } from '../SubscriberAvatars'
import { ThirdPartyNotices } from '../ThirdPartyNotices'
import { AppUpdateDialog } from '../AppUpdateNotice'
import packageInfo from '../../../../../package.json'
import nolaLogoUrl from '../../../../../assets/brand/nola-logo.svg'
import authorAvatarUrl from '../../../../../assets/brand/cerealaxis.png'
import shadcnLogoUrl from '../../../../../assets/brand/shadcn-ui.png'

const AUTHOR_URL = 'https://github.com/CerealAxis'
const PRICING_URL = 'https://www.nolax.org/pricing/'
const REPOSITORY_URL = 'https://github.com/CerealAxis/Nola-Translator'
const SHADCN_UI_URL = 'https://ui.shadcn.com/'
const COPIED_HOLD_MS = 1500

function isReleaseUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    const repo = new URL(REPOSITORY_URL)
    const path = url.pathname.slice(repo.pathname.length)
    return url.origin === repo.origin && !url.username && !url.password && url.pathname.startsWith(`${repo.pathname}/releases`) &&
      (path === '/releases' || path === '/releases/latest' || /^\/releases\/tag\/[^/]+\/?$/.test(path))
  } catch { return false }
}

export function MoreTab() {
  const { language, t } = useI18n()
  const { navigate } = useRoute()
  const { openFeedback } = useAccountFeedback()
  const updateChecking = useStore(stores.settings, state => state.appUpdateChecking)
  const sessionBusy = useStore(stores.session, state => ['starting', 'running', 'paused', 'stopping'].includes(state.status))
  const runtimeBusy = useStore(stores.settings, state => state.runtimeBusy)
  const [announcement, setAnnouncement] = useState<AppUpdateCheckResult | null>(null)
  const [announcementOpen, setAnnouncementOpen] = useState(false)
  const [announcementOpening, setAnnouncementOpening] = useState(false)

  async function checkUpdates() {
    const result = await actions.settings.checkForAppUpdate(true)
    if (!result || result.latestVersion === null) {
      notifyError(t('appUpdate.checkFailed'))
      return
    }
    if (result.updateAvailable) {
      const message = t('appUpdate.availableStatus', { version: result.latestVersion })
      const releaseUrl = result.releaseUrl
      notifyInfo(message, isReleaseUrl(releaseUrl) ? {
        action: { label: t('appUpdate.openRelease'), onPress: () => { void openAnnouncement(releaseUrl) } },
      } : {})
      return
    }
    notifySuccess(t('appUpdate.upToDateStatus', { version: result.latestVersion }), result.releaseUrl ? {
      action: { label: t('appUpdate.viewAnnouncement'), onPress: () => {
        setAnnouncement(result)
        setAnnouncementOpen(true)
      } },
    } : {})
  }

  async function openAnnouncement(url: string) {
    if (!isReleaseUrl(url)) { notifyError(t('appUpdate.openFailed')); return }
    setAnnouncementOpening(true)
    try {
      await actions.settings.openAppReleasePage(url)
      setAnnouncementOpen(false)
    } catch (error) {
      notifyRetryableFailure(t('appUpdate.openFailed'), {
        cause: error,
        description: t('appUpdate.openFailedDescription'),
        action: { label: t('appUpdate.copyReleaseLink'), onPress: () => { void copyReleaseUrl(url) } },
      })
    } finally {
      setAnnouncementOpening(false)
    }
  }

  async function copyReleaseUrl(url: string) {
    if (!isReleaseUrl(url)) return
    try {
      await navigator.clipboard.writeText(url)
      notifySuccess(t('common.copied'))
    } catch (error) {
      notifyError(t('notice.copy'), { cause: error })
    }
  }

  /**
   * The store records a failed command in its error field instead of rejecting, so the
   * field is cleared first and read afterwards: whatever it holds then is this failure.
   */
  async function openLogsDirectory() {
    actions.settings.clearSettingsError()
    await actions.settings.openLogs()
    const failure = stores.settings.getState().error
    if (failure === null) return
    reportSettingsFailure(t('settings.openLogsFailed'), failure)
  }

  return (
    <div className="settings-panel settings-more">
      <SettingGroup legend={t('onboarding.title')}>
        <SettingsRow label={t('more.initialSetup')} desc={t('onboarding.replayHint')}>
          <Button variant="secondary" size="sm" tooltip={sessionBusy ? t('runtime.busy') : undefined} disabled={sessionBusy || runtimeBusy}
            aria-label={t('onboarding.replay')} onClick={() => navigate(ONBOARDING_PATH)}>{t('more.reopen')}</Button>
        </SettingsRow>
      </SettingGroup>
      <SettingGroup legend={t('settings.groupAbout')}>
        <IdentityRow name={packageInfo.author} description={t('more.authorDescription')} image={authorAvatarUrl}
          action={<div className="settings-more__identity-actions">
            <ExternalAction href={AUTHOR_URL} label="GitHub" accessibleLabel={t('more.githubProfile')} icon={<Github aria-hidden="true" />} />
          </div>} />
        <IdentityRow name={packageInfo.productName} description={t('more.appVersion', { version: packageInfo.version })} image={nolaLogoUrl} isLogo
          action={<div className="settings-more__identity-actions">
            <ExternalAction href={REPOSITORY_URL} label={t('more.sourceCode')} icon={<Github aria-hidden="true" />} />
            <Button variant="secondary" size="sm" disabled={updateChecking} onClick={() => void checkUpdates()}>
              {updateChecking ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}{t('appUpdate.checkNow')}
            </Button>
          </div>} />
        <SettingsRow label={t('settings.thirdPartyNotices')} desc={t('settings.thirdPartyNoticesHint')} descriptionTooltip>
          <ThirdPartyNotices />
        </SettingsRow>
      </SettingGroup>

      <SettingGroup legend={t('settings.groupReport')}>
        <SettingsRow label={t('more.diagnostics')}><CopyDiagnostics /></SettingsRow>
        <SettingsRow label={t('more.logs')} desc={t('settings.openLogsHint')} descriptionTooltip>
          <Button variant="secondary" size="sm" aria-label={t('settings.openLogs')}
            onClick={() => { void openLogsDirectory() }}>{t('more.open')}</Button>
        </SettingsRow>
        <SettingsRow label={t('feedback.title')}>
          <Button variant="secondary" size="sm" aria-label={t('feedback.title')} onClick={openFeedback}>
            {t('more.open')}
          </Button>
        </SettingsRow>
      </SettingGroup>

      <SettingGroup legend={t('settings.groupLegal')}>
        {getLegalDocuments(language).map(({ key, href }) => {
          const name = t(`onboarding.${key}`)
          return (
            <SettingsRow key={key} label={name}>
              <ExternalAction href={href} label={t('more.open')} accessibleLabel={name} />
            </SettingsRow>
          )
        })}
      </SettingGroup>

      <SettingGroup legend={t('more.specialThanks')}>
        <IdentityRow name="shadcn/ui" description={t('more.uiThanks')} image={shadcnLogoUrl} isLogo
          action={<ExternalAction href={SHADCN_UI_URL} label={t('more.website')} accessibleLabel={t('more.uiWebsite')} />} />
      </SettingGroup>

      <SubscriberAvatars
        subscribeAction={<ExternalAction href={PRICING_URL} label={t('settings.desktopAppearance.subscribe')} />}
      />


      {announcement ? <AppUpdateDialog result={announcement} isOpen={announcementOpen} isCurrentVersion
        onOpenChange={setAnnouncementOpen} onOpenRelease={url => { void openAnnouncement(url) }} isOpening={announcementOpening} /> : null}
    </div>
  )
}

export interface IdentityRowProps {
  name: string
  description: string
  image?: string
  fallback?: ReactNode
  isLogo?: boolean
  action: ReactNode
}

function IdentityRow({ name, description, image, fallback, isLogo, action }: IdentityRowProps) {
  return (
    <div className="settings-more__identity">
      <Avatar className={['settings-more__avatar size-12', isLogo && 'settings-more__avatar--logo'].filter(Boolean).join(' ')}>
        {image ? <AvatarImage src={image} alt={name} /> : null}
        <AvatarFallback>{fallback ?? name.slice(0, 1)}</AvatarFallback>
      </Avatar>
      <div className="settings-more__identity-copy">
        <p className="settings-more__name">{name}</p>
        <p className="settings-more__description">{description}</p>
      </div>
      {action}
    </div>
  )
}

export interface ExternalActionProps { href: string; label: string; accessibleLabel?: string; icon?: ReactNode }

function ExternalAction({ href, label, accessibleLabel, icon }: ExternalActionProps) {
  // Electron opens HTTPS links in the default browser through setWindowOpenHandler.
  // Keep external actions as anchors while reusing the shared outlined button appearance.
  return (
    <Button nativeButton={false} role="link" variant="secondary" size="sm" className="settings-more__link no-underline"
      aria-label={accessibleLabel} render={<a href={href} target="_blank" rel="noreferrer" />}>
      {icon}{label}<ExternalLink aria-hidden="true" />
    </Button>
  )
}

function CopyDiagnostics() {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_HOLD_MS)
    return () => clearTimeout(timer)
  }, [copied])

  async function copy() {
    setPending(true)
    try {
      await actions.settings.copyDiagnostics()
      setCopied(true)
    } catch (error) {
      console.error('[diagnostics]', error)
      notifyError(t('errors.copyDiagnosticsFailed'), { cause: error })
    } finally { setPending(false) }
  }

  return (
    <Button variant="secondary" size="sm" disabled={pending} aria-label={copied ? t('common.copied') : t('settings.copyDiagnostics')}
      onClick={() => void copy()}>
      {pending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : copied ? <Check aria-hidden="true" /> : null}
      {copied ? t('common.copied') : t('more.copy')}
    </Button>
  )
}
