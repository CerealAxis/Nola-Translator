import { useDeferredDelete } from '@/components/primitives/deferred-delete'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Layers, Plus, Search, SearchX, Trash2 } from 'lucide-react'
import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import type { ModelDownloadSource } from '@/bridge'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardTitle } from '@/components/ui/card'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { useI18n } from '@/i18n'
import { modelCategories, modelManagementPath, settingsPath, useRoute } from '@/routes'
import { actions, stores, updateSettings, useStore } from '@/store'
import type { CredentialProvider } from '../../../../shared/settings'
import { CategoryArtwork } from './CategoryArtwork'
import { notifyModelDownloadFailure } from '../ModelDownloadNotice'
import { PageHeader } from '@/components/primitives'
import { useIndexTranslateVisionSupplement } from '../index-translate-vision-supplement'
import { LocalModelImport } from '../../offline/OfflineResources'
import { reportSettingsFailure } from '../../settings/settingsErrorChannel'
import { CloudDetails, useConnectionName } from './CloudPreview'
import { CloudMark } from './ProviderIconPicker'
import { canInstall, LocalDetails, LocalDownloadDialog, LocalMark } from './LocalPreview'
import { SourcePicker, type ModelType } from './SourcePicker'
import type { Connection } from './cloud-preview-data'
import { isLocalDownloadActive, localModelFamilies, matchingRecords, type PreviewFamily } from './local-preview-catalog'
import { localSeriesName, modelWorkspaceText } from './preview-copy'
import { ChatGptPlanDetails, requestChatGptPlan } from './ChatGptPlanDetails'
import { ModelWorkspaceSkeleton } from './ModelWorkspaceSkeleton'
import { CHATGPT_PLAN_SERVICE } from '../../../../shared/chatgpt-plan'
import { configuredConnections, createWorkspaceConnection, credentialSlot, emptyWorkspace, enqueueModelWorkspaceSave, saveWorkspaceConnection } from './model-workspace-settings'
import './model-preview.css'

type CloudSource = { kind: 'cloud'; connection: Connection }
type Source = CloudSource | { kind: 'local'; family: PreviewFamily }

function sourceId(item: Source) {
  return item.kind === 'cloud' ? `cloud:${item.connection.id}` : `local:${item.family.key}`
}

function categorySources(type: ModelType, connections: Connection[], categoryFamilies: PreviewFamily[], localSources: Record<string, boolean>) {
  const entries: Source[] = connections.filter(item => item.capability === type).map(connection => ({ kind: 'cloud', connection }))
  for (const family of categoryFamilies) {
    const legacyVisible = family.records.some(record =>
      localSources[record.resourceId] ?? (record.installed || isLocalDownloadActive(record)))
    if (localSources[family.key] ?? legacyVisible) entries.push({ kind: 'local', family })
  }
  return entries
}

function useCatalog() {
  const { language, t } = useI18n()
  const settings = useStore(stores.settings, state => state.settings)
  const preferences = settings?.modelWorkspace ?? emptyWorkspace
  const credentials = useStore(stores.models, state => state.credentials)
  const resources = useStore(stores.models, state => state.resources)
  const families = useMemo(() => localModelFamilies(resources), [resources])
  const connections = useMemo(() => settings ? configuredConnections(settings, credentials) : [], [settings, credentials])
  const busyIds = useStore(stores.models, state => state.busyIds)
  const installed = useMemo(() => new Set(resources.filter(record => record.installed).map(record => record.resourceId)), [resources])
  const setLocalSource = (key: string, added: boolean) => enqueueModelWorkspaceSave(async () => {
    try {
      const workspace = stores.settings.getState().settings?.modelWorkspace ?? emptyWorkspace
      await updateSettings({ modelWorkspace: { ...workspace, localSources: { ...workspace.localSources, [key]: added } } })
    }
    catch (cause) { reportSettingsFailure(modelWorkspaceText(language, added ? 'sourceAddFailed' : 'sourceRemoveFailed'), cause) }
  })
  function install(id: string, source?: ModelDownloadSource) {
    void actions.models.manageResource(id, 'install', source).catch((cause: unknown) => {
      notifyModelDownloadFailure(t, () => install(id, source), { cause })
    })
  }
  return { families, connections, credentials, preferences, busyIds, installed, setLocalSource, install }
}

export default function ModelPreviewPage() {
  const { language, t } = useI18n()
  const { modelManagementView: view } = useRoute()
  const settings = useStore(stores.settings, state => state.settings)
  const settingsError = useStore(stores.settings, state => state.loadError)
  const loaded = useStore(stores.models, state => state.loaded)
  const loading = useStore(stores.models, state => state.loading)
  const resources = useStore(stores.models, state => state.resources)
  useIndexTranslateVisionSupplement(loaded, resources)
  const modelError = useStore(stores.models, state => state.error)
  const reportedLoadError = useRef<string | null>(null)
  const loadError = !loading && !loaded ? modelError : null
  const loadErrorTitle = modelWorkspaceText(language, 'localModelsLoadFailed')
  const retryLoad = useCallback(() => {
    if (!loaded) void actions.models.loadModels({ includeDevices: false }).catch(() => undefined)
  }, [loaded])

  useEffect(() => {
    if (loadError && reportedLoadError.current !== loadError) {
      notifyError(loadErrorTitle, {
        cause: loadError,
        action: { label: t('common.retry'), onPress: retryLoad },
      })
    }
    reportedLoadError.current = loadError
  }, [loadError, loadErrorTitle, retryLoad, t])

  useEffect(() => {
    if (!loaded && !stores.models.getState().loading) void actions.models.loadModels({ includeDevices: false }).catch(() => undefined)
  }, [loaded])

  if (!view) return <ModelHome loaded={loaded} error={!!loadError} retry={retryLoad} />

  return <div className="model-workspace" data-slot="model-workspace" data-view="sources">
    {!settings && settingsError ? <Button className="self-start" variant="secondary" onClick={() => void actions.settings.loadSettings().catch(() => undefined)}>{t('common.retry')}</Button>
      : !settings || (!loaded && !loadError) ? <ModelWorkspaceSkeleton />
      : <ModelSources type={view} />}
  </div>
}

function ModelHome({ loaded, error, retry }: { loaded: boolean; error: boolean; retry: () => void }) {
  const { language, t } = useI18n()
  const { navigate } = useRoute()
  const { families, connections, preferences, busyIds, installed, setLocalSource, install } = useCatalog()
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.hash.split('?')[1]).get('q') ?? '')
  function changeSearch(value: string) {
    setSearch(value)
    const params = new URLSearchParams()
    if (value) params.set('q', value)
    window.history.replaceState(window.history.state, '', modelManagementPath() + (value ? '?' + params : ''))
  }
  const [downloadId, setDownloadId] = useState('')
  const query = search.trim().toLowerCase()
  const results = query ? families.flatMap(family => {
    const matches = matchingRecords(family, language, query)
    const available = matches.find(record => !record.installed && canInstall(record, busyIds))
    return matches.length ? [{ family, available, active: matches.some(isLocalDownloadActive) }] : []
  }) : []
  const download = downloadId && families.find(family => family.records.some(record => record.resourceId === downloadId))
  return <div className="model-workspace" data-slot="model-workspace" data-view="home">
    <PageHeader title={t('nav.models')} subtitle={t('models.pageDescription')} actions={<>
      <Button variant="secondary" onClick={() => navigate(`${settingsPath('engine')}?component=engine`)}>
        {t('modelsSettingsUi.runtimeSetup')}
      </Button>
      <LocalModelImport />
    </>} />
    <InputGroup>
      <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
      <InputGroupInput type="search" value={search} onChange={event => changeSearch(event.currentTarget.value)}
        aria-label={t('modelWorkspace.searchLocal')} placeholder={t('modelWorkspace.searchLocal')} />
    </InputGroup>
    {query ? error ? <Button className="self-start" variant="secondary" onClick={retry}>{t('common.retry')}</Button>
      : !loaded ? <ContentProgress label={t('gateway.loading')} />
      : !results.length ? <EmptyState icon={SearchX} label={t('models.noResults')} />
      : <ul className="divide-y" aria-label={t('modelsSettingsUi.localModels')}>
        {results.map(({ family, available, active }) => <li key={family.key}>
          <Button variant="bare" className="model-search-result" onClick={() => {
            if (available) setDownloadId(available.resourceId)
            else navigate(active ? '#/downloads' : modelManagementPath(family.category))
          }}>
            <LocalMark family={family} />
            <span className="min-w-0 flex-1 text-start">
              {localSeriesName(language, family.name)}
              <span className="block type-muted">{modelWorkspaceText(language, family.category)}</span>
            </span>
            {available && <Download aria-hidden="true" />}
            {t(available ? 'offline.downloadModel' : active ? 'nav.downloads' : 'nav.models')}
          </Button>
        </li>)}
      </ul> : <div className="model-categories">
      {modelCategories.map(id => {
        const count = categorySources(id, connections, families.filter(family => family.category === id), preferences.localSources).length
        return <a key={id} href={modelManagementPath(id)} className="model-category">
          <Card>
            <div className="min-w-0">
              <CardTitle className="flex flex-wrap items-center gap-[var(--label-gap)]">
                {modelWorkspaceText(language, id)}
                {count > 0 && <span className="type-muted">{t('modelWorkspace.sourceCount', { count })}</span>}
              </CardTitle>
              <CardDescription className="mt-[var(--label-gap)]">{modelWorkspaceText(language, `${id}Hint`)}</CardDescription>
            </div>
            <CategoryArtwork category={id} />
          </Card>
        </a>
      })}
    </div>}
    {download && <LocalDownloadDialog family={download} installed={installed} busyIds={busyIds}
      initialId={downloadId} onClose={() => setDownloadId('')} onInstall={(record, source) => {
        if (preferences.localSources[download.key] !== true) void setLocalSource(download.key, true)
        install(record.resourceId, source)
        setDownloadId('')
      }} />}
  </div>
}

function ModelSources({ type }: { type: ModelType }) {
  const [saving, setSaving] = useState(false)
  const { language, t } = useI18n()
  const { families, connections, credentials, preferences, busyIds, installed, setLocalSource, install } = useCatalog()

  const saveConnection: CategoryProps['onSave'] = (connection, removing = false, edit, removeModelId) => enqueueModelWorkspaceSave(async () => {
    const interactive = edit !== 'connection'
    let removingModel = false
    if (interactive) setSaving(true)
    try {
      const currentSettings = stores.settings.getState().settings
      const currentConnections = currentSettings ? configuredConnections(currentSettings, stores.models.getState().credentials) : []
      const previous = currentConnections.find(entry => entry.id === connection.id)
      if (edit && !previous) return
      removingModel = !!removeModelId || edit === 'models' && !!previous && connection.models.length < previous.models.length
      const next = removing ? { ...connection, models: [] }
        : removeModelId && previous ? { ...previous, models: previous.models.filter(model => model.id !== removeModelId) }
        : edit === 'connection' && previous ? { ...connection, models: previous.models }
          : edit === 'models' && previous ? { ...previous, models: connection.models } : connection
      const slot = credentialSlot(connection)
      const keepCredential = currentConnections.some(entry => entry.id !== connection.id && credentialSlot(entry) === slot)
      await saveWorkspaceConnection(next, previous, removing, keepCredential)
      if (removing && connection.service === CHATGPT_PLAN_SERVICE) await requestChatGptPlan(connection.id, 'disconnect')
      if (!removing && !removeModelId) notifySuccess(t('modelConfig.saved'))
    } catch (cause) {
      const title = removing ? modelWorkspaceText(language, 'sourceRemoveFailed')
        : !edit ? modelWorkspaceText(language, 'sourceAddFailed')
        : t(removingModel ? 'modelsSettingsUi.removeFailed' : 'modelConfig.saveFailed')
      reportSettingsFailure(title, cause)
      throw cause
    } finally {
      if (interactive) setSaving(false)
    }
  })

  return (
    <ResizablePanelGroup key={type} orientation="horizontal" className="model-workspace__panel">
      <CategoryWorkspace type={type} connections={connections} families={families} installed={installed}
        saving={saving} credentials={credentials} busyIds={busyIds}
        localSources={preferences.localSources} onSave={saveConnection}
        onSetLocalSource={setLocalSource} onInstall={install}
        onRemoveModel={async id => {
          const current = stores.models.getState()
          const model = current.resources.find(item => item.resourceId === id)
          if (!model?.installed) return
          if (model.state === 'running' || isLocalDownloadActive(model) || current.busyIds.includes(id)) {
            notifyError(t('modelsPolicy.busy'))
            return
          }
          try { await actions.models.manageResource(id, 'remove') }
          catch (cause) { notifyError(t('modelsSettingsUi.removeFailed'), { cause }) }
        }} />
    </ResizablePanelGroup>
  )
}

interface CategoryProps {
  type: ModelType
  connections: Connection[]
  families: readonly PreviewFamily[]
  installed: ReadonlySet<string>
  localSources: Record<string, boolean>
  saving: boolean
  credentials: Readonly<Record<CredentialProvider, boolean>>
  busyIds: readonly string[]
  onSetLocalSource: (key: string, added: boolean) => Promise<void>
  onSave: (connection: Connection, removing?: boolean, edit?: 'connection' | 'models', removeModelId?: string) => Promise<void>
  onInstall: (id: string, source?: ModelDownloadSource) => void
  onRemoveModel: (id: string) => Promise<void>
}

function CategoryWorkspace({ type, connections, families, installed, localSources, saving, credentials, busyIds, onSetLocalSource, onSave, onInstall, onRemoveModel }: CategoryProps) {
  const { t, language } = useI18n()
  const nameOf = useConnectionName()
  const [picker, setPicker] = useState(false)
  const [selected, setSelected] = useState('')
  const [draft, setDraft] = useState<CloudSource | null>(null)
  const [download, setDownload] = useState<{ key: string; initialId?: string } | null>(null)
  const { pendingIds, deferDelete } = useDeferredDelete('modelSources', t)
  const categoryFamilies = families.filter(item => item.category === type)
  const downloadFamily = categoryFamilies.find(family => family.key === download?.key)
  const entries = categorySources(type, connections, categoryFamilies, localSources)
  const visible = entries.filter(item => !pendingIds.has(sourceId(item)))
  const current = draft ?? visible.find(item => sourceId(item) === selected) ?? visible[0]
  const currentId = current ? sourceId(current) : undefined
  const shown = draft ? [...visible.filter(item => sourceId(item) !== sourceId(draft)), draft] : visible
  const sourceName = (item: Source) => item.kind === 'cloud' ? nameOf(item.connection) : localSeriesName(language, item.family.name)
  function select(source: Source) {
    setDraft(null)
    setSelected(sourceId(source))
  }
  function openSource(source: CloudSource) {
    const id = sourceId(source)
    if (entries.some(item => sourceId(item) === id)) select(source)
    else setDraft(source)
    setPicker(false)
  }

  const sourcePicker = (
    <SourcePicker type={type} families={categoryFamilies} onClose={() => setPicker(false)}
      onCloud={(service, capability) => openSource({ kind: 'cloud', connection: createWorkspaceConnection(service, capability) })}
      onLocal={(family, query) => {
        void onSetLocalSource(family.key, true)
        select({ kind: 'local', family })
        if (query || family.records.every(record => !record.installed && !isLocalDownloadActive(record))) {
          const match = matchingRecords(family, language, query).find(record => !record.installed && canInstall(record, busyIds))
          if (match) setDownload({ key: family.key, initialId: match.resourceId })
        }
        setPicker(false)
      }} />
  )

  const rail = (
    <aside className="model-workspace__rail" data-slot="source-list" aria-label={modelWorkspaceText(language, 'sources')}>
      <div className="model-workspace__rail-heading">
        <p className="type-body font-semibold">{modelWorkspaceText(language, 'sources')}</p>
        <Button size="sm" variant="secondary" disabled={saving} onClick={() => setPicker(true)}>
          <Plus data-icon="inline-start" />{modelWorkspaceText(language, 'add')}
        </Button>
      </div>
      <ul className="model-workspace__sources">
        {shown.map(item => {
          const id = sourceId(item)
          const active = currentId === id
          const name = sourceName(item)
          const sourceLabel = modelWorkspaceText(language, item.kind)
          return <li key={id} className="model-workspace__source" data-active={active || undefined}>
            <Button variant="bare" disabled={saving} className="model-workspace__source-choice" aria-pressed={active}
              tooltip={name}
              aria-description={sourceLabel} aria-controls="model-source-details" onClick={() => { if (item !== draft) select(item) }}>
              {item.kind === 'cloud' ? <CloudMark service={item.connection.service} icon={item.connection.icon} /> : <LocalMark family={item.family} />}
              <span className="model-workspace__source-name">
                <span className="type-body">{name}</span>
                {type !== 'S2S' && <Badge variant="outline" aria-hidden="true">{sourceLabel}</Badge>}
              </span>
            </Button>
            {item !== draft && <Button variant="bare" size="icon-sm" disabled={saving} className="model-workspace__remove"
              tooltip={modelWorkspaceText(language, 'remove') + ' ' + sourceName(item)} aria-label={modelWorkspaceText(language, 'remove') + ' ' + sourceName(item)}
              onClick={() => void deferDelete([id], () => item.kind === 'cloud'
                ? onSave(item.connection, true).catch(() => undefined)
                : onSetLocalSource(item.family.key, false), name)}>
              <Trash2 aria-hidden="true" />
            </Button>}
          </li>
        })}
      </ul>
    </aside>
  )
  const details = (
    <section id="model-source-details" data-slot="source-details" className="model-workspace__details"
      aria-label={current ? sourceName(current) : modelWorkspaceText(language, 'addSource')}>
      {!current ? <EmptyState className="h-full" icon={Layers} label={modelWorkspaceText(language, 'empty')}>
        <Button size="sm" variant="secondary" disabled={saving} onClick={() => setPicker(true)}>
          <Plus data-icon="inline-start" />{modelWorkspaceText(language, 'addSource')}
        </Button>
      </EmptyState>
        : current.kind === 'cloud' && current.connection.service === CHATGPT_PLAN_SERVICE
        ? <ChatGptPlanDetails key={current.connection.id} connection={current.connection} creating={!!draft} saving={saving}
          onRemoveModel={id => onSave(current.connection, false, 'models', id).catch(() => undefined)}
          onSave={async (value, edit) => {
            await onSave(value, false, edit)
            if (!edit) select({ kind: 'cloud', connection: value })
          }} onCancel={() => setDraft(null)} />
        : current.kind === 'cloud' ? <CloudDetails key={current.connection.id} connection={current.connection} creating={!!draft}
        production saving={saving} storedKey={!!credentials[credentialSlot(current.connection)!]}
        onRemoveModel={id => onSave(current.connection, false, 'models', id).catch(() => undefined)}
          onSave={async (value, edit) => {
          await onSave(value, false, edit)
          if (!edit) select({ kind: 'cloud', connection: value })
        }} onCancel={() => setDraft(null)} />
        : <LocalDetails key={sourceId(current)} family={current.family} installed={installed}
          busyIds={busyIds}
          onAdd={() => setDownload({ key: current.family.key })}
          onRemove={record => onRemoveModel(record.resourceId)} />}
    </section>
  )

  return <>
    <ResizablePanel defaultSize="23%" minSize="12rem" maxSize="48%">
      {rail}
    </ResizablePanel>
    <ResizableHandle withHandle aria-label={modelWorkspaceText(language, 'sources')} />
    <ResizablePanel minSize="24rem">{details}</ResizablePanel>
    {picker && sourcePicker}
    {downloadFamily && <LocalDownloadDialog key={downloadFamily.key} family={downloadFamily} installed={installed} busyIds={busyIds}
      initialId={download?.initialId} onClose={() => setDownload(null)} onInstall={(record, source) => {
        onInstall(record.resourceId, source)
        select({ kind: 'local', family: downloadFamily })
        setDownload(null)
      }} />}
  </>
}
