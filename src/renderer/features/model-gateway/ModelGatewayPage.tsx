import { RunActionLabel } from '@/components/primitives/RunActionLabel'
import { EmptyState } from '@/components/ui/empty'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Activity, ArrowLeft, CircleHelp, Copy, Eye, EyeOff, RotateCcw, Settings2 } from 'lucide-react'
import { useI18n, type TranslationKey } from '@/i18n'
import { useRoute } from '@/routes'
import { getBridge, stores, updateSettings, useStore } from '@/store'
import { requestFeatureStart } from '@/components/primitives/FeatureActivityNotice'
import { PageHeader } from '@/components/primitives'
import { PageLoading } from '@/components/primitives/PageLoading'
import { notifyError, notifyInfo, notifySuccess, notifyWarning } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CodeBlock, CodeBlockActions, CodeBlockHeader, CodeBlockTitle } from '@/components/ui/code-block'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import type { GatewayCapability, ModelGatewaySnapshot } from '../../../shared/model-gateway'
import { gatewayConcurrency, gatewayStartupHint, bindingIsLocal, normalizeModelBinding } from '../../../shared/model-gateway'
import { SUPPORT_ERROR_CATALOG, supportErrorCodeForCause } from '../../../shared/error-catalog'
import { gatewayModelBinding, modelEnablePatch } from '../../../shared/model-policy'
import { defaultDesktopS2s, desktopS2sChoices, isDirectTranslator, type DesktopS2sModel } from '../../../shared/live-translation'
import { synthesisVoiceRef } from '../../../shared/tts/settings-migration'
import { SettingSelect } from '../settings/SettingsControls'
import { reportSettingsFailure } from '../settings/settingsErrorChannel'
import { RealtimePipelineLabel, realtimeS2sName } from '../workspace/RealtimePipelineSelect'
import { ModelAvailabilityLabel } from '../workspace/ModelAvailabilityLabel'
import { languageName } from '../../../shared/languages'
import { useModelOptions } from '@/model-options'
import { buildConfiguredCloudModels } from '../../../shared/model-availability'
import { gatewayBindingPatch, modelAvailabilityLabel } from '@/available-models'
import { installedPlaygroundModels } from '../workbench/installed-models'
import { isModelReady } from '../../../shared/model-capabilities'
import { modelEngines } from '../../../shared/model-engines'
import { runtimeReady } from '../models/model-fit'
import { engineNames } from '../models/preview/local-preview-catalog'

const CAPABILITIES: GatewayCapability[] = ['asr', 'mt', 'tts', 'llm', 'ocr']
const PUBLIC_CAPABILITIES = ['asr', 'mt', 'tts'] as const
const CASCADE_MODELS = ['asr', 'mt', 'tts', 'fallback', 'llm', 'ocr'] as const
const DIRECT_MODELS = ['s2s', 'llm', 'ocr'] as const
const REQUESTS_PATH = '#/model-gateway/requests'

function ModelStatusDot({ status, hint }: { status: TranslationKey; hint?: string }) {
  const { t } = useI18n()
  const label = t(status)
  const color = status === 'gateway.ready' || status === 'gateway.cloudConfigured' ? 'bg-emerald-600 dark:bg-emerald-400'
    : status === 'gateway.modelLoadFailed' || status === 'gateway.startupFailed' ? 'bg-danger'
    : status === 'gateway.loading' || status === 'gateway.starting' || status === 'gateway.stopping' ? 'bg-blue-500'
    : status === 'gateway.modelNotReady' || status === 'gateway.modelNotLoaded' || status === 'gateway.pending' || status === 'gateway.modelStopped' ? 'bg-amber-500'
    : 'bg-muted-foreground/65'
  return <Tooltip>
    <TooltipTrigger render={<span role="img" tabIndex={0} aria-label={label}
      className="inline-grid size-4 shrink-0 cursor-help place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring" />}>
      <span aria-hidden="true" className={`size-2 rounded-full ${color}`} />
    </TooltipTrigger>
    <TooltipContent>{label}{hint && <span>{hint}</span>}</TooltipContent>
  </Tooltip>
}

async function createExampleHighlighter() {
  const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
    import('shiki/core'),
    import('shiki/engine/javascript'),
  ])
  return createHighlighterCore({
    themes: [import('shiki/themes/github-light.mjs'), import('shiki/themes/github-dark.mjs')],
    langs: [import('shiki/langs/shellscript.mjs'), import('shiki/langs/javascript.mjs')],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  })
}

let exampleHighlighter: ReturnType<typeof createExampleHighlighter> | undefined

function GatewayExample({ code, language, copyLabel, onCopy }: {
  code: string; language: 'shellscript' | 'javascript'; copyLabel: string; onCopy: () => void
}) {
  const [highlighted, setHighlighted] = useState<{ code: string; language: string; content: ReactNode } | null>(null)
  useEffect(() => {
    let active = true
    exampleHighlighter ??= createExampleHighlighter()
    void exampleHighlighter.then(highlighter => {
      const { tokens } = highlighter.codeToTokens(code, { lang: language, themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: false })
      if (active) setHighlighted({ code, language, content: tokens.map((line, lineIndex) => <span key={lineIndex}>{line.map((token, tokenIndex) =>
        <span key={tokenIndex} style={token.htmlStyle as CSSProperties} className="text-(--shiki-light) dark:text-(--shiki-dark)">{token.content}</span>,
      )}{lineIndex < tokens.length - 1 ? '\n' : null}</span>) })
    }).catch(() => {})
    return () => { active = false }
  }, [code, language])
  return <CodeBlock>
    <CodeBlockHeader>
      <CodeBlockTitle>{language === 'shellscript' ? 'curl' : 'JavaScript'}</CodeBlockTitle>
      <CodeBlockActions>
      <Button variant="bare" size="icon-sm" aria-label={copyLabel} tooltip={copyLabel} onClick={onCopy}>
        <Copy aria-hidden="true" />
      </Button>
    </CodeBlockActions>
    </CodeBlockHeader>
    <pre data-slot="code-block-content" tabIndex={0} dir="ltr" className="model-gateway-code type-code"><code>{highlighted?.code === code && highlighted.language === language ? highlighted.content : code}</code></pre>
  </CodeBlock>
}

export function ModelGatewayPage() {
  const { t, language } = useI18n()
  const { back, gatewayRequests, navigate } = useRoute()
  const settings = useStore(stores.settings, state => state.settings)
  const settingsLoadError = useStore(stores.settings, state => state.loadError)
  const modelOptions = useModelOptions(
    settings ? gatewayModelBinding(settings, 'asr') : undefined,
    settings ? gatewayModelBinding(settings, 'mt') : undefined,
  )
  const runtimes = useStore(stores.settings, state => state.runtimes)
  const resources = useStore(stores.models, state => state.resources)
  const credentials = useStore(stores.models, state => state.credentials)
  const api = getBridge()?.gateway
  const [snapshot, setSnapshot] = useState<ModelGatewaySnapshot | null>(null)
  const [pendingSettings, setPendingSettings] = useState(0)
  const [runtimeBusy, setRuntimeBusy] = useState(false)
  const [keyBusy, setKeyBusy] = useState(false)
  const [key, setKey] = useState<string | null>(null)
  const [rotating, setRotating] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const page = useRef<HTMLDivElement>(null)
  const gatewayScrollTop = useRef(0)
  const requestsButton = useRef<HTMLButtonElement>(null)
  const returningFromRequests = useRef(false)
  useLayoutEffect(() => {
    const scroller = page.current?.closest<HTMLElement>('.nola-main')
    if (scroller) scroller.scrollTop = gatewayRequests ? 0 : gatewayScrollTop.current
    if (!gatewayRequests && returningFromRequests.current) {
      requestsButton.current?.focus({ preventScroll: true })
      returningFromRequests.current = false
    }
  }, [gatewayRequests])
  const retrySnapshot = useRef<() => void>(() => undefined)
  const reportedLoadFailure = useRef(false)
  const reportLoadFailure = useCallback((error: unknown) => {
    if (reportedLoadFailure.current) return
    reportedLoadFailure.current = true
    notifyError(t('notice.load'), { description: t('gateway.startupStatusUnavailable'),
      cause: error,
      action: {
        label: t('gateway.refresh'),
        onPress: () => {
          reportedLoadFailure.current = false
          retrySnapshot.current()
        },
      },
    })
  }, [t])
  const refresh = useCallback(async () => {
    if (!api) return
    setLoadFailed(false)
    try {
      setSnapshot(await api.snapshot())
      reportedLoadFailure.current = false
    } catch (error) {
      console.error('[gateway.snapshot]', error)
      setLoadFailed(true)
      reportLoadFailure(error)
    }
  }, [api, reportLoadFailure])
  useEffect(() => { retrySnapshot.current = () => { void refresh() } }, [refresh])
  const reportedUnavailable = useRef(false)
  useEffect(() => {
    if (!api) {
      if (!reportedUnavailable.current) notifyError(t('gateway.unavailable'))
      reportedUnavailable.current = true
      return
    }
    reportedUnavailable.current = false
    let alive = true
    let receivedChange = false
    const unsubscribe = api.onChanged(value => {
      receivedChange = true
      if (alive) {
        setSnapshot(value)
        setLoadFailed(false)
        reportedLoadFailure.current = false
      }
    })
    void api.snapshot().then(value => {
      if (alive && !receivedChange) setSnapshot(value)
      if (alive) { setLoadFailed(false); reportedLoadFailure.current = false }
    }).catch(error => {
      console.error('[gateway.snapshot]', error)
      if (alive && !receivedChange) { setLoadFailed(true); reportLoadFailure(error) }
    })
    return () => { alive = false; unsubscribe() }
  }, [api, reportLoadFailure, t])
  const performanceMonitorButton = api?.openPerformanceMonitor && <Button variant="secondary" onClick={() => {
    void api.openPerformanceMonitor?.().catch(error => notifyError(t('notice.window'), { cause: error }))
  }}>
    {t('windows.performanceMonitor')}
  </Button>
  const requestsLink = <Button ref={requestsButton} variant="secondary" onClick={() => {
    gatewayScrollTop.current = page.current?.closest<HTMLElement>('.nola-main')?.scrollTop ?? 0
    returningFromRequests.current = true
    navigate(REQUESTS_PATH)
  }}>{t('gateway.requestLog')}</Button>
  if (api && !loadFailed && (!snapshot || (!gatewayRequests && !settings && !settingsLoadError))) return <PageLoading />
  if (gatewayRequests) return <div ref={page} className="model-gateway-page">
    <PageHeader title={t('gateway.requestLog')} subtitle={t('gateway.requestLogDescription')} actions={
      <Button variant="secondary" onClick={() => {
        if (returningFromRequests.current) back()
        else navigate('#/model-gateway')
      }}>
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />{t('suite.back')}
      </Button>
    } />
    {snapshot ? snapshot.requests.length > 0 ? (
      <ul className="model-gateway-requests" aria-label={t('gateway.requestLog')}>
        {snapshot.requests.map(request => <li key={request.id}>
          <div className="model-gateway-request-info">
            <div className="model-gateway-request-heading">
              <span>{t(`gateway.${request.kind}`)}</span>
              <time dateTime={new Date(request.startedAt).toISOString()}>
                {new Date(request.startedAt).toLocaleString(language)}
              </time>
            </div>
            <span className="model-gateway-request-model">{request.model}</span>
          </div>
          <div className="model-gateway-request-result">
            <Badge variant={request.status === 'completed' ? 'success' : 'secondary'}>
              {t(`gateway.${request.status}`)}
            </Badge>
            {request.durationMs !== undefined && <span className="type-muted tabular-nums">
              {t('gateway.duration', { value: request.durationMs })}
            </span>}
          </div>
        </li>)}
      </ul>
    ) : <EmptyState icon={Activity} label={t('gateway.noRequests')} /> : null}
  </div>
  if (!api || !settings || !snapshot) return <div ref={page} className="model-gateway-page">
    <PageHeader title={t('nav.modelGateway')} subtitle={t('gateway.pageDescription')} actions={<>{requestsLink}{performanceMonitorButton}</>} />
  </div>
  const config = settings.modelGateway
  const configuredS2sModel = defaultDesktopS2s(settings)
  const translationMode = configuredS2sModel ? 's2s' : settings.realtime?.desktopS2sModel === null
    ? 'cascade' : settings.realtime?.defaultPipeline ?? 'cascade'
  const speechToSpeech = translationMode === 's2s'
  const s2sChoices = desktopS2sChoices(settings, credentials)
  const s2sReady = !!configuredS2sModel && s2sChoices.includes(configuredS2sModel)
  const selectS2s = (model?: DesktopS2sModel) => updateSettings({ realtime: isDirectTranslator(model)
    ? { desktopS2sModel: model }
    : { desktopS2sModel: undefined, defaultPipeline: 's2s', s2sModel: model ?? null } })
  const rows = speechToSpeech ? DIRECT_MODELS : CASCADE_MODELS
  // Keep installed models visible even when they cannot be selected yet.
  const disabledReasons = new Map<string, string>()
  for (const resource of resources) {
    if (!resource.installed) continue
    const id = `resource:${resource.resourceId}`
    const engine = modelEngines(resource)[0]
    if (!engine) disabledReasons.set(id, t('modelConfig.unsupportedLoader'))
    else if ((resource.kind === 'recognitionModel' || resource.kind === 'translationModel') && !isModelReady(resource)) {
      disabledReasons.set(id, t('modelConfig.configureFirst'))
    } else if (runtimeReady(resource, engine, runtimes?.local) === false) {
      disabledReasons.set(id, t('modelConfig.runtimeUnavailable', { engine: engineNames[engine] }))
    }
  }
  const localChoices = installedPlaygroundModels(resources, settings, credentials, t).filter(model => bindingIsLocal(model.id))
  const configured = buildConfiguredCloudModels(settings, credentials)
  const providerNames: Record<string, string> = {
    'cloud:aliyun': t('modelsSettingsUi.aliyunAsr'), 'cloud:deepseek': 'DeepSeek ASR',
    'cloud:minimax': t('settings.providerMiniMax'), 'cloud:microsoft': t('settings.providerMicrosoft'),
    'cloud:mymemory': t('settings.providerMyMemory'), 'cloud:google': t('settings.providerGoogle'),
    'cloud:index-translate': t('settings.providerIndexTranslate'),
  }
  const choices = CAPABILITIES.flatMap(kind => {
    const options = [
      ...localChoices.filter(model => model.kind === kind),
      ...(kind === 'ocr' ? resources.filter(resource => resource.kind === 'ocrModel' && resource.installed).map(resource => ({ id: `resource:${resource.resourceId}`, name: resource.name, kind: 'ocr' as const })) : []),
      ...configured[kind].map(model => ({ id: model.binding, name: providerNames[model.binding] ?? model.name, kind })),
    ]
    const seen = new Set<string>()
    return options.filter(option => !seen.has(option.id) && !!seen.add(option.id))
  })
  /**
   * The binding the gateway loads for a capability. An empty stored field falls back to what the
   * business settings name, so a profile written before the gateway owned loading keeps working.
   */
  const gatewayBinding = (kind: GatewayCapability) => gatewayModelBinding(settings, kind)
  const fallbackBinding = () => normalizeModelBinding('mt', config.mtFallbackModel)
  const concurrencyResource = (kind: GatewayCapability) => resources.find(item => `resource:${item.resourceId}` === gatewayBinding(kind))
  const concurrencyFor = (kind: GatewayCapability) => gatewayConcurrency(gatewayBinding(kind), config.concurrency?.[kind], concurrencyResource(kind))
  const targetLanguages = [...new Set(modelOptions.translationTargetLanguages)]
  const directLoad = config.loadMode === 'direct'
  const running = (!directLoad || snapshot.loadMode !== 'on-demand')
    && (snapshot.state === 'running' || snapshot.state === 'starting')
  const changing = runtimeBusy || snapshot.state === 'starting' || snapshot.state === 'stopping'
  const perform = async (action: () => Promise<unknown>, operation: 'action' | 'runtime' | 'settings' | 'key' = 'action') => {
    if (operation === 'settings') setPendingSettings(count => count + 1)
    if (operation === 'runtime') setRuntimeBusy(true)
    if (operation === 'key') setKeyBusy(true)
    try { await action() } catch (error) {
      console.error('[gateway.action]', error)
      if (error instanceof Error && error.message.includes('S2S_CONFIGURATION_MISSING')) {
        notifyError(t('session.s2sModelRequired'))
        return
      }
      if (operation === 'settings') {
        reportSettingsFailure(t('notice.save'), error)
        return
      }
      notifyError(t('gateway.actionFailed'), { cause: error })
    }
    finally {
      if (operation === 'settings') setPendingSettings(count => count - 1)
      if (operation === 'runtime') setRuntimeBusy(false)
      if (operation === 'key') setKeyBusy(false)
    }
  }
  const copy = (value: string) => perform(async () => { await navigator.clipboard.writeText(value); notifySuccess(t('gateway.copied')) })
  /** Point a capability at a model: the gateway field, never the business session default. */
  const selectModel = async (kind: GatewayCapability, model: string) => {
    if (model === '__disabled__') {
      await updateSettings({ modelGateway: { [`${kind}Model`]: '', [kind]: false } })
      return
    }
    if (!choices.some(choice => choice.kind === kind && choice.id === model)) return
    const patch = gatewayBindingPatch(kind, model)
    const enabled = modelEnablePatch(settings, kind, model, true)
    await updateSettings({ ...patch, ...enabled, modelGateway: { ...patch.modelGateway, [kind]: true } })
  }
  const selectFallback = async (model: string) => {
    await updateSettings({ modelGateway: { mtFallbackModel: model === 'none' ? '' : normalizeModelBinding('mt', model) } })
  }
  const modelLabel = (row: (typeof rows)[number]) => {
    switch (row) {
      case 'asr': return t('modelConfig.recognition')
      case 'mt': return t('modelConfig.translation')
      case 'tts': return t('modelConfig.synthesis')
      case 's2s': return t('models.s2sModels')
      case 'fallback': return t('gateway.fallbackModel')
      default: return t(`gateway.${row}`)
    }
  }

  const concurrencyField = (row: GatewayCapability) => {
    const provider = concurrencyResource(row)?.provider
    const disabled = changing || provider === 'crisp-asr' || provider === 'crisp-tts'
    return (
      <Field key={row} data-disabled={disabled || undefined}>
        <FieldLabel htmlFor={`gateway-concurrency-${row}`}>{modelLabel(row)}</FieldLabel>
        <Input
          key={`${gatewayBinding(row)}:${concurrencyFor(row)}`}
          id={`gateway-concurrency-${row}`}
          type="number"
          min={1}
          step={1}
          disabled={disabled}
          defaultValue={concurrencyFor(row)}
          onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          onBlur={event => {
            const input = event.currentTarget
            const value = input.valueAsNumber
            if (!Number.isSafeInteger(value) || value < 1) {
              input.value = String(concurrencyFor(row))
              notifyWarning(t('gateway.invalidConcurrency'))
              return
            }
            if (value === concurrencyFor(row)) return
            void perform(() => updateSettings({ modelGateway: { concurrency: { [row]: value } } }), 'settings')
              .then(() => {
                if (input.value !== String(value)) return
                const saved = stores.settings.getState().settings?.modelGateway.concurrency?.[row]
                input.value = String(gatewayConcurrency(gatewayBinding(row), saved, concurrencyResource(row)))
              })
          }}
        />
      </Field>
    )
  }

  const modelPicker = (row: (typeof rows)[number]) => {
    if (row === 's2s') return (
      <SettingSelect
        id="gateway-model-s2s"
        ariaLabel={modelLabel(row)}
        isDisabled={changing || !s2sChoices.length}
        value={s2sReady ? configuredS2sModel ?? '' : ''}
        options={[
          { value: '', label: t('gateway.modelNoneShort') },
          ...s2sChoices.map(value => ({ value, label: realtimeS2sName(value, language) })),
        ]}
        onChange={value => {
          void perform(() => selectS2s(s2sChoices.find(item => item === value)), 'settings')
        }}
      />
    )

    const fallback = row === 'fallback'
    const kind = fallback ? 'mt' : row
    const binding = fallback ? fallbackBinding() : config[kind] ? gatewayBinding(kind) : ''
    const options = choices.filter(choice => choice.kind === kind)
    const empty = fallback ? 'none' : '__disabled__'
    const emptyLabel = t(fallback ? 'gateway.fallbackNone' : 'gateway.proxyDisabled')
    return (
      <Select value={binding || empty} disabled={changing} onValueChange={value => {
        if (value && !disabledReasons.has(value)) void perform(() => fallback ? selectFallback(value) : selectModel(kind, value), 'settings')
      }}>
        <SelectTrigger id={`gateway-model-${row}`} aria-label={t('gateway.selectModel', { name: modelLabel(row) })}>
          <SelectValue detail={disabledReasons.get(binding)}>{binding ? options.find(choice => choice.id === binding)?.name ?? t('gateway.modelNoneShort') : emptyLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={empty}>{emptyLabel}</SelectItem>
            {options.map(choice => <SelectItem key={choice.id} value={choice.id} disabled={disabledReasons.has(choice.id)} detail={disabledReasons.get(choice.id)}>{choice.name}</SelectItem>)}
          </SelectGroup>
        </SelectContent>
      </Select>
    )
  }

  const modelStatus = (row: (typeof rows)[number]) => {
    if (row === 'fallback') return null
    if (row === 's2s') {
      return s2sReady
        ? <ModelStatusDot status="gateway.cloudConfigured" hint={t('session.s2sSessionHint')} />
        : <ModelStatusDot status="suite.textNotConfigured" />
    }
    if (!config[row]) return null
    const binding = gatewayBinding(row)
    if (!binding) return <ModelStatusDot status="suite.textNotConfigured" />
    const service = snapshot.services[row]
    const state = running && service?.model === binding ? service.state : undefined
    if (state === 'failed') return <ModelStatusDot status="gateway.modelLoadFailed" />
    if (!bindingIsLocal(binding)) {
      const configured = snapshot.availableModels?.[row]?.some(model => model.binding === binding)
      return <ModelStatusDot status={configured ? 'gateway.cloudConfigured'
        : snapshot.availableModels ? 'suite.textNotConfigured' : 'gateway.modelNotReady'} />
    }
    const label = state === 'ready' ? 'gateway.ready'
      : modelAvailabilityLabel(row, binding, settings, resources, snapshot, state === 'pending' || state === 'loading')
    const idle = label === 'gateway.modelNotReady' && !directLoad && concurrencyResource(row)?.installed
    return <ModelStatusDot status={idle ? 'gateway.pending' : label} />
  }

  const address = running
    ? snapshot.address.replace('://0.0.0.0', '://127.0.0.1')
    : `http://127.0.0.1:${config.port}/v2`
  const example = (kind: typeof PUBLIC_CAPABILITIES[number]) => {
    const base = address.replace(/\/v2\/?$/, '').replace(/\/$/, '')
    if (kind === 'asr') return `curl ${base}/v2/audio/transcriptions \\\n  -H "Authorization: Bearer YOUR_API_KEY" \\\n  -F "model=nola-asr" -F "file=@audio.wav"`
    if (kind === 'tts') return `curl ${base}/v2/audio/speech \\\n  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ model: 'nola-tts', input: 'Hello', language: config.targetLanguage, voice_ref: synthesisVoiceRef(settings), response_format: 'wav' })}' --output speech.wav`
    return `curl ${base}/v2/chat/completions \\\n  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ model: 'nola-mt', messages: [{ role: 'user', content: 'Hello' }], translation_options: { source_lang: 'auto', target_lang: config.targetLanguage } })}'`
  }
  const realtimeExample = `import WebSocket from 'ws';
import { readFileSync } from 'node:fs';

const socket = new WebSocket('${address.replace(/^http/, 'ws').replace(/\/v2\/?$/, '').replace(/\/$/, '')}/v2/realtime?model=nola-asr', {
  headers: { Authorization: 'Bearer YOUR_API_KEY' },
});
socket.on('message', data => console.log(JSON.parse(data.toString())));
socket.on('open', async () => {
  socket.send(JSON.stringify({ type: 'session.update', session: {
    input_audio_format: 'pcm', sample_rate: 16000,
    turn_detection: { type: 'server_vad', silence_duration_ms: 800 },
  } }));
  const audio = readFileSync('audio.pcm');
  for (let offset = 0; offset < audio.length; offset += 6400) {
    socket.send(JSON.stringify({ type: 'input_audio_buffer.append',
      audio: audio.subarray(offset, offset + 6400).toString('base64'),
    }));
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  socket.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
  socket.send(JSON.stringify({ type: 'session.finish' }));
});`

  return (
    <div ref={page} className="model-gateway-page">
      <PageHeader title={t('nav.modelGateway')} subtitle={t('gateway.pageDescription')} actions={<>
        {requestsLink}
        {performanceMonitorButton}
        {directLoad && <Button
          variant={running ? 'danger' : 'default'}
          disabled={pendingSettings > 0 || changing}
          onClick={() => void perform(async () => {
            if (!running && speechToSpeech && (!configuredS2sModel || !s2sReady)) {
              notifyWarning(t('session.s2sModelRequired'))
              return
            }
            if (!running && config.externalEnabled === false && !speechToSpeech && !CAPABILITIES.some(kind => config[kind])) {
              notifyWarning(t('gateway.noCapability'))
              return
            }
            const result = running ? await api.stop() : await requestFeatureStart(() => api.start(), 'model-gateway')
            if (!result) return
            setSnapshot(result)
            const failed = CAPABILITIES.filter(kind => result.services[kind]?.state === 'failed')
            if (running) {
              if (result.state === 'stopped') notifyInfo(t('gateway.stoppedNotice'))
              else if (result.state === 'failed') notifyError(t('notice.stop'), { cause: result.errorCode })
            } else if (failed.length) {
              const service = result.services[failed[0]]!
              const code = supportErrorCodeForCause(service.errorCode ?? service.error)
              const oom = code === 'ERR-999' && /out of memory|\boom\b|cuda.*alloc/i.test(service.error ?? '')
              const detail = t(code !== 'ERR-999' ? SUPPORT_ERROR_CATALOG[code].messageKey
                : oom ? 'gateway.memoryFailed' : 'gateway.serviceFailed')
              notifyError(t('notice.start'), {
                description: [t('gateway.startupFailedService', { service: failed.map(kind => t(`gateway.${kind}`)).join(' / ') }),
                  /\{\w+\}/.test(detail) ? t('gateway.serviceFailed') : detail].join('\n'),
                supportCode: oom ? 'MDL-020' : code,
              })
            } else if (result.state === 'failed') {
              notifyError(t('gateway.startupFailed'), { description: t(gatewayStartupHint(result.errorCode)) })
            } else if (result.state === 'running') notifySuccess(t('gateway.startedNotice'))
          }, 'runtime')}
        >
          <RunActionLabel active={running} busy={changing} />
        </Button>}
      </>} />

      <Card className="nola-section-card nola-settings-card" role="region" aria-labelledby="gateway-runtime-title">
        <CardHeader>
          <CardTitle id="gateway-runtime-title">{t('gateway.runtimeSettings')}</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="nola-settings-fields model-gateway-fields">
            <Field>
              <RealtimePipelineLabel />
              <SettingSelect
                ariaLabel={t('session.pipeline')}
                isDisabled={changing}
                value={translationMode}
                options={[
                  { value: 'cascade', label: t('session.cascade') },
                  { value: 's2s', label: t('session.directSpeech') },
                ]}
                onChange={value => {
                  if (value !== 'cascade' && value !== 's2s') return
                  void perform(async () => {
                    if (value === 'cascade') await updateSettings({ realtime: { defaultPipeline: value, desktopS2sModel: undefined } })
                    else {
                      const saved = settings.realtime?.s2sModel
                      await selectS2s(saved && s2sChoices.includes(saved) ? saved : s2sChoices[0])
                      if (!s2sChoices.length) notifyWarning(t('session.s2sModelRequired'))
                    }
                  }, 'settings')
                }}
              />
            </Field>
            <Field>
              <ModelAvailabilityLabel label={t('gateway.loadMode')} hint={<>
                <p>{t('gateway.onDemandHint')}</p>
                <p>{t('gateway.directLoadHint')}</p>
              </>} />
              <SettingSelect
                ariaLabel={t('gateway.loadMode')}
                isDisabled={changing}
                value={config.loadMode ?? 'on-demand'}
                options={[
                  { value: 'on-demand', label: t('gateway.onDemand') },
                  { value: 'direct', label: t('gateway.directLoad') },
                ]}
                onChange={loadMode => {
                  if (loadMode === 'on-demand' || loadMode === 'direct') {
                    void perform(() => updateSettings({ modelGateway: { loadMode } }), 'settings')
                  }
                }}
              />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Dialog>
        <Card className="nola-section-card nola-settings-card" role="region" aria-labelledby="gateway-models-title">
          <CardHeader>
            <CardTitle id="gateway-models-title">{t('gateway.model')}</CardTitle>
            <CardAction>
              <DialogTrigger render={<Button size="sm" variant="secondary" />}>
                {t('gateway.concurrencySettings')}
              </DialogTrigger>
            </CardAction>
          </CardHeader>
          <CardContent>
            <FieldGroup
              className="nola-settings-fields model-gateway-fields"
            >
              {rows.map(row => (
                <Field key={row}>
                  <div className="model-gateway-model-heading">
                    <FieldLabel htmlFor={`gateway-model-${row}`} title={modelLabel(row)}>{modelLabel(row)}</FieldLabel>
                    {modelStatus(row)}
                  </div>
                  {modelPicker(row)}
                </Field>
              ))}
            </FieldGroup>
          </CardContent>
        </Card>
        <DialogContent className="model-gateway-concurrency-dialog">
          <DialogHeader>
            <DialogCloseButton />
            <div className="settings-row__title">
              <DialogTitle>{t('gateway.concurrencySettings')}</DialogTitle>
              <Button
                variant="bare"
                size="icon-xs"
                aria-label={t('common.info')}
                tooltip={t('gateway.concurrencyHint')}
              >
                <CircleHelp aria-hidden="true" />
              </Button>
            </div>
          </DialogHeader>
          <FieldGroup className="model-gateway-concurrency-fields">
            {(speechToSpeech ? (['llm', 'ocr'] as const) : CAPABILITIES).map(concurrencyField)}
          </FieldGroup>
        </DialogContent>
      </Dialog>

      <Card
        className="nola-section-card nola-settings-card"
        role="region"
        aria-labelledby="gateway-external-title"
      >
        <CardHeader>
          <CardTitle id="gateway-external-title">{t('gateway.externalApi')}</CardTitle>
          <CardAction>
            <Switch
              aria-labelledby="gateway-external-title"
              checked={config.externalEnabled !== false}
              disabled={changing}
              onCheckedChange={externalEnabled => void perform(
                () => updateSettings({ modelGateway: { externalEnabled } }), 'settings',
              )}
            >
              <SwitchThumb />
            </Switch>
          </CardAction>
        </CardHeader>
        <CardContent className="model-gateway-api">
          <FieldGroup className="nola-settings-fields model-gateway-fields">
            <Field>
              <FieldLabel htmlFor="gateway-address">{t('gateway.address')}</FieldLabel>
              <Dialog>
                <InputGroup>
                  <InputGroupInput id="gateway-address" readOnly dir="ltr" value={address} />
                  <InputGroupAddon align="inline-end">
                    <DialogTrigger
                      render={<Button
                        variant="bare"
                        size="icon-sm"
                        aria-label={t('gateway.connectionSettings')}
                        tooltip={t('gateway.connectionSettings')}
                      />}
                    >
                      <Settings2 aria-hidden="true" />
                    </DialogTrigger>
                    <Button
                      variant="bare"
                      size="icon-sm"
                      aria-label={t('gateway.copy')}
                      tooltip={t('gateway.copy')}
                      onClick={() => void copy(address)}
                    >
                      <Copy aria-hidden="true" />
                    </Button>
                  </InputGroupAddon>
                </InputGroup>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{t('gateway.connectionSettings')}</DialogTitle>
                    <DialogCloseButton />
                  </DialogHeader>
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="gateway-host">{t('gateway.network')}</FieldLabel>
                      <SettingSelect
                        id="gateway-host"
                        ariaLabel={t('gateway.network')}
                        value={config.host}
                        isDisabled={changing}
                        options={[
                          { value: '127.0.0.1', label: t('gateway.loopback') },
                          { value: '0.0.0.0', label: t('gateway.lan') },
                        ]}
                        onChange={host => {
                          if (host === '127.0.0.1' || host === '0.0.0.0') {
                            void perform(() => updateSettings({ modelGateway: { host } }), 'settings')
                          }
                        }}
                      />
                      {config.host === '0.0.0.0' && <FieldDescription>{t('gateway.lanHint')}</FieldDescription>}
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="gateway-port">{t('gateway.port')}</FieldLabel>
                      <Input
                        key={config.port}
                        id="gateway-port"
                        type="number"
                        min={1024}
                        max={65535}
                        disabled={changing}
                        defaultValue={config.port}
                        onBlur={event => {
                          const input = event.currentTarget
                          const port = input.valueAsNumber
                          if (!Number.isInteger(port) || port < 1024 || port > 65535) {
                            input.value = String(config.port)
                            notifyWarning(t('gateway.invalidPort'))
                          } else if (port !== config.port) {
                            void perform(() => updateSettings({ modelGateway: { port } }), 'settings').then(() => {
                              if (input.value === String(port)) {
                                input.value = String(stores.settings.getState().settings?.modelGateway.port ?? config.port)
                              }
                            })
                          }
                        }}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="gateway-target">{t('gateway.targetLanguage')}</FieldLabel>
                      <Select
                        value={config.targetLanguage}
                        disabled={changing}
                        onValueChange={targetLanguage => {
                          if (targetLanguage) void perform(() => updateSettings({ modelGateway: { targetLanguage } }), 'settings')
                        }}
                      >
                        <SelectTrigger id="gateway-target"><SelectValue>{languageName(config.targetLanguage, language)}</SelectValue></SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {targetLanguages.map(code => <SelectItem key={code} value={code}>{languageName(code, language)}</SelectItem>)}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  </FieldGroup>
                </DialogContent>
              </Dialog>
            </Field>
            <Field>
              <FieldLabel htmlFor="gateway-key">{t('gateway.key')}</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id="gateway-key"
                  readOnly
                  dir="ltr"
                  type={key === null ? 'password' : 'text'}
                  value={key ?? '••••••••••••••••'}
                />
                <InputGroupAddon align="inline-end">
                  <Button
                    variant="bare"
                    size="icon-sm"
                    disabled={keyBusy}
                    aria-label={t(key === null ? 'gateway.reveal' : 'gateway.hide')}
                    tooltip={t(key === null ? 'gateway.reveal' : 'gateway.hide')}
                    onClick={() => {
                      if (key !== null) setKey(null)
                      else void perform(async () => setKey(await api.revealKey()), 'key')
                    }}
                  >
                    {key === null ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
                  </Button>
                  <Button
                    variant="bare"
                    size="icon-sm"
                    disabled={keyBusy}
                    aria-label={t('gateway.copy')}
                    tooltip={t('gateway.copy')}
                    onClick={() => void perform(async () => {
                      await navigator.clipboard.writeText(await api.revealKey())
                      notifySuccess(t('gateway.copied'))
                    }, 'key')}
                  >
                    <Copy aria-hidden="true" />
                  </Button>
                  <Button
                    variant="bare"
                    size="icon-sm"
                    disabled={keyBusy}
                    aria-label={t('gateway.rotate')}
                    tooltip={t('gateway.rotate')}
                    onClick={() => setRotating(true)}
                  >
                    <RotateCcw aria-hidden="true" />
                  </Button>
                </InputGroupAddon>
              </InputGroup>
            </Field>
          </FieldGroup>

          <section className="model-gateway-example" aria-labelledby="gateway-example-title">
            <h5 id="gateway-example-title" className="type-body text-foreground">
              <ModelAvailabilityLabel label={t('gateway.examples')} hint={t('gateway.examplesHint')} />
            </h5>
            <Tabs defaultValue="mt" className="model-gateway-example">
              <TabsList className="model-gateway-example-tabs" aria-labelledby="gateway-example-title">
                {PUBLIC_CAPABILITIES.map(kind => (
                  <TabsTrigger key={kind} value={kind}>{t(`gateway.${kind}`)}</TabsTrigger>
                ))}
                <Tooltip>
                  <TooltipTrigger render={<TabsTrigger value="realtime" />}>
                    <span>{t('gateway.realtime')}</span>
                    <CircleHelp aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <div className="model-gateway-example-hint">
                      <p>{t('gateway.realtimeHint')}</p>
                      <p>{t('gateway.realtimeBrowserHint')}</p>
                    </div>
                  </TooltipContent>
                </Tooltip>
              </TabsList>
              {PUBLIC_CAPABILITIES.map(kind => {
                const code = example(kind)
                return (
                  <TabsContent key={kind} value={kind}>
                    <GatewayExample
                      code={code}
                      language="shellscript"
                      copyLabel={t('gateway.copy')}
                      onCopy={() => void copy(code)}
                    />
                  </TabsContent>
                )
              })}
              <TabsContent value="realtime">
                <GatewayExample
                  code={realtimeExample}
                  language="javascript"
                  copyLabel={t('gateway.copy')}
                  onCopy={() => void copy(realtimeExample)}
                />
              </TabsContent>
            </Tabs>
          </section>
        </CardContent>
      </Card>

      <Dialog open={rotating} onOpenChange={setRotating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('gateway.rotateTitle')}</DialogTitle>
            <DialogDescription>{t('gateway.rotateDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRotating(false)}>{t('common.cancel')}</Button>
            <Button disabled={keyBusy} onClick={() => void perform(async () => {
              const nextKey = await api.rotateKey()
              if (key !== null) setKey(nextKey)
              setRotating(false)
            }, 'key')}>{t('gateway.rotate')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
