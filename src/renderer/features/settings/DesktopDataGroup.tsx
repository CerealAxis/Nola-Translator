import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createLucideIcon, LoaderCircle, RefreshCw } from 'lucide-react'
import { getBridge, updateSettings } from '@/store'
import { useI18n } from '@/i18n'
import { normalizeThrownError } from '../../../shared/ipc-error'
import { SUPPORT_ERROR_CATALOG } from '../../../shared/error-catalog'
import {
  cacheLimitsGb, cacheRetentionDays, desktopDataKinds, logRetentionLaunches,
  type DesktopDataKind, type DesktopDataSnapshot, type StoragePolicy,
} from '../../../shared/desktop-data'
import { Button } from '@/components/ui/button'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogCloseButton } from '@/components/ui/dialog'
import { SettingGroup, SettingSelect, SettingSwitch, type SettingsPanelProps } from './SettingsPage'
import { SettingsRow } from './SettingsRow'
import { formatBytes } from '../models/ModelCard'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { reportSettingsFailure } from './settingsErrorChannel'
import { modelManagementPath, settingsPath } from '@/routes'

const chartColors: Record<DesktopDataKind, string> = {
  models: 'bg-chart-1',
  content: 'bg-chart-2',
  audio: 'bg-chart-3',
  cache: 'bg-chart-4',
  logs: 'bg-chart-5',
  configuration: 'bg-muted-foreground',
  credentials: 'bg-input',
  runtime: 'bg-border',
}
const detailKinds = new Set<DesktopDataKind>(['configuration', 'credentials', 'runtime'])

const Broom = createLucideIcon('broom', [
  ['path', { d: 'm13 11 8-8M11 9l4 4-4 8-8-8zM7 11l6 6m-8-2 3-3m1 7 3-3', key: 'broom' }],
])

export function DesktopDataGroup({ settings, location, migrationPending }: SettingsPanelProps & {
  location: (activeRoot?: string) => ReactNode
  migrationPending: boolean
}) {
  const { t } = useI18n()
  const api = getBridge()?.desktopData
  const [snapshot, setSnapshot] = useState<DesktopDataSnapshot>()
  const [mode, setMode] = useState<'backup' | 'restore'>()
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(true)
  const [showDetails, setShowDetails] = useState(false)
  const [cleanup, setCleanup] = useState<'cache' | 'logs'>()
  const [draftPolicy, setDraftPolicy] = useState<StoragePolicy>()
  const notifiedResult = useRef<string | undefined>(undefined)
  const legendId = useId()
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [audio, setAudio] = useState(true)
  const [models, setModels] = useState(false)
  const [keys, setKeys] = useState(false)
  const [password, setPassword] = useState('')
  const errorText = (cause: unknown) => {
    const normalized = normalizeThrownError(cause instanceof Error ? { message: cause.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') } : cause)
    return normalized.supportCode && normalized.supportCode !== 'ERR-999' ? t(SUPPORT_ERROR_CATALOG[normalized.supportCode as keyof typeof SUPPORT_ERROR_CATALOG].messageKey) : t('desktopData.failed')
  }
  useEffect(() => {
    let mounted = true
    if (api) void api.snapshot().then(value => {
      if (!mounted) return
      setSnapshot(value)
      if (value.lastResult?.state === 'failed' && notifiedResult.current !== value.lastResult.at) {
        notifiedResult.current = value.lastResult.at
        const cause = new Error(value.lastResult.error)
        notifyError(errorText(cause), { cause })
      }
    }).catch(cause => {
      if (mounted) notifyError(t('desktopData.usageFailed'), {
        cause,
        action: { label: t('common.retry'), onPress: () => setLoadAttempt(value => value + 1) },
      })
    }).finally(() => { if (mounted) setRefreshing(false) })
    return () => { mounted = false }
  }, [api, loadAttempt, t])
  if (!api) return location()
  const refreshUsage = () => {
    setRefreshing(true)
    setLoadAttempt(value => value + 1)
  }
  const run = async () => {
    if (!mode || busy) return
    setBusy(true)
    try {
      const scheduled = mode === 'backup' ? await api.backup({ audio, models, ...(keys ? { password } : {}) }) : await api.restore(password || undefined)
      if (!scheduled) setBusy(false)
    } catch (cause) {
      setBusy(false)
      notifyError(errorText(cause), { cause, action: { label: t('common.retry'), onPress: () => { void run() } } })
    }
  }
  const open = (next: 'backup' | 'restore') => { setPassword(''); setMode(next) }
  const result = snapshot?.lastResult
  const categories = desktopDataKinds.map(kind => ({ kind, bytes: snapshot?.usage[kind] ?? 0 }))
    .sort((a, b) => b.bytes - a.bytes)
  const total = categories.reduce((sum, item) => sum + item.bytes, 0)
  const visible = categories.filter(item => showDetails || item.bytes > 0 && !detailKinds.has(item.kind))
  const policy = draftPolicy ?? settings.storagePolicy
  const clear = async () => {
    if (!cleanup || busy || migrationPending) return
    setBusy(true)
    try {
      const bytes = cleanup === 'cache' ? await api.clearCache() : await api.clearLogs()
      setCleanup(undefined)
      notifySuccess(t(bytes > 0 ? 'desktopData.cleanupDone' : 'desktopData.nothingCleared', {
        size: formatBytes(bytes),
      }))
    } catch (cause) {
      notifyError(errorText(cause), { cause })
    } finally {
      setBusy(false)
      refreshUsage()
    }
  }
  const savePolicy = async () => {
    setBusy(true)
    try {
      await updateSettings({ storagePolicy: policy })
      setDraftPolicy(undefined)
      notifySuccess(t('desktopData.policySaved'))
    } catch (cause) {
      reportSettingsFailure(errorText(cause), cause)
    } finally { setBusy(false) }
  }
  return <>
    <SettingGroup id="desktop-data-usage" legend={t('desktopData.overview')} headingAction={
      <Button variant="secondary" size="sm" disabled={refreshing || busy}
        onClick={refreshUsage}>
        <RefreshCw aria-hidden="true" className={refreshing ? 'motion-safe:animate-spin' : undefined} />
        {t('desktopData.refresh')}
      </Button>
    }>
      <div className="flex min-w-0 flex-col gap-[var(--section-heading-gap)] pb-[var(--label-gap)]"
        aria-busy={refreshing}>
        {!snapshot && <p className="type-muted" role="status">
          {t(refreshing ? 'desktopData.checking' : 'modelsSettingsUi.storageValueUnavailable')}
        </p>}
        <div aria-hidden="true" className="flex h-4 overflow-hidden rounded-md bg-muted">
          {categories.filter(item => item.bytes > 0).map(({ kind, bytes }) => (
            <div key={kind} className={`min-w-0 basis-0 ${chartColors[kind]}`} style={{ flexGrow: bytes }}
              title={`${t(`desktopData.${kind}`)} · ${formatBytes(bytes)}`} />
          ))}
        </div>
        {snapshot && <div>
          <dl id={legendId} className="grid w-full min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-x-[var(--panel-gap)] gap-y-[var(--description-gap)]">
            <div className="flex min-w-0 items-baseline justify-between gap-[var(--label-gap)] type-body font-semibold">
              <dt className="min-w-0 wrap-break-word">{t('desktopData.totalUsage')}</dt>
              <dd className="shrink-0 tabular-nums">{formatBytes(total)}</dd>
            </div>
            {visible.map(({ kind, bytes }) => <div key={kind}
              className="flex min-w-0 items-baseline justify-between gap-[var(--label-gap)] type-body">
              <dt className="flex min-w-0 items-baseline gap-[var(--label-gap)]">
                <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${chartColors[kind]}`} />
                <span className="min-w-0 wrap-break-word">{t(`desktopData.${kind}`)}</span>
              </dt>
              <dd className="shrink-0 text-muted-foreground tabular-nums">{formatBytes(bytes)}</dd>
            </div>)}
          </dl>
          <Button variant="link" size="sm" className="px-0" aria-expanded={showDetails} aria-controls={legendId}
            onClick={() => setShowDetails(value => !value)}>
            {t(showDetails ? 'desktopData.hideDetails' : 'desktopData.showDetails')}
          </Button>
        </div>}
      </div>
    </SettingGroup>
    {location(snapshot?.root)}
    <SettingGroup legend={t('desktopData.manage')}>
      <SettingsRow label={t('desktopData.models')}>
        <Button variant="secondary" size="sm" render={<a href={modelManagementPath()} />} nativeButton={false}>
          {t('desktopData.manageModels')}
        </Button>
        <Button variant="secondary" size="sm" render={<a href={settingsPath('engine')} />} nativeButton={false}>
          {t('desktopData.manageRuntimes')}
        </Button>
      </SettingsRow>
      <SettingsRow label={t('settings.keepAudio')} desc={t('settings.keepAudioHint')} descriptionTooltip>
        <SettingSwitch isSelected={settings.recording?.keepAudio ?? true} ariaLabel={t('settings.keepAudio')}
          onChange={keepAudio => { void updateSettings({ recording: { keepAudio } }).catch(() => undefined) }} />
      </SettingsRow>
      {(['cache', 'logs'] as const).map(kind => {
        const label = t(kind === 'cache' ? 'desktopData.clearCache' : 'desktopData.clearLogs')
        return <SettingsRow key={kind}
          label={t(kind === 'cache' ? 'desktopData.cache' : 'desktopData.historyLogs')}>
          <span className="type-body tabular-nums">
            {snapshot?.clearable ? formatBytes(snapshot.clearable[kind]) : '—'}
          </span>
          <Button variant="bare" size="icon-sm" aria-label={label} tooltip={label} aria-haspopup="dialog"
            disabled={busy || refreshing || migrationPending || !snapshot?.clearable?.[kind]}
            onClick={() => setCleanup(kind)}>
            <Broom aria-hidden="true" />
          </Button>
        </SettingsRow>
      })}
    </SettingGroup>
    <SettingGroup legend={t('desktopData.retention')}>
      <SettingsRow label={t('desktopData.cacheAge')} desc={t('desktopData.cacheAgeHint')} descriptionTooltip>
        <SettingSelect value={String(policy.cacheDays)} ariaLabel={t('desktopData.cacheAge')}
          isDisabled={busy} options={cacheRetentionDays.map(value => ({
            value: String(value),
            label: value === 0 ? t('desktopData.everyLaunch') : value < 0 ? t('desktopData.noLimit')
              : t('desktopData.days', { count: value }),
          }))} onChange={value => setDraftPolicy({ ...policy, cacheDays: Number(value) as StoragePolicy['cacheDays'] })} />
      </SettingsRow>
      <SettingsRow label={t('desktopData.cacheLimit')} desc={t('desktopData.cacheLimitHint')} descriptionTooltip>
        <SettingSelect value={String(policy.cacheLimitGb)} ariaLabel={t('desktopData.cacheLimit')}
          isDisabled={busy} options={cacheLimitsGb.map(value => ({
            value: String(value), label: value ? formatBytes(value * 1024 ** 3) : t('desktopData.noLimit'),
          }))} onChange={value => setDraftPolicy({ ...policy, cacheLimitGb: Number(value) as StoragePolicy['cacheLimitGb'] })} />
      </SettingsRow>
      <SettingsRow label={t('desktopData.logRetention')} desc={t('desktopData.logRetentionHint')} descriptionTooltip>
        <SettingSelect value={String(policy.logLaunches)} ariaLabel={t('desktopData.logRetention')}
          isDisabled={busy} options={logRetentionLaunches.map(value => ({
            value: String(value), label: value ? t('desktopData.launches', { count: value }) : t('desktopData.currentLaunch'),
          }))} onChange={value => setDraftPolicy({ ...policy, logLaunches: Number(value) as StoragePolicy['logLaunches'] })} />
      </SettingsRow>
      {draftPolicy && <div className="flex flex-wrap items-center justify-end gap-[var(--label-gap)] pt-[var(--label-gap)]">
        <span className="type-muted me-auto">{t('desktopData.policyHint')}</span>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => setDraftPolicy(undefined)}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void savePolicy()}>{t('desktopData.savePolicy')}</Button>
      </div>}
    </SettingGroup>
    <AlertDialog open={!!cleanup} onOpenChange={open => { if (!open && !busy) setCleanup(undefined) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(cleanup === 'logs' ? 'desktopData.clearLogs' : 'desktopData.clearCache')}</AlertDialogTitle>
          <AlertDialogDescription>{t(cleanup === 'logs' ? 'desktopData.clearLogsHint' : 'desktopData.clearCacheHint', {
            size: formatBytes(cleanup ? snapshot?.clearable?.[cleanup] ?? 0 : 0),
          })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
          <Button variant="danger" disabled={busy} onClick={() => void clear()}>
            {busy && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
            {t(cleanup === 'cache' ? 'desktopData.clearCache' : 'desktopData.clearLogs')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <SettingGroup id="desktop-data-backup" legend={t('desktopData.title')}>
      <SettingsRow label={t('desktopData.backup')}><Button variant="secondary" size="sm" disabled={busy} onClick={() => open('backup')}>{t('desktopData.backup')}</Button></SettingsRow>
      <SettingsRow label={t('desktopData.restore')}><Button variant="secondary" size="sm" disabled={busy} onClick={() => open('restore')}>{t('desktopData.restore')}</Button></SettingsRow>
      {result?.state === 'completed' && <div className="px-4 pb-4 break-words" role="status">
        {t(result.action === 'backup' ? 'desktopData.backupDone' : 'desktopData.restoreDone')}
        {result.path && <p className="type-muted">{result.path}</p>}
      </div>}
    </SettingGroup>
    <Dialog open={!!mode} onOpenChange={value => { if (!value && !busy) { setMode(undefined); setPassword('') } }}>
      <DialogContent><DialogHeader>
        <DialogTitle>{t(mode === 'restore' ? 'desktopData.restore' : 'desktopData.backup')}</DialogTitle>
        <DialogDescription>{t(mode === 'restore' ? 'desktopData.restoreHint' : 'desktopData.backupHint')}</DialogDescription>
        <DialogCloseButton disabled={busy} />
      </DialogHeader><CardContent className="flex flex-col gap-[var(--field-gap)]">
        {mode === 'backup' && <>
          <SettingsRow label={t('desktopData.audio')}><SettingSwitch ariaLabel={t('desktopData.audio')} isSelected={audio} onChange={setAudio} /></SettingsRow>
          <SettingsRow label={t('desktopData.models')}><SettingSwitch ariaLabel={t('desktopData.models')} isSelected={models} onChange={setModels} /></SettingsRow>
          <SettingsRow label={t('desktopData.includeKeys')}><SettingSwitch ariaLabel={t('desktopData.includeKeys')} isSelected={keys} onChange={setKeys} /></SettingsRow>
        </>}
        {(mode === 'restore' || keys) && <label className="flex flex-col gap-2">{t(mode === 'restore' ? 'desktopData.restorePassword' : 'desktopData.backupPassword')}
          <Input type="password" autoComplete="off" value={password} disabled={busy} onChange={event => setPassword(event.target.value)} />
        </label>}
        {mode === 'restore' && <p className="type-muted">{t('desktopData.omitted')}</p>}
        <Button disabled={busy || mode === 'backup' && keys && password.length < 12} onClick={() => void run()}>
          {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
          {t(busy ? 'desktopData.checking' : mode === 'restore' ? 'desktopData.restoreRestart' : 'desktopData.backupRestart')}
        </Button>
      </CardContent></DialogContent>
    </Dialog>
  </>
}
