import { inferenceGateway } from '@/bridge/model-gateway'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AssistantRuntimeProvider, SimpleImageAttachmentAdapter, SimpleTextAttachmentAdapter, CompositeAttachmentAdapter, useAui, useAuiState, useAuiEvent, useAssistantInstructions, AuiConfig, Tools, defineToolkit, useRemoteThreadListRuntime } from '@assistant-ui/react'
import { createLocalStorageAdapter } from '@assistant-ui/core/react'
import { AssistantChatTransport, useChatRuntime } from '@assistant-ui/ai-sdk'
import { lastAssistantMessageIsCompleteWithToolCalls, lastAssistantMessageIsCompleteWithApprovalResponses } from 'ai'
import { styledGenerativeUILibrary } from '@/components/assistant-ui/native/generative-ui'
import { useI18n } from '@/i18n'
import type { TranslationKey } from '@/i18n'
import { actions, stores, useStore } from '@/store'
import { customModelsOf } from '../../../shared/custom-models'
import { notifyError, notifyInfo } from '@/components/primitives/notify'
import { PageLoading } from '@/components/primitives/PageLoading'
import { AudioRecordingDictationAdapter } from './audio-dictation'
import type { PlaygroundConfig } from './demo-runtime'
import { createPlaygroundFetch, playgroundErrorKey } from './language-model-transport'
import { supportErrorCodeForCause } from '../../../shared/error-catalog'
import { callableModels, installedPlaygroundModels } from './installed-models'
import { resolveModelBinding, savedBindingOf, selectModelBinding, useAvailableModels, useGatewaySnapshot } from '@/available-models'
import { AudioAttachmentAdapter, VideoAttachmentAdapter } from './audio-attachment'
import { getBridge } from '@/store'
import { settingsPath, pathOf } from '@/routes'
import type { AgentWorkspaceSnapshot, WorkspaceAction } from '../../../shared/agent-workspace'
import { NativeAgentSurface, type WorkbenchPageProps } from './NativeAgentSurface'
import { bindVoiceThreads } from './voice-handoff'
import { createGenerativePresentationTools, nativePresentationTools } from './native-agent-tools'
import { synthesisVoiceRef } from '../../../shared/tts/settings-migration'
import type { TtsVoiceRef } from '../../../shared/tts/voice-ref'

const workbenchStorage = {
  getItem: async (key: string) => {
    const value = window.localStorage.getItem(key)
    const marker = 'formatted-messages:'
    const index = key.indexOf(marker)
    if (value && index !== -1) {
      const datesKey = `${key.slice(0, index)}message-dates:${key.slice(index + marker.length)}`
      try {
        const stored = JSON.parse(value) as { messages: { id: string }[] }
        const dates = JSON.parse(window.localStorage.getItem(datesKey) ?? '{}') as Record<string, string>
        let changed = false
        for (const message of stored.messages) {
          if (!dates[message.id]) { dates[message.id] = new Date().toISOString(); changed = true }
        }
        if (changed) {
          window.localStorage.setItem(datesKey, JSON.stringify(dates))
          window.dispatchEvent(new Event('nola-workbench-dates'))
        }
      } catch (error) { console.error('[workbench.message-dates]', error) }
    }
    return value
  },
  setItem: async (key: string, value: string) => {
    const marker = 'formatted-messages:'
    const index = key.indexOf(marker)
    if (index !== -1) {
      const datesKey = `${key.slice(0, index)}message-dates:${key.slice(index + marker.length)}`
      try {
        const previous = JSON.parse(window.localStorage.getItem(key) ?? '{"messages":[]}') as { messages: { id: string }[] }
        const next = JSON.parse(value) as { messages: { id: string }[] }
        const dates = JSON.parse(window.localStorage.getItem(datesKey) ?? '{}') as Record<string, string>
        const oldIds = new Set(previous.messages.map(message => message.id))
        for (const message of next.messages) if (!oldIds.has(message.id) && !dates[message.id]) dates[message.id] = new Date().toISOString()
        window.localStorage.setItem(datesKey, JSON.stringify(dates))
        window.dispatchEvent(new Event('nola-workbench-dates'))
      } catch (error) { console.error('[workbench.message-dates]', error) }
    }
    window.localStorage.setItem(key, value)
  },
  removeItem: async (key: string) => {
    const marker = 'formatted-messages:'
    const index = key.indexOf(marker)
    if (index !== -1) window.localStorage.removeItem(`${key.slice(0, index)}message-dates:${key.slice(index + marker.length)}`)
    window.localStorage.removeItem(key)
  },
}
// This desktop transport forwards schemas instead of relying on a server-side generative compiler.
const agentTools = defineToolkit({
  ...nativePresentationTools,
  ...createGenerativePresentationTools(styledGenerativeUILibrary),
})

class WorkbenchSpeechSynthesisAdapter {
  constructor(private readonly getSelection: () => { modelId: string; voiceRef: TtsVoiceRef; target: string }, private readonly t: (key: TranslationKey) => string,
    private readonly reportError: (error: unknown) => void) {}

  speak(text: string) {
    let status: { type: 'running' } | { type: 'ended'; reason: 'finished' | 'cancelled' | 'error'; error?: unknown } = { type: 'running' }
    const subscribers = new Set<() => void>()
    let audioContext: AudioContext | undefined
    let source: AudioBufferSourceNode | undefined
    const isEnded = () => status.type === 'ended'
    const notify = (reason: 'finished' | 'cancelled' | 'error', error?: unknown) => {
      if (isEnded()) return
      status = { type: 'ended', reason, error }
      for (const subscriber of subscribers) subscriber()
      if (reason === 'error') this.reportError(error)
    }
    const requestId = crypto.randomUUID()
    const utterance = {
      get status() { return status },
      cancel: () => {
        void inferenceGateway()?.cancel?.(requestId).catch(() => undefined)
        try { source?.stop() } catch { /* The source may not have started. */ }
        void audioContext?.close().catch(() => undefined)
        notify('cancelled')
      },
      subscribe: (callback: () => void) => {
        subscribers.add(callback)
        if (isEnded()) queueMicrotask(callback)
        return () => { subscribers.delete(callback) }
      },
    }
    void (async () => {
      const { modelId, voiceRef, target } = this.getSelection()
      if (!modelId) throw new Error(this.t('workbench.ttsDefaultModelMissing'))
      audioContext = new AudioContext()
      await audioContext.resume()
      const gateway = inferenceGateway()
      if (!gateway?.infer) throw new Error(this.t('workbench.runtimeUnavailable'))
      const result = await gateway.infer({ id: requestId, model: modelId, kind: 'tts', text, voiceRef, target })
      if (isEnded()) return
      if (!result.audio) throw new Error(this.t('workbench.noAudioResult'))
      const samples = await audioContext.decodeAudioData(await (await fetch(result.audio)).arrayBuffer())
      if (isEnded()) return
      source = audioContext.createBufferSource()
      source.buffer = samples
      source.connect(audioContext.destination)
      source.addEventListener('ended', () => {
        notify('finished')
        void audioContext?.close().catch(() => undefined)
      }, { once: true })
      source.start()
    })().catch(error => {
      void audioContext?.close().catch(() => undefined)
      notify('error', error)
    })
    return utterance
  }
}

export interface AgentInstructionsProps { active: boolean }
export interface DictationLifecycleProps { adapter: AudioRecordingDictationAdapter }
function DictationLifecycle({ adapter }: DictationLifecycleProps) {
  useAuiEvent('threads.selectionChanged', () => adapter.dispose())
  return null
}
function AgentInstructions({ active }: AgentInstructionsProps) {
  useAssistantInstructions({ disabled: !active, instruction: 'You are the Nola Translator assistant. Reply in the user\'s language. For complex work, use update_plan or update_tasks to show actual progress. Use create_artifact for downloadable documents, show_code_diff for code previews and show_math for derivations. Use the present tool for requested dashboards, charts, tables and other visual interfaces. When the user asks for a visual example or preview, including asking whether you can create one, render a concrete example with present instead of only describing it. Never claim that a preview or visual interface is displayed unless you actually called present. Use prompt_user when you need a structured choice or confirmation from the user. Use registered tools to list models, transcribe audio, translate text and synthesize speech. Use the terminal only when needed for the selected project, with user approval. Never claim an unregistered tool was executed.' })
  return null
}

export function WorkbenchPage(props: WorkbenchPageProps) {
  const { t } = useI18n()
  const [snapshot, setSnapshot] = useState<AgentWorkspaceSnapshot | null>(null)
  const [snapshotSettled, setSnapshotSettled] = useState(false)
  useGatewaySnapshot()
  const [pendingActions, setPendingActions] = useState(0)
  const onAction = useCallback(async (action: WorkspaceAction) => {
    const api = getBridge()?.app.agentWorkspace
    if (!api) return false
    setPendingActions(count => count + 1)
    try { setSnapshot(await api(action)); return true }
    catch (error) { notifyError(t('workbench.workspaceActionFailed'), { cause: error }); return false }
    finally { setPendingActions(count => count - 1) }
  }, [t])
  useEffect(() => { void onAction({ action: 'snapshot' }).finally(() => setSnapshotSettled(true)) }, [onAction])
  if (!snapshotSettled) return <PageLoading />
  return <WorkbenchChat {...props} key={snapshot?.selectedProject ?? 'standalone'} snapshot={snapshot} onAction={onAction} busy={pendingActions > 0} />
}

export interface WorkbenchChatProps extends WorkbenchPageProps {
  snapshot: AgentWorkspaceSnapshot | null
  onAction: (action: WorkspaceAction) => Promise<boolean>
  busy: boolean
}
function WorkbenchChat({ snapshot, onAction, busy, ...page }: WorkbenchChatProps) {
  const { t } = useI18n()
  const settings = useStore(stores.settings, state => state.settings)
  const resources = useStore(stores.models, state => state.resources)
  const credentials = useStore(stores.models, state => state.credentials)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const profiles = useMemo(() => settings ? customModelsOf(settings.translation) : [], [settings])
  const available = useAvailableModels()
  const playground = useMemo(() => installedPlaygroundModels(resources, settings, credentials, t), [resources, settings, credentials, t])
  const models = useMemo(() => callableModels(available, playground), [available, playground])
  const modelCatalog = useMemo(() => [...models, ...playground.filter(model => model.id.startsWith('resource:') && resources.some(resource => `resource:${resource.resourceId}` === model.id && ['recognitionModel', 'translationModel', 'ttsModel'].includes(resource.kind)) && !models.some(item => item.id === model.id && item.kind === model.kind))], [models, playground, resources])
  const modelsRef = useRef(models)
  modelsRef.current = models
  const [config, setConfig] = useState<PlaygroundConfig>({ model: '', kind: 'llm', effort: 'auto', source: 'auto', target: 'zh', projectId: snapshot?.selectedProject ?? null })
  const [requestRunning, setRequestRunning] = useState(false)
  const [nextConfig, setNextConfig] = useState<PlaygroundConfig | null>(null)
  const applyConfig = useCallback((next: PlaygroundConfig) => {
    setConfig(next)
    if (next.model === config.model && next.kind === config.kind) return
    const batch = models.some(model => model.id === next.model && model.kind === next.kind && model.batchSpeech)
    if (settings && next.model && !batch) void selectModelBinding(next.kind, next.model, settings).catch(error => notifyError(t('errors.settingsSaveFailed'), { cause: error }))
  }, [config.model, config.kind, models, settings, t])

  // Keep tool continuations on the original model while editing the next message.
  useEffect(() => {
    if (!requestRunning && nextConfig) {
      applyConfig(nextConfig)
      setNextConfig(null)
    }
  }, [requestRunning, nextConfig, applyConfig])

  const [memories, setMemories] = useState<string[]>(() => { try { const saved: unknown = JSON.parse(localStorage.getItem('nola.playground.memories') || '[]'); return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : [] } catch { return [] } })
  const memoriesRef = useRef(memories)
  memoriesRef.current = memories
  useEffect(() => {
    if (!settings || requestRunning || nextConfig) return
    const saved = config.model || savedBindingOf(config.kind, settings)
    const resolution = resolveModelBinding(config.kind, saved, available[config.kind])
    const batch = models.find(model => model.batchSpeech && model.kind === config.kind && model.id === saved)
    const selected = batch ?? models.find(model => model.kind === config.kind && model.id === resolution.binding)
    if (config.model !== (selected?.id ?? '') || config.images !== selected?.images) {
      setConfig(previous => ({ ...previous, model: selected?.id ?? '', images: selected?.images }))
      if (!batch && resolution.replaced && config.model) notifyInfo(t('gateway.modelSwitched', { name: resolution.replaced.name }))
    }
  }, [settings, models, available, requestRunning, nextConfig, config.kind, config.model, config.images, t])
  const configRef = useRef(config)
  configRef.current = config
  const transport = useMemo(() => new AssistantChatTransport({ api: '/nola-chat', fetch: createPlaygroundFetch(() => configRef.current, t, () => memoriesRef.current, () => modelsRef.current) }), [t])
  const threadAdapter = useMemo(() => {
    const adapter = createLocalStorageAdapter({ storage: workbenchStorage, prefix: snapshot?.selectedProject ? `nola.local-call:project:${snapshot.selectedProject}:` : 'nola.local-call:' })
    return {
      ...adapter,
      list: async () => {
        const result = await adapter.list()
        const threads = await Promise.all(result.threads.map(async thread => {
          if (thread.custom?.createdAt) return thread
          const custom = { ...thread.custom, createdAt: new Date().toISOString() }
          await adapter.updateCustom!(thread.remoteId, custom)
          return { ...thread, custom }
        }))
        return { ...result, threads }
      },
      initialize: (threadId: string, options?: { custom?: Record<string, unknown> }) =>
        adapter.initialize(threadId, { ...options, custom: { ...options?.custom, createdAt: new Date().toISOString() } }),
    }
  }, [])
  const videoAttachments = useMemo(() => new VideoAttachmentAdapter(), [])
  const attachments = useMemo(() => new CompositeAttachmentAdapter([new SimpleImageAttachmentAdapter(), new SimpleTextAttachmentAdapter(), new AudioAttachmentAdapter(), videoAttachments]), [videoAttachments])
  const audioAttachments = useMemo(() => new CompositeAttachmentAdapter([new AudioAttachmentAdapter(), videoAttachments]), [videoAttachments])
  const speech = useMemo(() => new WorkbenchSpeechSynthesisAdapter(() => {
    const selected = configRef.current
    const ready = modelsRef.current.find(model => model.kind === 'tts' && (selected.kind === 'tts' ? model.id === selected.model : model.id.startsWith('resource:')))
    const current = settingsRef.current
    return { modelId: ready?.id ?? '', voiceRef: selected.kind === 'tts' && selected.voiceRef
      ? selected.voiceRef : current ? synthesisVoiceRef(current) : { kind: 'engine-default' },
      target: selected.kind === 'tts' ? selected.target : current?.translation.targetLanguage ?? 'zh' }
  }, t,
  error => notifyError(t('workbench.readAloudErrorTitle'), {
    cause: error,
    description: t('workbench.readAloudErrorDescription'),
    action: { label: t('workbench.readAloudErrorAction'), onPress: () => { void actions.settings.openMainPage(pathOf('models')).catch(cause => notifyError(t('workbench.actionFailed'), { cause })) } },
  })), [t])
  const feedback = useMemo(() => ({ submit() { /* LocalRuntime retains the preview feedback state. */ } }), [])
  const runtimeRef = useRef<ReturnType<typeof useChatRuntime> | null>(null)
  const dictationRequestId = useRef<string | null>(null)
  const audioDictation = useMemo(() => new AudioRecordingDictationAdapter(async data => {
    if (config.kind !== 'asr') {
      const asr = models.find(model => model.kind === 'asr')
      const gateway = inferenceGateway()
      if (!asr || !gateway?.infer) throw new Error(t('workbench.noAsr'))
      const id = crypto.randomUUID()
      dictationRequestId.current = id
      try { return (await gateway.infer({ id, model: asr.id, kind: 'asr', audio: data.url })).text }
      finally { if (dictationRequestId.current === id) dictationRequestId.current = null }
    }
    runtimeRef.current?.thread.append({ role: 'user', content: [{ type: 'file', mimeType: data.mimeType, data: data.url, filename: `${t('workbench.recording')}.wav` }] })
  }, error => notifyError(t('workbench.micErrorTitle'), {
    cause: error,
    description: t('workbench.micErrorDescription'),
    action: { label: t('workbench.micErrorAction'), onPress: () => { void actions.settings.openMainPage(settingsPath('audio')).catch(cause => notifyError(t('workbench.actionFailed'), { cause })) } },
  }), () => {
    if (dictationRequestId.current) void inferenceGateway()?.cancel?.(dictationRequestId.current).catch(() => undefined)
    dictationRequestId.current = null
  }), [config.model, config.kind, settings, models, t])
  useEffect(() => () => audioDictation.dispose(), [audioDictation])
  useEffect(() => { if (!page.active) audioDictation.dispose() }, [page.active, audioDictation])
  const runtime = useRemoteThreadListRuntime({
    adapter: threadAdapter,
    runtimeHook: () => useChatRuntime({
      transport,
      onError: cause => {
        if (cause.name === 'AbortError') return
        const config = configRef.current
        const message = cause.message
        if (message === 'NOLA_IMAGE_PROJECTOR_DOWNLOAD_STARTED') {
          notifyInfo(t('workbench.imageProjectorDownloadTitle'), { description: t('workbench.imageProjectorDownloadStarted') })
          return
        }
        if (message === 'NOLA_IMAGE_PROJECTOR_DOWNLOAD_FAILED' || /mmproj|vision projector|视觉投影文件/i.test(message)) {
          notifyError(t('workbench.imageProjectorMissingTitle'), { description: t('workbench.imageProjectorMissingDetail') })
          return
        }
        const detailKey = (['noModels', 'runtimeUnavailable', 'asrNeedsAudio', 'imageUnsupported', 'noAudioResult',
          'configureFirst', 'mediaPreparationError', 'videoUnsupported', 'videoExtractFailed'] as const)
          .find(key => message === t(`workbench.${key}`))
        const detail = detailKey ? t(`workbench.${detailKey}`)
          : config.kind === 'tts' && /returned no audio/i.test(message) ? t('workbench.localTtsNoAudio')
            : supportErrorCodeForCause(message) === 'ERR-999' ? t(playgroundErrorKey(config)) : undefined
        notifyError(t('workbench.actionFailed'), { cause, description: detail })
      },
      sendAutomaticallyWhen: state => configRef.current.kind === 'llm' && (lastAssistantMessageIsCompleteWithToolCalls(state) || lastAssistantMessageIsCompleteWithApprovalResponses(state)),
      adapters: { attachments: config.kind === 'asr' ? audioAttachments : config.images || config.kind === 'llm' ? attachments : undefined, feedback, speech,
        dictation: audioDictation },
    }),
  })
  runtimeRef.current = runtime
  useEffect(() => {
    if (!page.active) return
    return bindVoiceThreads(runtime, threadAdapter, cause => notifyError(t('workbench.actionFailed'), { cause }))
  }, [page.active, runtime, threadAdapter, t])
  const agentConfig = useMemo(() => AuiConfig({ tools: Tools({ toolkit: config.kind === 'llm' ? agentTools : defineToolkit({}) }) }), [config.kind])
  const draft = nextConfig ?? config
  const placeholder = t(draft.kind === 'asr' ? 'workbench.asrPrompt' : draft.kind === 'tts' ? 'workbench.ttsPrompt'
    : draft.kind === 'mt' ? draft.images ? 'workbench.imagePrompt' : 'workbench.mtPrompt' : 'workbench.prompt')
  const openConfiguration = () => { void actions.settings.openMainPage('#/model-gateway').catch(error => notifyError(t('workbench.actionFailed'), { cause: error })) }
  return <AssistantRuntimeProvider runtime={runtime} config={agentConfig}>
    <div className="flex h-full min-h-0 flex-col">
    <WorkbenchRequestLifecycle onRunningChange={setRequestRunning} />
    <AgentInstructions active={config.kind === 'llm'} />
    <DictationLifecycle adapter={audioDictation} />
    <NativeAgentSurface {...page} config={draft} profiles={profiles} models={models} modelCatalog={modelCatalog} onConfigure={openConfiguration}
      onChange={requestRunning ? setNextConfig : applyConfig}
      snapshot={snapshot} onAction={onAction} busy={busy} placeholder={draft.model ? placeholder : t('workbench.noModels')}
      memories={memories} onMemories={next => { try { localStorage.setItem('nola.playground.memories', JSON.stringify(next)); setMemories(next) } catch (error) { notifyError(t('workbench.actionFailed'), { cause: error }) } }} />
    </div>
  </AssistantRuntimeProvider>
}


/** Freeze the current request's model and apply catalog repairs only after it completes. */
function WorkbenchRequestLifecycle({ onRunningChange }: { onRunningChange: (running: boolean) => void }) {
  const running = useAuiState(state => state.thread.isRunning || !!state.composer.submission)
  useEffect(() => { onRunningChange(running) }, [running, onRunningChange])
  return null
}
