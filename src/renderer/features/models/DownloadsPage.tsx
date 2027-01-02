import { Progress } from '@base-ui/react/progress'
import { Check, ChevronDown, CircleAlert, Download, Pause, Play, RotateCcw, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { resourceStateOf } from '@/bridge'
import type { ResourceRecord, ResourceRecordWithRate } from '@/bridge'
import { notifyError } from '@/components/primitives/notify'
import { PageHeader } from '@/components/primitives/PageHeader'
import { modelManagementPath, settingsPath, useRoute } from '@/routes'
import { PageLoading } from '@/components/primitives/PageLoading'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EmptyState } from '@/components/ui/empty'
import { actions, isEngineConnected, stores, useStore } from '@/store'
import { useI18n } from '@/i18n'
import { offlineActions, offlineStore } from '@/store/offlineStore'
import { CRISP_RUNTIME_VERSIONS, ONNX_RUNTIME_VERSIONS, type RuntimeDownload, type RuntimeSnapshot } from '../../../shared/compute'
import { OfflineTaskProgress } from '../offline/OfflineTaskProgress'
import { formatBytes } from './ModelCard'
import { DownloadSourceDialog } from './DownloadSourceDialog'
import { notifyModelDownloadFailure } from './ModelDownloadNotice'

export default function DownloadsPage() {
  const { t } = useI18n()
  const { navigate } = useRoute()
  const [downloadTarget, setDownloadTarget] = useState<ResourceRecord | null>(null)
  const resources = useStore(stores.models, (state) => state.resources)
  const finished = useStore(stores.models, (state) => state.finishedDownloads)
  const busyIds = useStore(stores.models, (state) => state.busyIds)
  const loaded = useStore(stores.models, state => state.loaded)
  const modelError = useStore(stores.models, state => state.error)
  const runtimes = useStore(stores.settings, state => state.runtimes)
  const runtimeError = useStore(stores.settings, state => state.runtimeError)
  const runtimeBusy = useStore(stores.settings, state => state.runtimeBusy)
  const runtimeAction = useStore(stores.settings, state => state.runtimeAction)
  const { task: offlineTask, workflow } = useStore(offlineStore, state => state)
  const showOfflineTask = offlineTask && offlineTask.state !== 'idle' && workflow && workflow !== 'model-import'
  const operation = runtimes?.operation
  const runtimeRows = [...(runtimes?.downloads ?? [])]
  if (runtimeBusy && runtimeAction?.type === 'install' && !runtimeRows.some(task =>
    task.id === runtimeAction.id && task.startedAt >= runtimeAction.startedAt)) {
    const older = runtimeRows.findIndex(task => task.id === runtimeAction.id)
    if (older >= 0) runtimeRows.splice(older, 1)
    runtimeRows.unshift({ ...runtimeAction, state: 'running', output: '' })
  }
  if (operation && !runtimeRows.some(task => task.id === operation.id && task.state === 'running')) {
    runtimeRows.unshift({ id: operation.id, startedAt: operation.startedAt ?? 0, state: 'running', output: '' })
  }
  const runtimeNames = [...(runtimes?.recipes ?? []), ...(runtimes?.packages ?? []), ...CRISP_RUNTIME_VERSIONS, ...ONNX_RUNTIME_VERSIONS]

  useEffect(() => {
    if (loaded) return
    const load = () => void actions.models.loadModels({ includeDevices: false }).catch(cause => {
      notifyError(t('modelWorkspace.localModelsLoadFailed'), { cause, action: { label: t('common.retry'), onPress: load } })
    })
    load()
  }, [loaded, t])

  useEffect(() => {
    let timer = 0
    let stopped = false
    async function refresh() {
      if (!stores.settings.getState().runtimeBusy) await actions.settings.loadRuntimeComponents().catch(() => undefined)
      if (!stopped) timer = window.setTimeout(refresh, 1000)
    }
    void refresh()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [])

  const rows = resources.filter(
    (item) => item.phase !== 'remove' && (item.state === 'cancelling' || (resourceStateOf(item) !== 'absent' && resourceStateOf(item) !== 'installed')),
  )
  const install = (record: ResourceRecord, source?: Parameters<typeof actions.models.manageResource>[2]) => {
    void actions.models.manageResource(record.resourceId, 'install', source).catch((cause: unknown) => {
      notifyModelDownloadFailure(t, () => install(record, source), { cause })
    })
  }

  const finishedRows = finished.filter(task => !rows.some(record => record.resourceId === task.id))

  if (isEngineConnected() && ((!loaded && !modelError) || (!runtimes && !runtimeError))) {
    return <PageLoading />
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <PageHeader title={t('nav.downloads')} subtitle={t('models.downloadsDescription')} />
      <DownloadSourceDialog record={downloadTarget} onClose={() => setDownloadTarget(null)} onSelect={source => {
        const target = downloadTarget
        setDownloadTarget(null)
        if (target) install(target, source)
      }} />

      {rows.length || runtimeRows.length || finishedRows.length || showOfflineTask ? <div className="models-downloads" role="list" aria-label={t('nav.downloads')}>
        {runtimeRows.map(task => <RuntimeDownloadCard
          key={`${task.id}:${task.startedAt}`} task={task}
          name={runtimeNames.find(item => item.id === task.id)?.name ?? task.id}
          operation={operation?.id === task.id ? operation : null} canCancel={!showOfflineTask || offlineTask?.state !== 'running'}
        />)}
        {rows.map(record => <DownloadCard
          key={record.resourceId}
          record={record}
          busy={busyIds.includes(record.resourceId)}
          onRetry={() => {
            if (record.kind !== 'ocrModel' && record.kind !== 'inpaintModel' && record.kind !== 'detectModel' && record.kind !== 'pythonComponent') { setDownloadTarget(record); return }
            install(record)
          }}
        />)}
        {showOfflineTask && <Card size="sm" className="model-download-card" role="listitem">
          <CardHeader className="model-download-card__header">
            <CardTitle>{t(workflow === 'model-download' ? 'offline.downloadModel'
              : workflow === 'bundle-prepare' ? 'offline.prepare' : 'offline.bundleImport')}</CardTitle>
            {offlineTask.state === 'running' && <CardAction>
              <Button variant="secondary" size="sm" onClick={() => void offlineActions.cancel()}>{t('common.cancel')}</Button>
            </CardAction>}
          </CardHeader>
          <CardContent><OfflineTaskProgress task={offlineTask} workflow={workflow} /></CardContent>
        </Card>}
        {finishedRows.map(task => <Card key={task.id} size="sm" className="model-download-card" role="listitem">
          <CardHeader className="model-download-card__header">
            <span className="model-download-card__icon" aria-hidden="true">{task.state === 'completed' ? <Check /> : <X />}</span>
            <div className="model-download-card__title">
              <CardTitle>{task.name}</CardTitle>
              <CardDescription>{t(`offline.${task.state}`)}</CardDescription>
            </div>
          </CardHeader>
        </Card>)}
      </div> : (
        <EmptyState icon={Download} label={t('models.downloadsEmpty')}>
          <div className="flex flex-wrap justify-center gap-[var(--label-gap)]">
            <Button onClick={() => navigate(modelManagementPath())}>{t('offline.downloadModel')}</Button>
            <Button variant="secondary" onClick={() => navigate(`${settingsPath('engine')}?component=engine`)}>
              {t('modelsSettingsUi.runtimeSetup')}
            </Button>
          </div>
        </EmptyState>
      )}
    </div>
  )
}

function RuntimeDownloadCard({ task, name, operation, canCancel }: {
  task: RuntimeDownload; name: string; operation: RuntimeSnapshot['operation']; canCancel: boolean
}) {
  const { t } = useI18n()
  const running = task.state === 'running'
  const progress = running && operation?.phase === 'download' && operation.totalBytes > 0
    ? Math.min(1, Math.max(0, operation.bytes / operation.totalBytes)) : null
  const label = task.state === 'running' ? operation ? t(`compute.${operation.phase}`) : t('runtime.checking')
    : t(`offline.${task.state}`)
  const elapsed = operation?.startedAt ? Math.max(0, (Date.now() - operation.startedAt) / 1000) : 0
  const seconds = Math.floor(elapsed)
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  const rate = progress !== null && operation && elapsed > 0 ? operation.bytes / elapsed : 0
  return <Card size="sm" className="model-download-card" role="listitem">
    <CardHeader className="model-download-card__header">
      <span className="model-download-card__icon" aria-hidden="true">
        {running ? <Spinner /> : task.state === 'completed' ? <Check /> : task.state === 'failed' ? <CircleAlert /> : <X />}
      </span>
      <div className="model-download-card__title">
        <CardTitle className="wrap-anywhere">{name}</CardTitle>
        <CardDescription>
          {label}
          {progress !== null && operation && <> · {formatBytes(operation.bytes)} / {formatBytes(operation.totalBytes)} · {Math.round(progress * 100)}%</>}
          {rate > 0 && <> · {t('models.downloadRate', { speed: formatBytes(rate) })}</>}
          {seconds > 0 && <> · {t('runtime.elapsed', { time: duration })}</>}
        </CardDescription>
      </div>
      {running && operation && canCancel && <CardAction className="model-download-card__actions">
        <Button variant="secondary" size="sm" onClick={() => void actions.settings.cancelRuntimeInstallation().catch(cause => {
          notifyError(t('runtime.cancelFailed'), { cause })
        })}>{t('runtime.cancel')}</Button>
      </CardAction>}
    </CardHeader>
    {progress !== null && <CardContent>
      <Progress.Root value={progress} min={0} max={1} aria-label={t('models.progress', { percent: Math.round(progress * 100) })}>
        <Progress.Track className="model-download-card__track"><Progress.Indicator className="model-download-card__indicator" /></Progress.Track>
      </Progress.Root>
    </CardContent>}
    {task.output.trim() && <CardContent>
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-2 type-small text-muted-foreground hover:text-foreground">
          <ChevronDown className="size-4 group-data-[panel-open]:rotate-180" aria-hidden="true" />
          {t('runtime.commandOutput')}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre tabIndex={0} aria-label={t('runtime.commandOutput')} className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-muted p-3 type-code">
            {task.output.trimEnd()}
          </pre>
        </CollapsibleContent>
      </Collapsible>
    </CardContent>}
  </Card>
}

function DownloadCard({ record, busy, onRetry }: { record: ResourceRecordWithRate; busy: boolean; onRetry: () => void }) {
  const { t } = useI18n()
  const state = resourceStateOf(record)
  const failed = state === 'failed'
  const cancelling = record.state === 'cancelling'
  const paused = record.state === 'paused'
  const total = record.downloadBytes ?? record.installedBytes
  const raw = record.progress ?? 0
  const value = Math.min(1, Math.max(0, raw > 1 ? raw / 100 : raw))
  const label = failed ? t('models.downloadFailed')
    : paused ? t('models.paused')
    : cancelling ? t('models.cancelling')
    : state === 'verifying' ? t('models.verifying')
    : state === 'queued' ? t('models.queued') : t('status.downloading')
  const canPause = !failed && !cancelling && record.kind !== 'ocrModel' && record.kind !== 'inpaintModel' && record.kind !== 'detectModel'
  return <Card size="sm" className="model-download-card" role="listitem">
    <CardHeader className="model-download-card__header">
      <span className="model-download-card__icon" aria-hidden="true">{busy || cancelling || (!paused && !failed && state !== 'queued') ? <Spinner /> : failed ? <CircleAlert /> : paused ? <Pause /> : <Download />}</span>
      <div className="model-download-card__title">
        <CardTitle>{record.name}</CardTitle>
        <CardDescription>
          {state === 'downloading' && !paused && !cancelling ? <>{formatBytes(Math.round(total * value))} / {formatBytes(total)}{record.bytesPerSecond !== undefined && <> · {t('models.downloadRate', { speed: formatBytes(record.bytesPerSecond) })}</>}</> : label}
        </CardDescription>
      </div>
      <CardAction className="model-download-card__actions">
        {failed && <Tooltip><TooltipTrigger render={<Button variant="bare" size="icon-sm" disabled={busy} aria-label={t('models.retry')} onClick={onRetry} />}><RotateCcw /></TooltipTrigger><TooltipContent>{t('models.retry')}</TooltipContent></Tooltip>}
        {canPause && <Tooltip><TooltipTrigger render={<Button variant="bare" size="icon-sm" disabled={busy} aria-label={t(paused ? 'models.resume' : 'models.pause')} onClick={() => {
          void actions.models.manageResource(record.resourceId, paused ? 'resume' : 'pause').catch((cause: unknown) => notifyError(t(paused ? 'modelsSettingsUi.resumeDownloadFailed' : 'modelsSettingsUi.pauseDownloadFailed'), { cause }))
        }} />}>{paused ? <Play /> : <Pause />}</TooltipTrigger><TooltipContent>{t(paused ? 'models.resume' : 'models.pause')}</TooltipContent></Tooltip>}
        <Tooltip><TooltipTrigger render={<Button variant="bare" size="icon-sm" disabled={busy || cancelling || (!failed && !record.cancellable)} aria-label={t('models.cancelTask')} onClick={() => {
          void actions.models.manageResource(record.resourceId, 'cancel').catch((cause: unknown) => notifyError(t('modelsSettingsUi.cancelDownloadFailed'), { cause }))
        }} />}><X /></TooltipTrigger><TooltipContent>{t('models.cancelTask')}</TooltipContent></Tooltip>
      </CardAction>
    </CardHeader>
    {!failed && !cancelling && <CardContent>
      <Progress.Root value={value} min={0} max={1} aria-label={t('models.progress', { percent: Math.round(value * 100) })}>
        <Progress.Track className="model-download-card__track"><Progress.Indicator className="model-download-card__indicator" /></Progress.Track>
      </Progress.Root>
    </CardContent>}
  </Card>
}
