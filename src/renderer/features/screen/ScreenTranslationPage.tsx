import { useDeferredDelete } from '@/components/primitives/deferred-delete'
import { RunActionLabel } from '@/components/primitives/RunActionLabel'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Menu } from '@base-ui/react/menu'
import { Crop, Gamepad2, Save, MoreHorizontal, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { liveText } from '@/i18n/live-translation'
import { ChoiceLabel } from '@/components/primitives/ChoiceField'
import { useI18n } from '@/i18n'
import { getBridge, stores, updateSettings, useStore } from '@/store'
import { useAvailableModels, usePendingModelOptions } from '@/available-models'
import { PageHeader } from '@/components/primitives'
import { PageLoading } from '@/components/primitives/PageLoading'
import { notifyError } from '@/components/primitives/notify'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { gatewayTranslationLanguages, modelSupportsTranslation, useScreenLanguageModels } from '@/model-options'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipHint, TooltipTrigger } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogCloseButton } from '@/components/ui/dialog'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, UnitNumberInput } from '@/components/ui/input-group'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Spinner } from '@/components/ui/spinner'
import { ModelAvailabilityLabel } from '../workspace/ModelAvailabilityLabel'
import { normalizeLanguage } from '../../../shared/languages'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { followGatewayBinding, isModelEnabled } from '../../../shared/model-policy'
import { normalizeThrownError } from '../../../shared/ipc-error'
import { screenConfigSchema, screenProcessingMode, screenTranslationModel, type ScreenCommand, type ScreenConfig, type ScreenSource, type ScreenSnapshot } from '../../../shared/screen-translation'
import { measureScreenOverlay, screenFontFamily } from './overlay-layout'
import { HarborScene } from './HarborScene'
import { gameTargetHint } from './ScreenToolbar'

const presetMenuItem = 'nola-menu-item flex cursor-pointer items-center gap-2 rounded-nola-ui-md px-3 py-2 type-body data-disabled:opacity-50'
let configurationWrites = Promise.resolve(true)

export function ScreenTranslationPage() {
  const { t, language } = useI18n()
  const api = getBridge()?.screenTranslation
  const available = useAvailableModels()
  const pendingModels = usePendingModelOptions()
  const models = available.mt.filter(model => model.binding !== 'cloud:recognition')
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const resources = useStore(stores.models, state => state.resources)
  const ocrModels = resources.filter(resource => resource.kind === 'ocrModel' && resource.installed
    && isModelEnabled(settings, 'ocr', `resource:${resource.resourceId}`))
    .map(resource => ({ value: `resource:${resource.resourceId}`, label: resource.name }))
  for (const model of available.ocr) {
    if (!ocrModels.some(option => option.value === model.binding)) ocrModels.push({ value: model.binding, label: model.name })
  }
  const ocrBinding = followGatewayBinding(settings, 'ocr')
  const [snapshot, setSnapshot] = useState<ScreenSnapshot>()
  const [snapshotFailed, setSnapshotFailed] = useState(false)
  const requiresPortal = window.nolaTranslator?.requiresPortal
  const [config, setConfig] = useState<ScreenConfig>(() => screenConfigSchema.parse({}))
  const draft = useRef(config)
  const pendingConfig = useRef<ScreenConfig | undefined>(undefined)
  const processingMode = screenProcessingMode(config)
  const modelBinding = screenTranslationModel(config, settings) || (processingMode === 'cascade' ? models[0]?.binding : undefined)
  const { sourceLanguages, targetLanguages, targetsFor, unavailable, requiredModels } = useScreenLanguageModels({
    source: config.sourceLanguage, binding: processingMode === 'cascade' ? modelBinding ?? '' : undefined,
  })
  const incompatible = unavailable === 'pair' || !unavailable && (!sourceLanguages.includes(normalizeLanguage(config.sourceLanguage))
    || !targetLanguages.includes(normalizeLanguage(config.targetLanguage)))
  const canSwap = config.sourceLanguage !== 'auto' && sourceLanguages.includes(config.targetLanguage) && targetLanguages.includes(config.sourceLanguage)
  const [presetDialog, setPresetDialog] = useState<'save' | 'rename'>()
  const { pendingIds, deferDelete } = useDeferredDelete('screenPresets', t)
  const [presetName, setPresetName] = useState('')
  const [busy, setBusy] = useState(false)
  const [ocrSaving, setOcrSaving] = useState(false)
  const [intervalInput, setIntervalInput] = useState<string>()
  const [thresholdInput, setThresholdInput] = useState<string>()
  const [fonts, setFonts] = useState<string[]>([])
  useEffect(() => {
    let active = true
    getBridge()?.settings?.listInstalledFonts?.().then(names => {
      if (active) setFonts(names)
    }).catch(console.error)
    return () => { active = false }
  }, [])
  const [sources, setSources] = useState<ScreenSource[]>([])
  const [choosingWindow, setChoosingWindow] = useState(false)
  const [sourceRefresh, setSourceRefresh] = useState(0)
  const captureMode = choosingWindow ? 'window' : config.captureMode
  const windowId = config.captureMode === 'window' ? config.sourceId : ''
  useEffect(() => {
    if (!api || captureMode !== 'window') return
    let live = true
    void api.sources().then(value => { if (live) setSources(value.filter(source => source.kind === 'window')) }).catch(error => notifyError(t('notice.windows'), { cause: error }))
    return () => { live = false }
  }, [api, captureMode, sourceRefresh])
  const savedConfig = useRef<ScreenConfig | undefined>(undefined)
  const commandPending = useRef(false)
  const setDraft = (value: ScreenConfig) => {
    if (window.nolaTranslator?.isWindows === false && value.ocrMode === 'trigger') {
      value = { ...value, ocrMode: 'period' }
    }
    draft.current = value
    setConfig(value)
  }
  const accept = (value: ScreenSnapshot, syncDraft = false) => {
    setSnapshot(value)
    const changed = JSON.stringify(value.config) !== JSON.stringify(savedConfig.current)
    savedConfig.current = value.config
    if ((changed || syncDraft) && !pendingConfig.current) setDraft(screenConfigSchema.parse(value.config))
  }
  useEffect(() => {
    if (!api) return
    setSnapshotFailed(false)
    let active = true
    let unsubscribe: (() => void) | undefined
    void configurationWrites.then(async () => {
      if (!active) return
      let changed = false
      unsubscribe = api.onChanged(value => { changed = true; if (active) accept(value) })
      const value = await api.snapshot()
      if (active && !changed) accept(value)
    }).catch(error => {
      if (!active) return
      setSnapshotFailed(true)
      notifyError(t('screen.errors.backendUnavailable'), { cause: error })
    })
    return () => { active = false; unsubscribe?.() }
  }, [api])
  useEffect(() => {
    if (!snapshot || unavailable || pendingConfig.current || ['running', 'waiting', 'starting', 'editing'].includes(snapshot.status)) return
    const source = sourceLanguages.includes(config.sourceLanguage) ? config.sourceLanguage : sourceLanguages[0]
    const target = targetLanguages.includes(config.targetLanguage) ? config.targetLanguage : targetLanguages[0]
    if (source && source !== config.sourceLanguage || target && target !== config.targetLanguage) {
      setDraft({ ...draft.current, sourceLanguage: source ?? draft.current.sourceLanguage, targetLanguage: target ?? draft.current.targetLanguage })
    }
  }, [sourceLanguages.join('|'), targetLanguages.join('|'), config.sourceLanguage, config.targetLanguage, snapshot?.status, unavailable])
  const reportCommandError = (error: unknown, action: ScreenCommand['action']) => {
    const failure = normalizeThrownError(error)
    const title = action.includes('Preset') ? 'notice.preset' : action === 'configure' ? 'notice.save'
      : action === 'start' ? 'notice.start' : action === 'stop' ? 'notice.stop' : 'notice.failed'
    notifyError(t(title), { cause: error,
      description: failure.code === 'presetNameExists' ? t('screen.presetNameExists') : undefined })
  }
  const updatedConfig = (value: ScreenConfig) => ({
    ...value, model: value.model || (screenProcessingMode(value) === 'cascade' ? models[0]?.binding : '') || '',
  })
  const saveChanges = (changes: Partial<ScreenConfig>) => {
    if (!api || !savedConfig.current || commandPending.current) return
    const previous = draft.current
    const next = updatedConfig({ ...previous, ...changes })
    if (canStop && (next.model !== previous.model || next.processingMode !== previous.processingMode)) {
      const binding = screenTranslationModel(next, settings)
      const resource = resources.find(item => `resource:${item.resourceId}` === binding)
      const model = screenProcessingMode(next) === 'default'
        ? gatewayTranslationLanguages(binding, resource) : models.find(item => item.binding === binding)
      if (!model || !modelSupportsTranslation(model, resource, next.sourceLanguage, next.targetLanguage)) {
        notifyError(t(model ? 'gateway.languagePairHint' : 'gateway.languageModelsHint'))
        return
      }
    }
    if (JSON.stringify(next) === JSON.stringify(previous)) return
    setDraft(next)
    pendingConfig.current = next
    configurationWrites = configurationWrites.then(async () => {
      if (pendingConfig.current !== next) return true
      try {
        const result = await api.command({ action: 'configure', config: next })
        const latest = pendingConfig.current === next
        if (latest) pendingConfig.current = undefined
        accept(result, latest)
        return true
      } catch (error) {
        if (pendingConfig.current === next) {
          pendingConfig.current = undefined
          if (savedConfig.current) setDraft(savedConfig.current)
          reportCommandError(error, 'configure')
        }
        return false
      }
    })
  }
  const patch = <K extends keyof ScreenConfig>(key: K, value: ScreenConfig[K]) => saveChanges({ [key]: value })
  const run = async (command: ScreenCommand, save = false) => {
    if (!api || busy || commandPending.current || command.action === 'start' && (incompatible || ocrSaving)) return
    commandPending.current = true
    let action = command.action
    setBusy(true)
    try {
      if (pendingConfig.current && !await configurationWrites) return false
      const next = updatedConfig(draft.current)
      if (save && JSON.stringify(next) !== JSON.stringify(savedConfig.current)) {
        action = 'configure'
        accept(await api.command({ action, config: next }))
        action = command.action
      }
      accept(await api.command(command))
      return true
    } catch (error) { reportCommandError(error, action); return false }
    finally { commandPending.current = false; setBusy(false) }
  }
  const selectOcr = async (binding: string) => {
    if (busy || ocrSaving || !ocrModels.some(model => model.value === binding)) return
    setOcrSaving(true)
    try { await updateSettings({ modelGateway: { ocrModel: binding, ocr: true } }) }
    catch (error) { notifyError(t('notice.save'), { cause: error }) }
    finally { setOcrSaving(false) }
  }
  const running = snapshot?.status === 'running' || snapshot?.status === 'waiting'
  const active = running || snapshot?.status === 'starting' || snapshot?.status === 'editing'
  const settingsDisabled = !snapshot || snapshot.status === 'starting' || snapshot.status === 'editing' || busy
  const canStop = active || snapshot?.status === 'paused'
  const needsWindow = captureMode === 'window' && !windowId
  const changeTarget = async (mode: ScreenConfig['captureMode'], id?: string) => {
    if (mode === 'window' && !id) { setChoosingWindow(true); return }
    if (mode !== config.captureMode || id && id !== config.sourceId) {
      const source = sources.find(item => item.id === id)
      if (!await run({ action: 'configure', config: updatedConfig({ ...draft.current, captureMode: mode,
        sourceId: source?.id ?? '', sourceName: source?.name ?? '' }) })) return
    }
    setChoosingWindow(false)
  }
  const presets = snapshot?.presets?.filter(item => !pendingIds.has(item.id)) ?? []
  const selectedPreset = presets.find(preset => preset.id === config.presetId)
  const openPresetDialog = (kind: 'save' | 'rename') => { setPresetName(selectedPreset?.name ?? ''); setPresetDialog(kind) }
  const confirmPreset = async (copy = false) => {
    if (!presetDialog) return
    const result = presetDialog === 'rename' ? await run({ action: 'renamePreset', id: selectedPreset!.id, name: presetName })
        : await run({ action: 'savePreset', name: presetName, id: copy ? undefined : selectedPreset?.id }, !canStop)
    if (result) setPresetDialog(undefined)
  }
  const [textOverflow, setTextOverflow] = useState(false)
  useEffect(() => {
    const size = snapshot?.captureSize ?? snapshot?.config.display
    setTextOverflow(!!size && !!snapshot && measureScreenOverlay(snapshot.blocks, size, config.fontFamily,
      config.targetLanguage, snapshot.captureRegions ?? config.regions).some(block => block.overflow))
  }, [snapshot, config.fontFamily, config.targetLanguage, config.regions])
  const select = (id: string, label: string, value: string, options: Array<{ value: string; label: string; isDisabled?: boolean; detail?: string }>, onChange: (value: string) => void, action?: ReactNode) => {
    const hint = id === 'screen-ocr-model' && canStop ? t('modelsPolicy.busy')
      : snapshot?.gameId && (id === 'screen-capture-mode' || id === 'screen-target-window') ? gameTargetHint(language)
      : id === 'screen-target-window' && !options.length ? t('suite.noWindows')
      : !options.length ? t('gateway.languageModelsHint') : undefined
    const controls = <div className="nola-inline-field-controls" tabIndex={hint ? 0 : undefined}>
      <Select value={value || null} onValueChange={value => { if (value) onChange(value) }}
        disabled={settingsDisabled || id === 'screen-ocr-model' && ocrSaving || !!hint}>
        <SelectTrigger id={id}><SelectValue placeholder={t('screen.select')}>{options.find(option => option.value === value)?.label}</SelectValue></SelectTrigger>
        <SelectContent><SelectGroup>{options.map(option => <SelectItem key={option.value} value={option.value} disabled={option.isDisabled} detail={option.detail}>{option.label}</SelectItem>)}</SelectGroup></SelectContent>
      </Select>
      {action}
    </div>
    return <Field className="nola-settings-field">
      <ChoiceLabel id={id} label={label} hint={id === 'screen-ocr-model' ? t('gateway.ocrHint')
        : id === 'screen-model' ? t('gateway.mtHint')
        : id === 'screen-processing' ? liveText(language, 'screenPipelineHint')
        : id === 'screen-capture-mode' ? liveText(language, 'captureHint')
        : id === 'screen-ocr-mode' ? liveText(language, 'ocrModeHint') : undefined} />
      {hint ? <TooltipHint content={hint}>{controls}</TooltipHint> : controls}
    </Field>
  }
  const areaActionsDisabled = !!requiresPortal || settingsDisabled || !api
  const editArea = <Tooltip>
    <TooltipTrigger render={<Button variant="bare" size="icon-sm" aria-label={t('screen.edit')} disabled={areaActionsDisabled}
      onClick={() => void run({ action: 'edit' }, !canStop)}><Crop /></Button>} />
    <TooltipContent>{t('screen.edit')}</TooltipContent>
  </Tooltip>
  if (api && !snapshot && !snapshotFailed) return <PageLoading />
  return <div className="screen-page" data-slot="screen-page">
    <PageHeader title={t('screen.navTitle')} subtitle={t('screen.description')} actions={<>
      {canStop && <Button variant="secondary" disabled={busy || !api} onClick={() => void run({ action: 'showToolbar' })}>{t('suite.showToolbar')}</Button>}
      <Button variant={canStop ? 'danger' : 'default'}
        tooltip={requiresPortal ? t('session.x11Required') : !canStop && needsWindow ? t('suite.selectWindow') : !canStop && incompatible ? t('gateway.languagePairHint') : undefined}
        disabled={!snapshot || busy || !api || !canStop && (requiresPortal || incompatible || ocrSaving || needsWindow)}
        onClick={() => void run({ action: canStop ? 'stop' : 'start' }, !canStop)}>
        <RunActionLabel active={canStop} busy={busy} />
      </Button></>
    } />
    <Card data-slot="screen-stage">
      <CardContent>
        <div className="screen-scene-window">
          <div className="screen-scene-titlebar">
            <Gamepad2 aria-hidden="true" /><span>Tideglass Harbor</span>
          </div>
          <HarborScene fontFamily={screenFontFamily(config.fontFamily)} />
        </div>
      </CardContent>
    </Card>
    {textOverflow && <Alert><AlertDescription>{t('screen.layoutHint')}</AlertDescription></Alert>}
    <Card data-slot="screen-settings" className="nola-section-card nola-settings-card">
      <CardContent className="nola-settings-content">
        <FieldGroup className="nola-settings-fields" role="region" aria-labelledby="screen-translation-heading">
          <h4 id="screen-translation-heading" className="nola-settings-heading">{t('session.processingGroup')}</h4>
          <Field className="nola-settings-field nola-language-pair-field">
            <ModelAvailabilityLabel label={t('shellUi.languageDirection')} hint={t('shellUi.languageDirectionHint')} />
            <LanguageDirectionSelect source={config.sourceLanguage} target={config.targetLanguage} sourceCodes={sourceLanguages} targetCodes={targetLanguages} unavailable={unavailable} requiredModels={requiredModels} disabled={settingsDisabled}
              sourceLabel={t('screen.sourceLanguage')} targetLabel={t('screen.targetLanguage')}
              onSourceChange={value => {
                const targets = targetsFor(value)
                const target = targets.includes(config.targetLanguage) ? config.targetLanguage : targets[0] ?? config.targetLanguage
                saveChanges({ sourceLanguage: value, targetLanguage: target })
              }} onTargetChange={value => patch('targetLanguage', value)}
              onSwap={canSwap ? () => saveChanges({ sourceLanguage: config.targetLanguage, targetLanguage: config.sourceLanguage }) : undefined} />
          </Field>
          {select('screen-processing', t('session.pipeline'), processingMode, [{ value: 'default', label: t('session.followDefault') }, { value: 'cascade', label: t('screen.cascade') }], value => patch('processingMode', value as 'default' | 'cascade'))}
          <TextProcessingSceneField scene="screen" model={modelBinding ?? ''} disabled={settingsDisabled} />
          {select('screen-font', t('screen.fontFamily'), fonts.includes(config.fontFamily) ? config.fontFamily : 'system', [
            { value: 'system', label: t('screen.systemFont') },
            ...fonts.map(value => ({ value, label: value })),
          ], value => patch('fontFamily', value))}
          {processingMode === 'cascade' && select('screen-ocr-model', t('screen.ocrTitle'), ocrBinding, ocrModels, value => void selectOcr(value))}
          {processingMode === 'cascade' && select('screen-model', t('session.translationModel'), config.model || models[0]?.binding || '', [...models.map(model => ({ value: model.binding, label: model.name })), ...pendingModels.mt], value => patch('model', value))}
        </FieldGroup>
      </CardContent>
    </Card>
    <Card data-slot="screen-settings" className="nola-section-card nola-settings-card">
      <CardContent className="nola-settings-content">
        <FieldGroup className="nola-settings-fields" role="region" aria-labelledby="screen-ocr-heading">
          <h4 id="screen-ocr-heading" className="nola-settings-heading">{t('screen.ocrSettings')}</h4>
          {select('screen-capture-mode', t('suite.captureMode'), captureMode, ['cursor', 'regions', 'window'].map(value => ({ value, label: t(`suite.${value as 'cursor' | 'regions' | 'window'}`) })), value => void changeTarget(value as ScreenConfig['captureMode']))}
          {captureMode === 'window' && select('screen-target-window', t('suite.selectWindow'), windowId, sources.map(source => ({ value: source.id, label: source.name })), value => void changeTarget('window', value), <>
            <Button variant="bare" size="icon-sm" aria-label={t('screen.refresh')} tooltip={t('screen.refresh')} onClick={() => setSourceRefresh(value => value + 1)}><RefreshCw /></Button>
            {windowId && editArea}
          </>)}
          {captureMode === 'regions' && <Field className="nola-settings-field"><FieldLabel htmlFor="screen-preset">{t('screen.regions')}</FieldLabel>
            <InputGroup className="has-disabled:opacity-100">
              <Select value={selectedPreset?.id ?? 'draft'} disabled={areaActionsDisabled} onValueChange={id => { if (id) void run({ action: 'loadPreset', id }, !canStop) }}>
                <SelectTrigger id="screen-preset" className="h-full flex-1 border-0 bg-transparent focus-visible:-outline-offset-2!">
                  <SelectValue>{selectedPreset?.name ?? t('screen.presetDraft')}</SelectValue>
                </SelectTrigger>
                <SelectContent><SelectGroup><SelectItem value="draft">{t('screen.presetDraft')}</SelectItem>{presets.map(preset => <SelectItem value={preset.id} key={preset.id}>{preset.name}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>
              <InputGroupAddon align="inline-end" className="shrink-0 cursor-default gap-0 py-0">
                {editArea}
                <Menu.Root>
                  <Tooltip>
                    <TooltipTrigger render={<Menu.Trigger render={<Button variant="bare" size="icon-sm" aria-label={t('screen.presetManage')} disabled={areaActionsDisabled}><MoreHorizontal /></Button>} />} />
                    <TooltipContent>{t('screen.presetManage')}</TooltipContent>
                  </Tooltip>
                  <Menu.Portal>
                    <Menu.Positioner className="z-dropdown" align="end" sideOffset={4}>
                      <Menu.Popup data-slot="dropdown-menu-content" className="min-w-40 rounded-nola-ui-xl bg-overlay p-1 text-overlay-foreground shadow-overlay">
                        <Menu.Item className={presetMenuItem} disabled={!config.regions.length || config.reviewRequired} onClick={() => openPresetDialog('save')}><Save className="size-4" />{t('screen.presetSave')}</Menu.Item>
                        {selectedPreset && <>
                          <Menu.Item className={presetMenuItem} onClick={() => openPresetDialog('rename')}><Pencil className="size-4" />{t('screen.presetRename')}</Menu.Item>
                          <Menu.Item className={`${presetMenuItem} text-destructive`} onClick={() => selectedPreset && api && void deferDelete([selectedPreset.id], async () => {
                            if (pendingConfig.current && !await configurationWrites) return
                            try { accept(await api.command({ action: 'deletePreset', id: selectedPreset.id })) }
                            catch (cause) { reportCommandError(cause, 'deletePreset') }
                          }, selectedPreset.name)}><Trash2 className="size-4" />{t('screen.presetDelete')}</Menu.Item>
                        </>}
                      </Menu.Popup>
                    </Menu.Positioner>
                  </Menu.Portal>
                </Menu.Root>
              </InputGroupAddon>
            </InputGroup>
          </Field>}
          {select('screen-ocr-mode', t('screen.ocrMode'), config.ocrMode, [
            { value: 'period', label: t('screen.ocrPeriod') },
            { value: 'analysis', label: t('screen.ocrAnalysis') },
            { value: 'trigger', label: t('screen.ocrTrigger'), isDisabled: window.nolaTranslator?.isWindows === false },
          ], value => patch('ocrMode', value as ScreenConfig['ocrMode']))}
          {config.ocrMode === 'period' && <Field className="nola-settings-field">
            <ChoiceLabel id="screen-intervalMs" label={t('screen.ocrInterval')} hint={liveText(language, 'intervalHint')} />
            <UnitNumberInput id="screen-intervalMs" unit="ms" min={100} max={100000} step={100}
              value={intervalInput ?? config.intervalMs} disabled={settingsDisabled}
              onBlur={() => setIntervalInput(undefined)} onChange={event => {
                setIntervalInput(event.currentTarget.value)
                const value = event.currentTarget.valueAsNumber
                if (Number.isInteger(value) && value >= 100 && value <= 100000) patch('intervalMs', value)
              }} />
          </Field>}
          <Field className="nola-settings-field">
            <ModelAvailabilityLabel label={t('screen.textChangeThreshold')} hint={t('screen.textChangeHint')} />
            <Input id="screen-text-threshold" type="number" min={0} max={100000} step={1} value={thresholdInput ?? config.textChangeThreshold}
              aria-label={t('screen.textChangeThreshold')} disabled={settingsDisabled}
              onBlur={() => setThresholdInput(undefined)} onChange={event => {
                setThresholdInput(event.currentTarget.value)
                if (event.currentTarget.validity.valid && Number.isFinite(event.currentTarget.valueAsNumber)) patch('textChangeThreshold', event.currentTarget.valueAsNumber)
              }} />
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
    <Dialog open={!!presetDialog} onOpenChange={open => { if (!open && !busy) setPresetDialog(undefined) }}>
      <DialogContent><DialogHeader><DialogTitle>{t(presetDialog === 'rename' ? 'screen.presetRename' : 'screen.presetSave')}</DialogTitle><DialogCloseButton disabled={busy} />
        <DialogDescription>{t('screen.presetSaveHint')}</DialogDescription></DialogHeader>
        <CardContent className="screen-preset-dialog">
          <Field><FieldLabel htmlFor="screen-preset-name">{t('screen.presetName')}</FieldLabel><Input id="screen-preset-name" value={presetName} maxLength={80} disabled={busy} onChange={event => setPresetName(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && presetName.trim()) { event.preventDefault(); void confirmPreset() } }} /></Field>
          <div className="screen-page__actions">
            {presetDialog === 'save' && selectedPreset && <Button variant="secondary" disabled={busy || !presetName.trim()} onClick={() => void confirmPreset(true)}>{t('screen.presetSaveAs')}</Button>}
            <Button disabled={busy || !presetName.trim()} onClick={() => void confirmPreset()}>{busy && <Spinner data-icon="inline-start" />}{t(presetDialog === 'rename' ? 'screen.presetRename' : presetDialog === 'save' && selectedPreset ? 'screen.presetUpdate' : 'screen.presetSave')}</Button>
          </div>
        </CardContent>
      </DialogContent>
    </Dialog>
  </div>
}
