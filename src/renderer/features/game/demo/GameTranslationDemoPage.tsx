import { RunActionLabel } from '@/components/primitives/RunActionLabel'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleHelp, Crop, MoreHorizontal, Pause, Play } from 'lucide-react'
import { PageHeader } from '@/components/primitives'
import { PageLoading } from '@/components/primitives/PageLoading'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { gameComponentIssue } from '../GameTranslationNotice'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Menu } from '@base-ui/react/menu'
import { z } from 'zod'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogCloseButton } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { useMeetingTranslation } from '../../meeting/MeetingModePage'
import { useMeetingCopy } from '../../meeting/meeting-copy'
import { UnitNumberInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipHint, TooltipTrigger, useTooltipAnchor } from '@/components/ui/tooltip'
import { liveText } from '@/i18n/live-translation'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import type { GameCommand, GameSnapshot } from '../../../../shared/game-translation'
import { stores, useStore } from '@/store'
import { DEFAULT_SETTINGS } from '../../../../shared/settings'
import { screenTranslationModel, screenConfigSchema, screenRegionSetSchema, type ScreenConfig, type ScreenSource } from '../../../../shared/screen-translation'
import { TextProcessingSceneField } from '../../settings/text-processing/TextProcessingSceneField'
import { SettingSelect } from '../../settings/SettingsPage'
import { loadGameOcrArea } from '../game-ocr-area'
import { DemoScene, type Region } from './DemoScene'
import { pageText } from './page-copy'
import { sampleLanguages, sampleLine, type CapabilityState } from './session'
import { UnitySettings, useUnitySetup } from './UnitySettings'
import { unityText } from './unity-copy'

type Session = 'idle' | 'waiting' | 'translating' | 'ready' | 'paused'
const hookChannels = ['dialogue', 'alternate'] as const
const hookChannelSchema = z.enum(hookChannels)
type HookChannel = z.infer<typeof hookChannelSchema>
const codePages = ['auto', 'shift_jis', 'gbk', 'big5', 'utf-8'] as const
const codePageNames = ['Shift-JIS (932)', 'GBK (936)', 'Big5 (950)', 'UTF-8 (65001)']

const processes = [
  { id: 'lantern', name: 'Lantern Letters', exe: 'LanternLetters.exe' },
  { id: 'ppsspp', name: 'Glass Harbor Portable', exe: 'PPSSPPWindows64.exe' },
  { id: 'vita', name: 'Lantern Letters', exe: 'Vita3K.exe' },
  { id: 'ps2', name: 'Lantern Letters', exe: 'pcsx2-qt.exe' },
  { id: 'ps3', name: 'Lantern Letters', exe: 'rpcs3.exe' },
  { id: 'eden', name: 'Lantern Letters', exe: 'eden.exe' },
  { id: 'citron', name: 'Lantern Letters', exe: 'citron.exe' },
]

const controlHints = {
  stop: ['当前任务正在使用这项设置，停止画面翻译后可修改。', '目前工作正在使用這項設定，停止畫面翻譯後可修改。', 'This setting is in use. Stop game text translation to change it.', '翻訳中の設定です。画面翻訳を停止すると変更できます。', '현재 사용 중인 설정입니다. 화면 번역을 중지한 뒤 변경하세요.'],
  area: ['暂停画面翻译后可编辑识别区域。', '暫停畫面翻譯後可編輯辨識區域。', 'Pause game text translation to edit the capture area.', '画面翻訳を一時停止すると認識範囲を編集できます。', '화면 번역을 일시 정지한 뒤 인식 영역을 수정하세요.'],
  resume: ['继续画面翻译后可切换原文。', '繼續畫面翻譯後可切換原文。', 'Resume game text translation to toggle the original text.', '画面翻訳を再開すると原文表示を切り替えられます。', '화면 번역을 재개한 뒤 원문 표시를 전환하세요.'],
  voice: ['请先停止游戏语音翻译。', '請先停止遊戲語音翻譯。', 'Stop game voice translation first.', '先にゲーム音声翻訳を停止してください。', '게임 음성 번역을 먼저 중지하세요.'],
} as const

const presetKey = 'nola:game-area-presets:v1'
const regionSchema = z.object({ x: z.number().min(0).max(460), y: z.number().min(0).max(208), width: z.number().positive().max(460), height: z.number().positive().max(208) }).refine(r => r.x + r.width <= 460 && r.y + r.height <= 208)
const presetSchema = z.array(z.object({ id: z.string(), name: z.string().trim().min(1).max(80), regions: z.array(regionSchema).min(1) }))
type AreaPreset = z.infer<typeof presetSchema>[number]
function loadPresets(): AreaPreset[] {
  try { return presetSchema.parse(JSON.parse(localStorage.getItem(presetKey) ?? '[]')) } catch { return [] }
}

const settingsKey = 'nola:game-preview-settings:v1'
const settingsSchema = z.object({
  source: z.enum(['hook', 'ocr', 'unity']).default('hook'),
  interfaceEnabled: z.boolean().default(true),
  voiceEnabled: z.boolean().default(true),
  from: z.enum(['auto', ...sampleLanguages]).default('auto'),
  to: z.enum(sampleLanguages).default('zh'),
  captureMode: z.enum(['regions', 'window', 'cursor']).default('regions'),
  method: z.enum(['period', 'analysis', 'trigger']).default('period'),
  interval: z.number().int().min(100).max(100000).default(600),
  threshold: z.number().int().min(0).max(100000).default(3),
  hookDelay: z.number().int().min(0).max(5000).default(400),
  hookCodePage: z.enum(codePages).default('auto'),
  hookMaxLength: z.number().int().min(1).max(10000).default(1000),
  hookSources: z.record(z.string(), z.union([hookChannelSchema, z.array(hookChannelSchema)])
    .transform(value => typeof value === 'string' ? [value] : [...new Set(value)])).default({}),
  presetId: z.string().default('draft'),
})
type PreviewSettings = z.infer<typeof settingsSchema>

function loadSettings(): PreviewSettings {
  try { return settingsSchema.parse(JSON.parse(localStorage.getItem(settingsKey) ?? '{}')) }
  catch { return settingsSchema.parse({}) }
}

function Group({ title, actions, children }: { title: string; actions: ReactNode; children: ReactNode }) {
  return <FieldGroup className="nola-settings-fields" role="region" aria-label={title}>
    <div className="nola-settings-heading flex items-center justify-between gap-[var(--label-gap)]">
      <h4>{title}</h4>{actions}
    </div>
    {children}
  </FieldGroup>
}

function FieldHeading({ id, title, hint }: { id?: string; title: string; hint?: string }) {
  const { t } = useI18n()
  if (!hint) return <FieldLabel htmlFor={id}>{title}</FieldLabel>
  return <div className="settings-row__title">
    {id ? <FieldLabel htmlFor={id}>{title}</FieldLabel> : <span id="game-source-label">{title}</span>}
    <Tooltip>
      <TooltipTrigger delay={300} render={<Button variant="secondary" size="icon" className="settings-row__help min-h-6"
        aria-label={`${title} ${t('common.info')}`}><CircleHelp aria-hidden="true" /></Button>} />
      <TooltipContent sideOffset={3} className="settings-row__tooltip">{hint}</TooltipContent>
    </Tooltip>
  </div>
}

function NumberSetting({ id, title, value, min, max, disabled, onChange, hint, unit, lockHint }: {
  id: string; title: string; value: number; min: number; max: number
  disabled: boolean; onChange: (value: number) => void; hint?: string; unit?: 'ms'; lockHint?: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const { language } = useI18n()
  return <Field className="nola-settings-field" data-tooltip-text={lockHint}>
    <FieldHeading id={id} title={title} hint={hint} />
    <UnitNumberInput id={id} unit={unit} inputMode="numeric" min={min} max={max} disabled={disabled}
      value={draft ?? String(value)}
      onFocus={() => setDraft(String(value))}
      onChange={event => setDraft(event.currentTarget.value)}
      onBlur={event => {
        const input = event.currentTarget.value.trim()
        const next = Number(input)
        if (input && Number.isInteger(next) && next >= min && next <= max) {
          if (value !== next) onChange(next)
        } else if (draft !== null) notifyError(pageText(language, 'invalidNumber').replace('{min}', String(min)).replace('{max}', String(max)), { supportCode: 'ARG-001' })
        setDraft(null)
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          event.preventDefault()
          event.currentTarget.value = String(value)
          event.currentTarget.blur()
        }
      }} />
  </Field>
}

function hookText(line: string, codePage: PreviewSettings['hookCodePage']) {
  if (codePage === 'auto' || codePage === 'utf-8') return line
  return new TextDecoder(codePage).decode(new TextEncoder().encode(line))
}

export default function GameTranslationDemoPage({ capability = 'ready' }: { capability?: CapabilityState } = {}) {
  const { t, language } = useI18n()
  const bridge = getBridge()
  const gameApi = bridge?.gameTranslation
  const desktop = !!bridge
  const loadsGameSnapshot = desktop && typeof gameApi?.snapshot === 'function' && typeof gameApi.onChanged === 'function'
  const [gameSnapshotFailed, setGameSnapshotFailed] = useState(false)
  const label = (key: Parameters<typeof pageText>[1]) => pageText(language, key)
  const [settings, setSettings] = useState(loadSettings)
  const windows = window.nolaTranslator?.isWindows !== false
  const requiresPortal = window.nolaTranslator?.requiresPortal
  const unsupportedMode = (mode: PreviewSettings['source']) =>
    mode === 'hook' && !windows || mode === 'ocr' && requiresPortal
  const source = unsupportedMode(settings.source) ? (requiresPortal ? 'unity' : 'ocr') : settings.source
  const method = !windows && settings.method === 'trigger' ? 'period' : settings.method
  const { from, to, captureMode, interval, threshold, hookDelay, hookCodePage, hookMaxLength, hookSources,
    interfaceEnabled, voiceEnabled } = settings
  const appSettings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const voice = useMeetingTranslation('game', desktop && voiceEnabled)
  const voiceLabel = useMeetingCopy()
  const interfaceModel = screenTranslationModel(screenConfigSchema.parse({}), appSettings)
  const [voiceCommandPending, setVoiceCommandPending] = useState(false)
  const unity = useUnitySetup(source === 'unity', from, to)
  const [unityOriginal, setUnityOriginal] = useState(false)
  function changeSettings(patch: Partial<PreviewSettings>) {
    if (desktop && gameSnapshot?.discovery && (patch.source || patch.from || patch.to || patch.hookDelay !== undefined || patch.hookMaxLength !== undefined || patch.hookCodePage)) {
      void runGame({ action: 'stop' })
    }
    const next = { ...settings, source, method, ...patch }
    setSettings(next)
    try { localStorage.setItem(settingsKey, JSON.stringify(next)) }
    catch { notifyError(label('settingsSaveFailed')) }
  }
  const [hookProcess, setHookProcess] = useState('')
  const [ocrWindow, setOcrWindow] = useState('')
  const [gameSnapshot, setGameSnapshot] = useState<GameSnapshot>()
  const hookEncodingAvailable = !desktop || gameSnapshot?.hookEncodingAvailable === true
  const [targets, setTargets] = useState<ScreenSource[]>([])
  const [gameBusy, setGameBusy] = useState(false)
  const pendingGameCommand = useRef(false)
  const gameRevision = useRef(0)
  const sourceRequest = useRef(0)
  const [ocrConfig, setOcrConfig] = useState<ScreenConfig>(() => screenConfigSchema.parse({}))
  const [fixedArea, setFixedArea] = useState(loadGameOcrArea)
  const selectedChannels: string[] = desktop
    ? gameSnapshot?.selectedThreadIds ?? gameSnapshot?.threads?.filter(thread => thread.selected).map(thread => thread.id) ?? []
    : hookSources[hookProcess] ?? []
  const [textPicker, setTextPicker] = useState<{ channels?: string[]; startAfterConfirm: boolean }>()
  const pickerChannels = textPicker?.channels ?? selectedChannels
  const softwarePopupActive = useRef(false)
  const pendingTextPicker = useRef<typeof textPicker>(undefined)
  function showTextPicker(picker: NonNullable<typeof textPicker>) {
    if (softwarePopupActive.current) pendingTextPicker.current = picker
    else setTextPicker(picker)
  }
  const [session, setSession] = useState<Session>('idle')
  const demoSession = session
  const realRunning = desktop && !!gameSnapshot && gameSnapshot.status !== 'idle' && gameSnapshot.status !== 'error' && !gameSnapshot.discovery
  const running = source === 'unity' ? desktop ? !!unity.snapshot && unity.snapshot.status !== 'idle' : demoSession !== 'idle' : desktop ? !!realRunning : demoSession !== 'idle'
  const currentSession: Session = !desktop ? demoSession : source === 'unity'
    ? !running ? 'idle' : unity.snapshot?.status === 'paused' ? 'paused' : unity.snapshot?.applied ? 'ready' : 'waiting'
    : !realRunning ? 'idle' : gameSnapshot?.status === 'paused' ? 'paused'
      : gameSnapshot?.lines.some(line => line.status === 'translating') ? 'translating'
        : gameSnapshot?.lines.some(line => line.status === 'ready') || gameSnapshot?.screen?.blocks.some(block => block.status === 'ready') ? 'ready' : 'waiting'
  useEffect(() => {
    if (!desktop || typeof gameApi?.snapshot !== 'function' || typeof gameApi.onChanged !== 'function') return
    let live = true
    let changed = false
    const unsubscribe = gameApi.onChanged(value => { changed = true; gameRevision.current++; if (live) setGameSnapshot(value) })
    void gameApi.snapshot().then(value => { if (live && !changed) setGameSnapshot(value) }).catch(error => {
      if (!live || changed) return
      setGameSnapshotFailed(true)
      notifyError(t('notice.load'), { cause: error })
    })
    return () => { live = false; unsubscribe() }
  }, [desktop, gameApi])
  useEffect(() => {
    if (!desktop || typeof gameApi?.sources !== 'function' || source === 'unity') return
    let live = true
    const request = ++sourceRequest.current
    void gameApi.sources().then(value => { if (live && request === sourceRequest.current) setTargets(value.filter(item => item.kind === 'window')) }).catch(error => { if (live && request === sourceRequest.current) notifyError(t('notice.windows'), { cause: error }) })
    return () => { live = false; sourceRequest.current++ }
  }, [desktop, gameApi, source])
  useEffect(() => {
    if (gameSnapshot?.screen?.config) setOcrConfig(gameSnapshot.screen.config)
  }, [gameSnapshot?.screen?.config])
  useEffect(() => {
    const screen = gameSnapshot?.screen
    if (!screen || screen.config.captureMode !== 'regions' || screen.status === 'editing' || screen.status === 'error' || screen.config.reviewRequired) return
    setFixedArea(screenRegionSetSchema.parse(screen.config))
  }, [gameSnapshot?.screen?.config, gameSnapshot?.screen?.status, gameSnapshot?.screen?.regionConfirmationId])
  useEffect(() => {
    if (!desktop || !gameSnapshot || gameSnapshot.status === 'idle' || gameSnapshot.status === 'error' ||
      gameSnapshot.source !== 'hook' && gameSnapshot.source !== 'ocr') return
    const actualSource = gameSnapshot.source
    setSettings(previous => previous.source === actualSource ? previous : { ...previous, source: actualSource })
  }, [desktop, gameSnapshot?.status, gameSnapshot?.source])
  useEffect(() => {
    if (!desktop || !gameSnapshot) return
    if (gameSnapshot.source === 'hook' && gameSnapshot.sourceId) setHookProcess(gameSnapshot.sourceId)
    if (gameSnapshot.source === 'ocr' && gameSnapshot.screen?.config.captureMode === 'window' && gameSnapshot.screen.config.sourceId) {
      setOcrWindow(gameSnapshot.screen.config.sourceId)
    }
  }, [desktop, gameSnapshot?.source, gameSnapshot?.sourceId, gameSnapshot?.screen?.config.sourceId, gameSnapshot?.screen?.config.captureMode])
  async function runGame(command: GameCommand): Promise<GameSnapshot | undefined> {
    if (!desktop || typeof gameApi?.command !== 'function' || pendingGameCommand.current) return
    pendingGameCommand.current = true
    setGameBusy(true)
    const revision = gameRevision.current
    try {
      const result = await gameApi.command(command)
      if (revision === gameRevision.current) setGameSnapshot(result)
      if (!result.error && !result.screen?.error) {
        if (command.action === 'startHook' && !result.discovery && result.status === 'running' ||
          command.action === 'startOcr' && (result.screen?.status === 'running' || result.screen?.status === 'waiting')) notifySuccess(label('translationStarted'))
        else if (command.action === 'pause' && result.status === 'paused') notifySuccess(label('paused'))
        else if (command.action === 'resume' && result.status === 'running') notifySuccess(label('translationResumed'))
        else if (command.action === 'stop' && running && result.status === 'idle') notifySuccess(label('translationStopped'))
      }
      return result
    } catch (error) { notifyError(t(gameComponentIssue(error) ?? 'suite.actionFailed'), { cause: error }); return undefined }
    finally { pendingGameCommand.current = false; setGameBusy(false) }
  }
  const softwareTrigger = useRef<HTMLButtonElement>(null)
  const textPickerTrigger = useRef<HTMLButtonElement>(null)
  const regionTrigger = useRef<HTMLButtonElement>(null)
  const startTrigger = useRef<HTMLButtonElement>(null)
  const [presets, setPresets] = useState(loadPresets)
  const presetId = presets.some(item => item.id === settings.presetId) ? settings.presetId : 'draft'
  const [regions, setRegions] = useState<Region[]>(() => presets.find(item => item.id === presetId)?.regions ?? [])
  const [presetDialog, setPresetDialog] = useState<'save' | 'rename' | 'delete'>()
  const [presetName, setPresetName] = useState('')
  const selectedPreset = presets.find(item => item.id === presetId)
  const dirty = !!selectedPreset && JSON.stringify(selectedPreset.regions) !== JSON.stringify(regions)
  function openPreset(action: 'save' | 'rename' | 'delete') {
    setPresetName(selectedPreset?.name ?? '')
    setPresetDialog(action)
  }
  function commitPreset(copy = false) {
    const name = presetName.trim()
    const id = copy ? crypto.randomUUID() : selectedPreset?.id ?? crypto.randomUUID()
    if (presetDialog !== 'delete' && presets.some(item => item.id !== id && item.name === name)) {
      notifyError(t('screen.presetNameExists')); return
    }
    const next = presetDialog === 'delete' ? presets.filter(item => item.id !== presetId)
      : [...presets.filter(item => item.id !== id), { id, name, regions: presetDialog === 'rename' ? selectedPreset!.regions : regions }]
    try { localStorage.setItem(presetKey, JSON.stringify(presetSchema.parse(next))) }
    catch { notifyError(t('screen.presetFailed')); return }
    setPresets(next)
    changeSettings({ presetId: presetDialog === 'delete' ? 'draft' : id })
    setPresetDialog(undefined)
    notifySuccess(t(presetDialog === 'delete' ? 'common.done' : 'suite.saved'))
  }
  const [capture, setCapture] = useState<{ id: number; kind: 'ocr'; startAfterConfirm: boolean } | null>(null)
  const captureId = useRef(0)
  const [step, setStep] = useState(-1)
  const [publishedStep, setPublishedStep] = useState(-1)
  const process = source === 'hook' ? hookProcess : ocrWindow
  const softwareOptions = desktop
    ? targets.flatMap(item => source !== 'hook' ? [{ id: item.id, name: item.name }]
      : item.processLabel ? [{ id: item.id, name: item.processLabel }] : [])
    : processes.map(item => ({ id: item.id, name: source === 'hook' ? item.exe || item.name : item.name }))
  const selected = source === 'hook' || source === 'ocr' && captureMode === 'window'
    ? softwareOptions.find(item => item.id === process) : undefined
  const triggeredOcr = source === 'ocr' && method === 'trigger'
  const periodicOcr = source === 'ocr' && method === 'period'
  const { handlers: hintHandlers, anchor, close: closeHint } = useTooltipAnchor()
  const hintIndex = language === 'zh-CN' ? 0 : language === 'zh-TW' || language === 'zh-HK' ? 1 : language === 'ja' ? 3 : language === 'ko' ? 4 : 2
  const lockHint = running ? controlHints.stop[hintIndex] : undefined
  const areaHint = running && currentSession !== 'paused' ? controlHints.area[hintIndex] : undefined
  useEffect(closeHint, [closeHint, running, currentSession === 'paused'])
  const fieldsDisabled = running || !!capture || gameBusy || source === 'unity' && unity.busy
  const textDelay = source === 'hook' ? hookDelay : 450
  useEffect(() => {
    if (desktop) return
    if (session === 'translating') {
      const timer = window.setTimeout(() => {
        setPublishedStep(step)
        setSession('ready')
      }, 240)
      return () => window.clearTimeout(timer)
    }
    if (triggeredOcr || (session !== 'waiting' && session !== 'ready')) return
    const delay = periodicOcr ? interval : session === 'waiting' ? textDelay : 3500
    const timer = window.setTimeout(() => {
      setStep(step + 1)
      setSession('translating')
    }, delay)
    return () => window.clearTimeout(timer)
  }, [session, triggeredOcr, periodicOcr, interval, step, textDelay, desktop, source])

  function triggerOcr() {
    if (desktop) { void runGame({ action: 'readOcrOnce' } as GameCommand); return }
    if (session !== 'waiting' && session !== 'ready') return
    setStep(value => value + 1)
    setSession('translating')
  }

  const choose = (id: string, title: string, value: string, items: { value: string; label: string; isDisabled?: boolean }[], change: (value: string) => void, hint?: string) => <Field className="nola-settings-field" data-tooltip-text={lockHint}>
    <FieldHeading id={id} title={title} hint={hint} />
    <Select value={value} items={items} disabled={fieldsDisabled} onValueChange={next => { if (next) change(next) }}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent><SelectGroup>{items.map(item => <SelectItem key={item.value} value={item.value} disabled={item.isDisabled}>{item.label}</SelectItem>)}</SelectGroup></SelectContent>
    </Select>
  </Field>
  const softwareLabel = t(source === 'hook' ? 'session.processSelection' : 'suite.selectWindow')
  const softwareSelect = <SettingSelect className="flex-1" id="game-software" ariaLabel={softwareLabel} triggerRef={softwareTrigger}
      value={selected?.id ?? ''} isDisabled={running || gameBusy}
      options={[
        { value: '', label: t(source === 'ocr' && !softwareOptions.length ? 'suite.noWindows' : 'meeting.select'), isDisabled: true },
        ...softwareOptions.map(item => ({ value: item.id, label: item.name })),
      ]}
      onOpenChange={open => {
        if (open) softwarePopupActive.current = true
        if (!open || !desktop || typeof gameApi?.sources !== 'function') return
        const request = ++sourceRequest.current
        void gameApi.sources().then(value => { if (request === sourceRequest.current) setTargets(value.filter(item => item.kind === 'window')) })
          .catch(error => { if (request === sourceRequest.current) notifyError(t('notice.windows'), { cause: error }) })
      }}
      onOpenChangeComplete={open => {
        if (open) return
        softwarePopupActive.current = false
        const picker = pendingTextPicker.current
        pendingTextPicker.current = undefined
        if (picker) setTextPicker(picker)
      }}
      onChange={next => {
        if (!next) return
        if (source === 'ocr') {
          setOcrWindow(next)
          if (desktop) setOcrConfig(config => ({ ...config, sourceId: next, sourceName: '', windowIdentity: '', regions: [] }))
          return
        }
        setHookProcess(next)
        if (desktop) { void openHook(next, false); return }
        if (!hookSources[next]?.length) showTextPicker({ channels: [], startAfterConfirm: false })
      }} />
  const software = <Field className="nola-settings-field" data-tooltip-text={lockHint}>
    <FieldLabel htmlFor="game-software">{softwareLabel}</FieldLabel>
    {source === 'hook' ? <div className="nola-inline-field-controls game-hook-process">
      {softwareSelect}
      <Button ref={textPickerTrigger} variant="secondary" className="shrink-0" aria-haspopup="dialog" disabled={!selected || gameBusy}
        onClick={() => {
          if (desktop && !gameSnapshot?.sessionId) { void openHook(hookProcess, false); return }
          setTextPicker({ startAfterConfirm: false })
        }}>
        {label('selectText')}
      </Button>
    </div> : softwareSelect}
  </Field>
  async function openHook(sourceId: string, startAfterConfirm: boolean) {
    const result = await runGame({ action: 'openHook', sourceId, sourceLanguage: from, targetLanguage: to,
      hookDelay, hookMaxLength, hookCodePage: hookEncodingAvailable ? hookCodePage : 'auto' })
    if (result?.sessionId) showTextPicker({ startAfterConfirm })
  }
  function currentOcrConfig(): ScreenConfig {
    return { ...ocrConfig, ...(captureMode === 'regions' ? { ...fixedArea, windowIdentity: '', reviewRequired: false } : {}), captureMode, ocrMode: method, intervalMs: interval, textChangeThreshold: threshold,
      sourceLanguage: from, targetLanguage: to,
      ...(captureMode === 'window' ? { sourceId: ocrWindow, sourceName: selected?.name ?? '' } : {}) }
  }
  async function confirmText() {
    if (!textPicker || !pickerChannels.length) return
    const channels = pickerChannels
    const { startAfterConfirm } = textPicker
    if (desktop) {
      if (!gameSnapshot?.sessionId) return
      const result = await runGame({ action: 'selectThreads', sessionId: gameSnapshot.sessionId, ids: channels })
      if (!result) return
      if (startAfterConfirm && !await runGame({ action: 'startHook', sessionId: gameSnapshot.sessionId } as GameCommand)) return
      if (!startAfterConfirm) notifySuccess(label('textSelected'))
      setTextPicker(undefined)
      return
    }
    setTextPicker(undefined)
    if (!startAfterConfirm) notifySuccess(label('textSelected'))
    if (channels.length !== selectedChannels.length || channels.some((channel, index) => channel !== selectedChannels[index])) {
      changeSettings({ hookSources: { ...hookSources, [hookProcess]: channels as HookChannel[] } })
      if (!running && !startAfterConfirm) return
    } else if (!startAfterConfirm) return

    setStep(-1)
    setPublishedStep(-1)
    if (session !== 'paused') setSession('waiting')
  }
  function closeTextPicker() {
    if (pendingGameCommand.current) return
    setTextPicker(undefined)
    if (desktop && gameSnapshot?.discovery) void runGame({ action: 'stop' })
  }
  function editRegions(startAfterConfirm = false) {
    if (desktop) { void runGame({ action: 'editOcr', config: currentOcrConfig(), startAfterConfirm } as GameCommand); return }
    setCapture({ id: ++captureId.current, kind: 'ocr', startAfterConfirm })
  }

  function toggleInterface() {
    if (desktop && source !== 'unity' && typeof gameApi?.command !== 'function') { notifyError(t('suite.actionFailed')); return }
    if (running) {
      if (desktop && source === 'unity') { void unity.control({ action: 'stop' }); return }
      if (desktop && source !== 'unity') { void runGame({ action: 'stop' }); return }
      setSession('idle')
      if (source !== 'unity') setStep(-1)
      setPublishedStep(-1)
      return
    }
    if (source === 'unity' && !unity.ready) return
    if (desktop && source === 'unity') { void unity.control({ action: 'start' }); return }
    if ((source === 'hook' || source === 'ocr' && captureMode === 'window') && !selected) {
      notifyError(source === 'hook' ? t('session.selectProcess') : t('suite.selectWindow'))
      softwareTrigger.current?.focus()
      return
    }
    if (capability !== 'ready') {
      if (capability === 'offline' || capability === 'missing') {
        const route = capability === 'offline' ? 'model-gateway' : 'models'
        notifyError(label(capability), { action: {
          label: t(capability === 'offline' ? 'nav.modelGateway' : 'nav.models'),
          onPress: () => { window.location.hash = '#/' + route },
        } })
      } else notifyError(label(capability))
      return
    }
    if (source === 'ocr' && captureMode === 'regions' && !(desktop ? fixedArea.regions.length : regions.length)) {
      editRegions(true)
      return
    }
    if (source === 'hook' && !selectedChannels.length) {
      if (desktop) { void openHook(hookProcess, true); return }
      setTextPicker({ channels: [], startAfterConfirm: true })
      return
    }
    if (desktop && source === 'hook') {
      if (gameSnapshot?.sessionId) void runGame({ action: 'startHook', sessionId: gameSnapshot.sessionId } as GameCommand)
      else void openHook(hookProcess, true)
      return
    }
    if (desktop && source === 'ocr') { void runGame({ action: 'startOcr', config: currentOcrConfig() } as GameCommand); return }
    setStep(-1)
    setPublishedStep(-1)
    setSession('waiting')
  }

  const active = running || voice.canStop
  const voiceBusy = voiceCommandPending || voice.pending && voiceEnabled && !voice.occupied
  const missingCable = !active && voiceEnabled && voice.available && voice.cableRequired
  const launchBusy = !!capture || gameBusy || voiceBusy || voiceEnabled && voice.installing
    || interfaceEnabled && source === 'unity' && (unity.busy || !active && !unity.ready)

  const paused = (!running || currentSession === 'paused') && (!voice.running || !!voice.snapshot.paused)

  async function togglePause() {
    if (voice.running && voice.snapshot.meetingId && !!voice.snapshot.paused === paused) {
      setVoiceCommandPending(true)
      try {
        const result = await bridge?.meetingMode?.setPaused(!paused, voice.snapshot.meetingId)
        if (!result || result.error || result.meetingId !== voice.snapshot.meetingId || result.paused === paused) return
      } catch (cause) {
        notifyError(t(paused ? 'notice.resume' : 'notice.pause'), { cause })
        return
      } finally { setVoiceCommandPending(false) }
    }
    if (!running || (currentSession === 'paused') !== paused) return
    const action = paused ? 'resume' : 'pause'
    if (desktop && source === 'unity') { await unity.control({ action }); return }
    if (desktop) { await runGame({ action }); return }
    setSession(!paused ? 'paused' : step < 0 ? 'waiting' : step === publishedStep ? 'ready' : 'translating')
  }

  function toggleTranslation() {
    if (missingCable) return
    if (active ? running : interfaceEnabled) toggleInterface()
    if (active ? voice.canStop : voiceEnabled && voice.available) {
      setVoiceCommandPending(true)
      void voice.run().finally(() => setVoiceCommandPending(false))
    }
  }

  const dialogue = sampleLine(Math.max(0, step), from, to)
  const previousDialogue = sampleLine(Math.max(0, publishedStep), from, to)
  const hookLines = (desktop ? [] : selectedChannels).map(channel => sampleLine(Math.max(0, publishedStep) + hookChannels.indexOf(channel as HookChannel), from, to))
    .filter(line => Array.from(line.original).length <= hookMaxLength && hookText(line.original, hookCodePage) === line.original)
  const realLine = source === 'ocr' ? gameSnapshot?.screen?.blocks.at(-1) : gameSnapshot?.lines.at(-1)
  const hookResult = desktop ? { original: realLine?.text ?? '', translation: realLine?.translation ?? '' }
    : { original: hookLines.map(line => line.original).join('\n'), translation: hookLines.map(line => line.translation).join('\n') }
  const candidates = desktop ? (gameSnapshot?.threads ?? []).map(thread => ({ channel: thread.id, text: thread.preview || `${thread.name} · ${thread.code}` })) : hookChannels.map((channel, index) => ({
    channel, text: hookText(sampleLine(Math.max(0, step) + index, from, to).original, hookCodePage),
  }))
  const unityFrameworkEnabled = publishedStep % 2 === 0 ? unity.translationOptions.textMeshPro : unity.translationOptions.ugui
  const unityMatches = unityFrameworkEnabled && previousDialogue.original.length <= unity.translationOptions.maxCharacters
  const textAvailable = desktop ? source === 'unity' ? !!unity.snapshot?.applied : !!realLine : source === 'hook' ? hookLines.length > 0 : source === 'unity' ? unityMatches : true
  const sessionStatus = desktop && source === 'unity' && unity.snapshot?.status === 'running' && unity.snapshot.showOriginal ? unityText(language, 'originalShown')
    : currentSession === 'waiting' ? label(triggeredOcr ? 'waitingForInput' : 'waitingForText')
      : currentSession === 'paused' ? label('paused') : currentSession === 'translating' ? label('running')
        : currentSession === 'ready' ? label(textAvailable ? 'translationActive' : 'noTranslation') : ''
  const hookStatus = source === 'hook' && desktop && gameSnapshot ? [
    gameSnapshot.hookQueued ? label('hookQueued').replace('{count}', String(gameSnapshot.hookQueued)) : '',
    gameSnapshot.hookDropped ? label('hookDropped').replace('{count}', String(gameSnapshot.hookDropped)) : '',
  ].filter(Boolean) : []
  if (loadsGameSnapshot && !gameSnapshot && !gameSnapshotFailed) return <PageLoading />
  return <div className="screen-page game-translation-page" data-slot="game-page">
    <PageHeader title={t('suite.gameTitle')} subtitle={t('suite.gamePageDescription')} actions={
      <>
        {voice.running && voice.edited && <Button disabled={voiceBusy || voice.installing || voice.cableRequired}
          tooltip={voiceLabel('gameApplyHint')} onClick={() => void voice.run(true)}>{voiceLabel('apply')}</Button>}
        {(running || voice.running) && <Button variant="secondary"
          disabled={!!capture || gameBusy || voiceBusy || running && (source === 'unity' && unity.busy || desktop && source === 'ocr' && gameSnapshot?.screen?.status === 'editing')}
          onClick={() => void togglePause()}>
          {paused ? <Play data-icon="inline-start" /> : <Pause data-icon="inline-start" />}
          {t(paused ? 'suite.resume' : 'suite.pause')}
        </Button>}
        <Button ref={startTrigger} variant={active ? 'danger' : 'default'}
          disabled={launchBusy || missingCable || !active && !interfaceEnabled && !voiceEnabled} onClick={toggleTranslation}>
          <RunActionLabel active={active} />
        </Button>
      </>
    } />
    <DemoScene source={source === 'unity' || desktop && source === 'ocr' ? 'hook' : source} gameName={selected?.name ?? (desktop ? t('suite.gameTitle') : undefined)} active={running} paused={currentSession === 'paused'}
      line={running && (desktop && source !== 'unity' || source === 'hook' && publishedStep >= 0) ? hookResult : { original: '', translation: '' }}
      dialogue={dialogue} showSampleDialogue={!desktop || !running && gameSnapshot?.status !== 'error'} showOriginal={false} showTranslation={source !== 'unity'} targetLanguage={to}
      embedded={source === 'unity'}
      embeddedLine={!desktop && source === 'unity' && unityMatches && !unityOriginal && publishedStep >= 0 && publishedStep === step ? previousDialogue.translation : undefined}
      fontSize={18} originalFontSize={16} onAdvance={() => {}} simplified
      sessionPreview={running ? {
        captureMode, hasResult: desktop ? !!realLine : publishedStep >= 0, status: sessionStatus,
        statusTooltip: hookStatus.join(' · ') || undefined, resultDialogue: previousDialogue,
        emptyStatus: label('noRegionText'), onTrigger: triggeredOcr && currentSession !== 'paused' ? triggerOcr : undefined,
      } : undefined}
      onSelectionEnd={() => {
        setCapture(null)
        const trigger = capture?.startAfterConfirm ? startTrigger : regionTrigger
        requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
      }}
      savedRegions={regions} onRegionsChange={value => {
        setRegions(value)
        setStep(-1)
        setPublishedStep(-1)
        if (capture?.startAfterConfirm) setSession('waiting')
      }} onCapture={() => {}} captureRequest={capture} />
    <Card className="nola-section-card nola-settings-card" data-slot="game-settings" {...hintHandlers}>
      <Tooltip open={!!anchor} onOpenChange={open => { if (!open) closeHint() }}>
        <TooltipContent anchor={anchor}>{anchor?.dataset.tooltipText}</TooltipContent>
      </Tooltip>
      <Tabs render={<CardContent className="nola-settings-content" />} value={source}
        onValueChange={value => { if (value === 'hook' || value === 'ocr' || value === 'unity') changeSettings({ source: value }) }}>
        <Group title={t('suite.gameInterfaceTranslation')} actions={<TooltipHint content={lockHint} disabledTrigger={running}><Switch aria-label={t('suite.gameInterfaceTranslation')}
          checked={interfaceEnabled} disabled={running || launchBusy} onCheckedChange={value => changeSettings({ interfaceEnabled: value })}><SwitchThumb /></Switch></TooltipHint>}>
          {interfaceEnabled && <>
            <Field className="nola-settings-field nola-game-modes" data-tooltip-text={lockHint}>
              <FieldHeading title={label('source')} hint={label('sourceHelp')} />
              <TabsList aria-labelledby="game-source-label">
                {(['hook', 'ocr', 'unity'] as const).map(mode => <TabsTrigger key={mode} value={mode}
                  disabled={fieldsDisabled || unsupportedMode(mode)}
                  title={unsupportedMode(mode) ? t(mode === 'ocr' ? 'session.x11Required' : 'session.platformUnavailable') : undefined}>
                  {unityText(language, mode)}
                </TabsTrigger>)}
              </TabsList>
            </Field>
            <Field className="nola-settings-field nola-language-pair-field" data-tooltip-text={lockHint}>
              <FieldHeading id="game-interface-language" title={t('shellUi.languageDirection')} hint={t('shellUi.languageDirectionHint')} />
              <LanguageDirectionSelect source={from} target={to} sourceCodes={['auto', ...sampleLanguages]} targetCodes={sampleLanguages} disabled={fieldsDisabled}
                sourceLabel={t('screen.sourceLanguage')} targetLabel={t('screen.targetLanguage')}
                onSourceChange={value => changeSettings({ from: value as PreviewSettings['from'] })} onTargetChange={value => changeSettings({ to: value as PreviewSettings['to'] })}
                onSwap={from === 'auto' ? undefined : () => changeSettings({ from: to, to: from })} />
            </Field>
            <TabsContent value="hook" className="contents">
              {software}
              <NumberSetting id="game-hook-delay" lockHint={lockHint} title={label('hookDelay')} value={hookDelay} min={0} max={5000} unit="ms" hint={label('hookDelayHint')}
                disabled={fieldsDisabled} onChange={value => changeSettings({ hookDelay: value })} />
              {choose('game-code-page', label('hookCodePage'), hookEncodingAvailable ? hookCodePage : 'auto',
                (hookEncodingAvailable ? codePages : codePages.slice(0, 1)).map((value, index) => ({ value, label: index === 0 ? label('hookAuto') : codePageNames[index - 1] })),
                value => changeSettings({ hookCodePage: value as PreviewSettings['hookCodePage'] }), label('hookCodePageHint'))}
              <NumberSetting id="game-hook-max-length" lockHint={lockHint} title={label('hookMaxLength')} value={hookMaxLength} min={1} max={10000} hint={label('hookMaxLengthHint')}
                disabled={fieldsDisabled} onChange={value => changeSettings({ hookMaxLength: value })} />
            </TabsContent>
            <TabsContent value="unity" className="contents">
              {!windows && <p className="type-muted">{t('session.unixUnity')}</p>}
              <UnitySettings unity={unity} lockHint={lockHint} resumeHint={controlHints.resume[hintIndex]} running={running} original={desktop ? !!unity.snapshot?.showOriginal : unityOriginal}
                onOriginalChange={value => { if (desktop) void unity.control({ action: 'showOriginal', enabled: value }); else setUnityOriginal(value) }}
                onSwitchToOcr={() => changeSettings({ source: 'ocr' })} />
            </TabsContent>
            <TabsContent value="ocr" className="contents">
              {choose('game-capture-mode', t('suite.captureMode'), captureMode, ['cursor', 'regions', 'window'].map(value => ({ value, label: t(`suite.${value as PreviewSettings['captureMode']}`) })), value => changeSettings({ captureMode: value as PreviewSettings['captureMode'] }), liveText(language, 'captureHint'))}
              {captureMode === 'window' && software}
              {captureMode === 'regions' && desktop && <Field className="nola-settings-field">
                <FieldLabel htmlFor="game-real-regions">{t('screen.regions')}</FieldLabel>
                <Button id="game-real-regions" variant="secondary" className="game-region-button"
                  disabled={gameBusy || running && currentSession !== 'paused'} tooltip={areaHint ?? (fixedArea.regions.length ? t('screen.edit') : undefined)}
                  ref={regionTrigger} onClick={() => editRegions()}>
                  <span>{fixedArea.regions.length ? label('regionCount').replace('{count}', String(fixedArea.regions.length)) : t('screen.edit')}</span>
                  <Crop data-icon="inline-end" aria-hidden="true" />
                </Button>
              </Field>}
              {captureMode === 'regions' && !desktop && <Field className="nola-settings-field" data-tooltip-text={lockHint}><FieldLabel htmlFor="game-preset">{t('screen.regions')}</FieldLabel>
                <div className="nola-inline-field-controls screen-region-controls">
                  <Select value={presetId} disabled={running || !!capture} onValueChange={id => {
                    if (!id) return
                    changeSettings({ presetId: id })
                    setRegions(presets.find(item => item.id === id)?.regions ?? [])
                  }}>
                    <SelectTrigger id="game-preset"><SelectValue>{selectedPreset ? selectedPreset.name + (dirty ? ` · ${t('screen.presetModified')}` : '') : t('screen.presetDraft')}</SelectValue></SelectTrigger>
                    <SelectContent><SelectGroup><SelectItem value="draft">{t('screen.presetDraft')}</SelectItem>{presets.map(item => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectGroup></SelectContent>
                  </Select>
                  <Button variant="bare" size="icon-sm" disabled={!!capture || running && session !== 'paused'} aria-label={t('screen.edit')} tooltip={areaHint ?? t('screen.edit')} ref={regionTrigger} onClick={() => editRegions()}><Crop /></Button>
                  <Menu.Root>
                    <Menu.Trigger render={<Button variant="bare" size="icon-sm" disabled={running || !!capture} aria-label={t('screen.presetManage')} tooltip={lockHint ?? t('screen.presetManage')}><MoreHorizontal /></Button>} />
                    <Menu.Portal><Menu.Positioner className="z-dropdown" align="end" sideOffset={4}>
                      <Menu.Popup data-slot="dropdown-menu-content" className="min-w-40 rounded-nola-ui-xl bg-overlay p-1 text-overlay-foreground shadow-overlay">
                        <Menu.Item className="nola-menu-item" disabled={!regions.length} onClick={() => openPreset('save')}>{t('screen.presetSave')}</Menu.Item>
                        {selectedPreset && <><Menu.Item className="nola-menu-item" onClick={() => openPreset('rename')}>{t('screen.presetRename')}</Menu.Item>
                          <Menu.Item className="nola-menu-item" onClick={() => openPreset('delete')}>{t('screen.presetDelete')}</Menu.Item></>}
                      </Menu.Popup>
                    </Menu.Positioner></Menu.Portal>
                  </Menu.Root>
                </div>
              </Field>}
              {choose('game-ocr-mode', t('screen.ocrMode'), method, [{ value: 'period', label: t('screen.ocrPeriod') }, { value: 'analysis', label: t('screen.ocrAnalysis') }, { value: 'trigger', label: t('screen.ocrTrigger'), isDisabled: !windows }], value => changeSettings({ method: value as PreviewSettings['method'] }), liveText(language, 'ocrModeHint'))}
              {method === 'period' && <NumberSetting id="game-interval" hint={liveText(language, 'intervalHint')} lockHint={lockHint} title={label('interval')} value={interval} min={100} max={100000} unit="ms"
                disabled={fieldsDisabled} onChange={value => changeSettings({ interval: value })} />}
              <NumberSetting id="game-threshold" lockHint={lockHint} title={t('screen.textChangeThreshold')} value={threshold} min={0} max={100000} hint={t('screen.textChangeHint')}
                disabled={fieldsDisabled} onChange={value => changeSettings({ threshold: value })} />
            </TabsContent>
            <TextProcessingSceneField scene="game:translation" model={interfaceModel} disabled={gameBusy || !!capture} />
          </>}
        </Group>
      </Tabs>
    </Card>
    {desktop && voice.available && <Card className="nola-section-card nola-settings-card nola-meeting-settings" data-slot="game-voice-settings">
      <CardContent className="nola-settings-content">
        <Group title={t('suite.gameVoiceTranslation')} actions={<TooltipHint content={voice.canStop ? controlHints.voice[hintIndex] : undefined} disabledTrigger={voice.canStop}><Switch aria-label={t('suite.gameVoiceTranslation')} checked={voiceEnabled}
          disabled={voice.canStop || voiceBusy || voice.installing} onCheckedChange={value => changeSettings({ voiceEnabled: value })}><SwitchThumb /></Switch></TooltipHint>}>
          {voiceEnabled && voice.fields}
        </Group>
      </CardContent>
    </Card>}
    <Dialog open={!!textPicker} onOpenChange={open => { if (!open) closeTextPicker() }}>
      <DialogContent className="game-text-picker" finalFocus={() => textPickerTrigger.current?.disabled ? softwareTrigger.current : textPickerTrigger.current}>
        <DialogHeader><DialogTitle>{label('selectText')}</DialogTitle><DialogCloseButton disabled={gameBusy} /></DialogHeader>
        <CardContent>
          {candidates.length ? <Table>
            <TableHeader><TableRow>
              <TableHead className="w-px">{label('hookDisplay')}</TableHead>
              <TableHead>{label('hookTextColumn')}</TableHead>
            </TableRow></TableHeader>
            <TableBody>{candidates.map(({ channel, text }) => <TableRow key={channel}>
              <TableCell>
                <Checkbox aria-label={text} checked={pickerChannels.includes(channel)} onCheckedChange={checked => {
                  setTextPicker(picker => picker && { ...picker,
                    channels: checked ? [...pickerChannels, channel] : pickerChannels.filter(value => value !== channel) })
                }} />
              </TableCell>
              <TableCell className="wrap-anywhere whitespace-normal">{text}</TableCell>
            </TableRow>)}</TableBody>
          </Table> : <div className="settings-row__title" role="status">
            {label('waitingForText')}
            <Tooltip>
              <TooltipTrigger delay={300} render={<Button variant="secondary" size="icon" className="settings-row__help min-h-6"
                aria-label={t('common.info')}><CircleHelp aria-hidden="true" /></Button>} />
              <TooltipContent sideOffset={3} className="settings-row__tooltip">{label('noTextChannels')}</TooltipContent>
            </Tooltip>
          </div>}
        </CardContent>
        <DialogFooter>
          <Button variant="secondary" disabled={gameBusy} onClick={closeTextPicker}>{t('screen.cancel')}</Button>
          <Button disabled={!pickerChannels.length || gameBusy} onClick={() => void confirmText()}>{t('common.confirm')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={presetDialog === 'save' || presetDialog === 'rename'} onOpenChange={open => { if (!open) setPresetDialog(undefined) }}>
      <DialogContent><DialogHeader><DialogTitle>{t(presetDialog === 'rename' ? 'screen.presetRename' : 'screen.presetSave')}</DialogTitle><DialogCloseButton /></DialogHeader>
        <CardContent><form id="game-preset-form" onSubmit={event => { event.preventDefault(); if (presetName.trim()) commitPreset() }}>
          <Field><FieldLabel htmlFor="game-preset-name">{t('screen.presetName')}</FieldLabel>
            <Input id="game-preset-name" value={presetName} maxLength={80} onChange={event => setPresetName(event.target.value)} />
          </Field>
        </form></CardContent>
        <DialogFooter className="flex-wrap">
          <Button variant="secondary" onClick={() => setPresetDialog(undefined)}>{t('screen.cancel')}</Button>
          {presetDialog === 'save' && selectedPreset && <Button variant="secondary" disabled={!presetName.trim()} onClick={() => commitPreset(true)}>{t('screen.presetSaveAs')}</Button>}
          <Button type="submit" form="game-preset-form" disabled={!presetName.trim()}>{t(presetDialog === 'rename' ? 'screen.presetRename' : selectedPreset ? 'screen.presetUpdate' : 'screen.presetSave')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <AlertDialog open={presetDialog === 'delete'} onOpenChange={open => { if (!open) setPresetDialog(undefined) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('screen.presetDelete')}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">{selectedPreset?.name}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('screen.cancel')}</AlertDialogCancel>
          <Button variant="danger" onClick={() => commitPreset()}>{t('screen.presetDelete')}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
}
