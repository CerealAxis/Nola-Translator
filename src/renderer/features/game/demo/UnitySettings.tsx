import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleHelp, FolderOpen } from 'lucide-react'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { selectionSummary, useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { pathForSelectedDirectory } from '@/bridge/ipc/ipcBridge'
import type { UnityDirectoryInspection } from '../../../../shared/game-translation'
import type { GameUnitySnapshot, UnityControl } from '../../../../shared/game-unity'
import { notifyUnityFailure, notifyUnitySnapshotFailure } from '../GameUnityNotice'
import { pageText } from './page-copy'
import { installationLabels, unityText } from './unity-copy'

const samples = [
  { id: 'kaida', name: 'Kaida v1.6', runtime: 'Mono', version: '2022.3.62f3', architecture: 'x64' },
  { id: 'between-two-worlds', name: 'Between Two Worlds 1.0.5', runtime: 'IL2CPP', version: '2023.2.9f1', architecture: 'x64' },
] as const

type Sample = typeof samples[number]
type Directory = { name: string; runtime?: string; origin: 'typed' | 'picker'; path?: string } | Sample
type Stage = 'checking' | 'unsupported' | 'unverified' | 'needsComponents' | 'preparing'
  | 'needsRestart' | 'waitingConnection' | 'connected' | 'restoring' | 'restored' | 'failed' | 'blocked'
type Setup = { directory: Directory; stage: Stage; inspection?: UnityDirectoryInspection }
type Confirmation = 'prepare' | 'restore'
type TranslationOptions = { ugui: boolean; textMeshPro: boolean; maxCharacters: number }
const defaultTranslationOptions: TranslationOptions = { ugui: true, textMeshPro: true, maxCharacters: 200 }
const textFrameworks = [
  { value: 'ugui', label: 'UGUI' },
  { value: 'textMeshPro', label: 'TextMeshPro' },
] as const
const storageKey = 'nola:game-unity-preview:v1'

function pathKey(path?: string) {
  return window.nolaTranslator?.isWindows === false ? path : path?.toLowerCase()
}

function normalizePath(value: string): string | undefined {
  if (window.nolaTranslator?.isWindows === false) {
    const path = value.trim().replace(/^"(.*)"$/, '$1').replace(/\/+$/, '')
    return path.startsWith('/') && !/[\x00-\x1f]/.test(path) ? path : undefined
  }
  const path = value.trim().replace(/^"(.*)"$/, '$1').replaceAll('/', '\\')
  if (!/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+(?:\\|$))/i.test(path) || /[<>"|?*\x00-\x1f]/.test(path)) return
  const trimmed = path.replace(/\\+$/, '')
  return /^[a-z]:$/i.test(trimmed) ? trimmed + '\\' : trimmed
}

function loadProgress(): { selected?: Sample['id']; selectedPath?: string; prepared: Sample['id'][]; translationOptions: TranslationOptions } {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    const options = saved?.translationOptions
    const ugui = options?.ugui !== false
    const textMeshPro = options?.textMeshPro !== false
    const realInspection = !!getBridge()
    return {
      selected: realInspection ? undefined : samples.find(sample => sample.id === saved?.selected)?.id,
      selectedPath: typeof saved?.selectedPath === 'string' ? normalizePath(saved.selectedPath) : undefined,
      prepared: realInspection ? [] : samples.filter(sample => Array.isArray(saved?.prepared) && saved.prepared.includes(sample.id)).map(sample => sample.id),
      translationOptions: {
        ugui: ugui || !textMeshPro,
        textMeshPro,
        maxCharacters: Number.isInteger(options?.maxCharacters) && options.maxCharacters >= 1 && options.maxCharacters <= 2500 ? options.maxCharacters : 200,
      },
    }
  } catch {
    return { prepared: [], translationOptions: defaultTranslationOptions }
  }
}

function readDirectory(files: FileList | null): Directory | undefined {
  if (!files?.length) return
  const name = files[0].webkitRelativePath.split('/')[0]
  const selectedPath = pathForSelectedDirectory(files[0])
  const path = selectedPath && normalizePath(selectedPath)
  const paths = Array.from(files, file => file.webkitRelativePath.slice(name.length + 1).toLowerCase())
  const rootFiles = new Set(paths.filter(path => !path.includes('/')))
  const gameData = paths.some(path => {
    const match = /^([^/]+)_data\//.exec(path)
    return match && rootFiles.has(match[1] + '.exe')
  })
  if (!rootFiles.has('unityplayer.dll') || !gameData) return { name: path ?? name, path, origin: 'picker' }
  const runtime = rootFiles.has('gameassembly.dll') ? 'IL2CPP'
    : paths.some(path => path.startsWith('monobleedingedge/') || /^[^/]+_data\/mono\//.test(path)) ? 'Mono'
      : 'Unity'
  return { name: path ?? name, path, runtime, origin: 'picker' }
}

function metadata(directory: Directory) {
  return 'id' in directory ? [directory.runtime, directory.architecture, 'Unity ' + directory.version].join(' · ')
    : directory.runtime
}

function UnityHelp({ name, children }: { name: string; children: ReactNode }) {
  const { t } = useI18n()
  return <Tooltip>
    <TooltipTrigger delay={300} render={<Button variant="secondary" size="icon" className="settings-row__help min-h-6"
      aria-label={`${name} ${t('common.info')}`}><CircleHelp aria-hidden="true" /></Button>} />
    <TooltipContent data-description="true" sideOffset={3} className="settings-row__tooltip wrap-anywhere">{children}</TooltipContent>
  </Tooltip>
}

export function useUnitySetup(active = true, sourceLanguage = 'auto', targetLanguage = 'zh') {
  const { language, t } = useI18n()
  const desktop = !!getBridge()
  const api = getBridge()?.gameTranslation?.unity
  const [progress, setProgress] = useState(loadProgress)
  const [snapshot, setSnapshot] = useState<GameUnitySnapshot>()
  const [connectedOptions, setConnectedOptions] = useState('')
  const [requestBusy, setRequestBusy] = useState(false)
  const requestPending = useRef(false)
  const revision = useRef(0)
  const latestSnapshot = useRef<GameUnitySnapshot | undefined>(undefined)
  const notifyInspection = useRef(false)
  const notifyConnection = useRef(false)
  const [directoryEditing, setDirectoryEditing] = useState(false)
  const [setup, setSetup] = useState<Setup | undefined>(() => {
    const directory = samples.find(sample => sample.id === progress.selected)
    if (directory) return { directory, stage: 'checking' }
    if (progress.selectedPath) return { directory: { name: progress.selectedPath, origin: 'typed', path: progress.selectedPath }, stage: 'checking' }
  })
  const selectedPathRef = useRef(setup && 'path' in setup.directory ? setup.directory.path : undefined)

  function saveProgress(next: typeof progress) {
    setProgress(next)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) }
    catch { notifyError(pageText(language, 'settingsSaveFailed')) }
  }

  function select(directory: Directory) {
    revision.current++
    selectedPathRef.current = 'path' in directory ? directory.path : undefined
    notifyInspection.current = true
    notifyConnection.current = false
    latestSnapshot.current = undefined
    setConnectedOptions('')
    setSnapshot(undefined)
    setSetup({ directory, stage: 'checking' })
    saveProgress({ ...progress, selected: 'id' in directory ? directory.id : undefined,
      selectedPath: !('id' in directory) ? directory.origin === 'typed' ? directory.name : directory.path : undefined })
  }

  function clearDirectory() {
    revision.current++
    selectedPathRef.current = undefined
    notifyInspection.current = false
    notifyConnection.current = false
    latestSnapshot.current = undefined
    setConnectedOptions('')
    setSnapshot(undefined)
    setSetup(undefined)
    saveProgress({ ...progress, selected: undefined, selectedPath: undefined })
  }

  function changeStage(stage: Stage) {
    if (stage === 'checking') notifyInspection.current = true
    if (setup) setSetup({ ...setup, stage })
  }

  function setTranslationOptions(patch: Partial<TranslationOptions>) {
    saveProgress({ ...progress, translationOptions: { ...progress.translationOptions, ...patch } })
  }

  function stageFor(value: GameUnitySnapshot): Stage {
    return value.installation.status === 'absent' ? 'needsComponents'
      : value.installation.status !== 'installed' ? 'blocked'
        : value.connection === 'connected' ? 'connected' : value.connection === 'waiting' ? 'waitingConnection' : 'needsRestart'
  }
  function applySnapshot(value: GameUnitySnapshot) {
    if (!selectedPathRef.current || pathKey(selectedPathRef.current) !== pathKey(value.path)) return
    latestSnapshot.current = value
    setSnapshot(value)
    setSetup(current => {
      if (!current || !('path' in current.directory) || !current.directory.path ||
        pathKey(current.directory.path) !== pathKey(value.path)) return current
      return current.stage === 'checking' ? current : { ...current, stage: stageFor(value) }
    })
  }
  function reportConnected(value: GameUnitySnapshot) {
    if (!notifyConnection.current || value.connection !== 'connected' || value.error || value.failure) return
    notifyConnection.current = false
    notifySuccess(unityText(language, 'connected'))
  }

  async function runReal(action: () => Promise<GameUnitySnapshot>) {
    if (requestPending.current) return
    requestPending.current = true
    setRequestBusy(true)
    const request = revision.current
    const path = selectedPathRef.current
    try {
      const result = await action()
      if (pathKey(selectedPathRef.current) !== pathKey(result.path)) return
      if (request === revision.current) applySnapshot(result)
      notifyUnitySnapshotFailure(result, language, t)
      return result
    } catch (error) {
      if (path === selectedPathRef.current) notifyError(pageText(language, 'failed'), { cause: error })
    } finally {
      requestPending.current = false
      setRequestBusy(false)
    }
  }
  async function control(command: UnityControl) {
    if (!api) return
    const result = await runReal(() => api.control(command))
    if (!result || result.error) return result
    const key = command.action === 'start' ? 'translationStarted' : command.action === 'stop' ? 'translationStopped'
      : command.action === 'pause' ? 'paused' : command.action === 'resume' ? 'translationResumed' : undefined
    const expected = command.action === 'stop' ? 'idle' : command.action === 'pause' ? 'paused' : 'running'
    if (key && result.status === expected) notifySuccess(pageText(language, key))
    return result
  }
  const selectedPath = setup && 'path' in setup.directory ? setup.directory.path : undefined
  const optionsKey = JSON.stringify({ path: pathKey(selectedPath), sourceLanguage, targetLanguage, ...progress.translationOptions })
  function connect() {
    if (!api || !setup || !('path' in setup.directory) || !setup.directory.path || requestPending.current) return
    if (!progress.translationOptions.ugui && !progress.translationOptions.textMeshPro) {
      notifyError(unityText(language, 'frameworkRequired'), { supportCode: 'ARG-001' })
      return
    }
    const path = setup.directory.path
    notifyConnection.current = true
    void runReal(() => api.connect({ path, sourceLanguage, targetLanguage, ...progress.translationOptions })).then(value => {
      if (value?.installation.status === 'installed' && !value.error && !value.failure) {
        setConnectedOptions(optionsKey)
        reportConnected(latestSnapshot.current ?? value)
      } else {
        notifyConnection.current = false
        if (value && !value.error && !value.failure) notifyUnityFailure(unityText(language, installationLabels[value.installation.status]))
      }
    })
  }
  async function confirm(action: Confirmation) {
    const directory = setup?.directory
    if (desktop) {
      if (api && directory && 'path' in directory && directory.path) {
        const path = directory.path
        const value = await runReal(() => action === 'prepare' ? api.prepare(path) : api.restore(path))
        if (!value || value.error || value.failure) return false
        if (value.installation.status !== (action === 'prepare' ? 'installed' : 'absent')) {
          notifyUnityFailure(unityText(language, installationLabels[value.installation.status]))
          return false
        }
        notifySuccess(unityText(language, action === 'prepare' ? 'prepared' : 'restored'))
        return true
      }
      return false
    }
    if (!directory || !('id' in directory)) return false
    changeStage(action === 'prepare' ? 'preparing' : 'restoring')
    const prepared = progress.prepared.filter(id => id !== directory.id)
    if (action === 'prepare') prepared.push(directory.id)
    saveProgress({ ...progress, prepared })
    return true
  }

  useEffect(() => {
    if (!setup || !active || directoryEditing) return
    const { directory, stage } = setup
    if (stage === 'checking' && !('id' in directory) && directory.path) {
      const api = getBridge()?.gameTranslation
      if (api?.inspectUnityDirectory) {
        let cancelled = false
        void api.inspectUnityDirectory(directory.path).then(async inspection => {
          if (cancelled) return
          const unityApi = api.unity
          if (inspection.status === 'recognized' && unityApi) {
            const request = revision.current
            const state = await unityApi.snapshot(directory.path!)
            if (cancelled) return
            const next = request === revision.current ? state : latestSnapshot.current
            if (!next || pathKey(next.path) !== pathKey(directory.path!)) return
            latestSnapshot.current = next
            setSnapshot(next)
            setSetup(current => current?.directory === directory && current.stage === 'checking' ? { directory, inspection, stage: stageFor(next) } : current)
            if (notifyInspection.current) {
              if (next.error || next.failure) notifyUnitySnapshotFailure(next, language, t)
              else notifySuccess(unityText(language, 'compatible'))
            }
            notifyInspection.current = false
            return
          }
          setSetup(current => current?.directory === directory && current.stage === 'checking'
            ? { directory, inspection, stage: inspection.status === 'recognized' || inspection.reason === 'runtimeUnverified' ? 'unverified' : 'unsupported' }
            : current)
          if (notifyInspection.current && inspection.status === 'unrecognized') {
            notifyUnityFailure(unityText(language, inspection.reason), inspection.failure)
          }
          notifyInspection.current = false
        }).catch(error => {
          if (cancelled) return
          setSetup(current => current?.directory === directory && current.stage === 'checking' ? { directory, stage: 'failed' } : current)
          notifyInspection.current = false
          notifyError(unityText(language, 'checkFailed'), { cause: error })
        })
        return () => { cancelled = true }
      }
    }
    if (desktop) return
    let next: Stage
    switch (stage) {
      case 'checking':
        next = 'id' in directory ? (progress.prepared.includes(directory.id) ? 'needsRestart' : 'needsComponents')
          : directory.origin === 'typed' || directory.runtime ? 'unverified' : 'unsupported'
        break
      case 'preparing': next = 'needsRestart'; break
      case 'waitingConnection': next = 'connected'; break
      case 'restoring': next = 'restored'; break
      default: return
    }
    const timer = window.setTimeout(() => {
      setSetup({ directory, stage: next })
      if (stage === 'preparing') notifySuccess(unityText(language, 'prepared'))
      if (stage === 'waitingConnection') notifySuccess(unityText(language, 'connected'))
      if (stage === 'restoring') notifySuccess(unityText(language, 'restored'))
    }, 320)
    return () => window.clearTimeout(timer)
  }, [setup, progress.prepared, active, directoryEditing, language, desktop])

  useEffect(() => {
    if (!desktop || !api || !active || !selectedPath) return
    let live = true
    const unsubscribe = api.onChanged(value => {
      if (!live || pathKey(value.path) !== pathKey(selectedPath) || pathKey(selectedPathRef.current) !== pathKey(selectedPath)) return
      revision.current++
      applySnapshot(value)
      reportConnected(value)
    })
    return () => { live = false; unsubscribe() }
  }, [desktop, api, active, selectedPath, language, t])

  const busy = desktop ? requestBusy : setup?.stage === 'preparing'
    || setup?.stage === 'waitingConnection' || setup?.stage === 'restoring'
  return { setup, busy, select, clearDirectory, changeStage, confirm, connect, control, snapshot, desktop,
    ready: setup?.stage === 'connected' && !directoryEditing && (!desktop || connectedOptions === optionsKey) && (progress.translationOptions.ugui || progress.translationOptions.textMeshPro), setDirectoryEditing,
    translationOptions: progress.translationOptions, setTranslationOptions }
}

export function UnitySettings({ unity, running, lockHint, resumeHint, original, onOriginalChange, onSwitchToOcr }: {
  lockHint?: string
  resumeHint?: string
  unity: ReturnType<typeof useUnitySetup>
  running: boolean
  original: boolean
  onOriginalChange: (checked: boolean) => void
  onSwitchToOcr: () => void
}) {
  const { t, language } = useI18n()
  const label = (key: Parameters<typeof unityText>[1]) => unityText(language, key)
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [maxDraft, setMaxDraft] = useState<string | null>(null)
  const [directoryDraft, setDirectoryDraft] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const confirmCancel = useRef<HTMLButtonElement>(null)
  const chooseRequest = useRef(0)
  const { setup, busy, select, clearDirectory, changeStage, confirm, connect, snapshot, desktop, translationOptions, setTranslationOptions, setDirectoryEditing } = unity
  const frameworks = textFrameworks.filter(item => translationOptions[item.value])
  const stage = setup?.stage
  const directory = setup?.directory
  const inspection = setup?.inspection
  const showComponents = directory && (('id' in directory && !desktop) || inspection?.status === 'recognized' && !!snapshot) && stage !== 'checking'
  const prepared = desktop ? snapshot?.installation.status === 'installed' : stage === 'needsRestart' || stage === 'waitingConnection' || stage === 'connected'
  const disabled = busy || running
  const directoryNameOnly = directory && !('id' in directory) && directory.origin === 'picker' && !directory.path
  const detectedRuntime = inspection?.status === 'recognized'
    ? [inspection.runtime === 'mono' ? 'Mono' : 'IL2CPP', inspection.architecture, inspection.unityVersion && 'Unity ' + inspection.unityVersion].filter(Boolean).join(' · ')
    : directory && metadata(directory)
  const compatibilityDetails = inspection?.status === 'recognized' ? <div className="grid gap-[var(--description-gap)]">
    <div>{detectedRuntime}</div>
    <div>{label('executable')} <span className="type-code">{inspection.executable}</span></div>
    {!!inspection.components.length && <div>{label('existingComponents')} {inspection.components.join(' · ')}</div>}
  </div> : inspection?.status === 'unrecognized' ? label(inspection.reason)
    : stage === 'unsupported' ? label('unsupportedHint')
      : stage === 'unverified' ? label('unverifiedPathHint') : detectedRuntime
  const settingsPending = desktop && stage === 'connected' && !unity.ready
  useEffect(() => () => { chooseRequest.current++ }, [])
  async function chooseDirectory() {
    const api = getBridge()?.gameTranslation
    if (!api?.chooseUnityDirectory) { fileInput.current?.click(); return }
    const request = ++chooseRequest.current
    try {
      const selected = await api.chooseUnityDirectory()
      if (request !== chooseRequest.current || selected === null) return
      const path = normalizePath(selected)
      if (!path) { notifyError(label('absolutePathRequired'), { supportCode: 'ARG-001' }); return }
      select({ name: path, path, origin: 'picker' })
      setDirectoryDraft(null)
      setDirectoryEditing(false)
    } catch (error) {
      if (request === chooseRequest.current) notifyError(label('chooseFailed'), { cause: error })
    }
  }
  function commitDirectory(value: string) {
    chooseRequest.current++
    setDirectoryDraft(null)
    setDirectoryEditing(false)
    if (!value.trim()) { if (directory) clearDirectory(); return }
    if (value === directory?.name) return
    const path = normalizePath(value)
    if (!path) { notifyError(label('absolutePathRequired'), { supportCode: 'ARG-001' }); return }
    if (!directory || 'id' in directory || directory.origin !== 'typed' || pathKey(directory.name) !== pathKey(path)) {
      select({ name: path, path, origin: 'typed' })
    }
  }

  return <>
    <Field className="nola-settings-field" data-tooltip-text={lockHint}>
      <div className="settings-row__title">
        <FieldLabel htmlFor="game-unity-directory">{label('directory')}</FieldLabel>
        {directoryNameOnly && <UnityHelp name={label('directory')}>{label('directoryNameOnly')}</UnityHelp>}
      </div>
      <InputGroup>
        <InputGroupInput id="game-unity-directory" value={directoryDraft ?? directory?.name ?? ''} disabled={disabled}
          placeholder={window.nolaTranslator?.isWindows === false ? '/…' : label('directoryPlaceholder')} autoComplete="off" spellCheck={false} maxLength={4096}
          onChange={event => { chooseRequest.current++; setDirectoryDraft(event.currentTarget.value); setDirectoryEditing(true) }}
          onBlur={event => commitDirectory(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') { event.preventDefault(); event.currentTarget.value = directory?.name ?? ''; event.currentTarget.blur() }
          }} />
        <InputGroupAddon align="inline-end">
          <Button variant="bare" size="icon-sm" disabled={disabled} aria-label={label('choose')} tooltip={lockHint ?? label('choose')}
            onClick={() => void chooseDirectory()}><FolderOpen aria-hidden="true" /></Button>
        </InputGroupAddon>
      </InputGroup>
      <input type="file" hidden disabled={disabled} aria-label={label('browse')} ref={node => {
        fileInput.current = node
        node?.setAttribute('webkitdirectory', '')
      }} onChange={event => {
        const value = readDirectory(event.currentTarget.files)
        chooseRequest.current++
        event.currentTarget.value = ''
        if (!value) return
        select(value)
        setDirectoryDraft(null)
        setDirectoryEditing(false)
      }} />
    </Field>
    {setup && <Field className="nola-settings-field" data-tooltip-text={lockHint}>
      <div className="settings-row__title">
        <span className="type-body font-medium">{label('compatibility')}</span>
        {stage !== 'checking' && compatibilityDetails && <UnityHelp name={label('compatibility')}>{compatibilityDetails}</UnityHelp>}
      </div>
      <div className="nola-inline-field-controls">
        <div className="type-body" aria-live="polite">
          {stage === 'checking' ? label('checking') : stage === 'unsupported' ? label('unsupported')
            : stage === 'unverified' || stage === 'failed' ? label('unverified') : detectedRuntime}
        </div>
        {stage !== 'checking' && <>
          <Button variant="secondary" size="sm" disabled={disabled} onClick={() => {
            if (directoryNameOnly) notifyError(label('unverifiedPathHint'), { supportCode: 'ARG-001' })
            else changeStage('checking')
          }}>{label('check')}</Button>
          {(stage === 'unsupported' || stage === 'unverified' || stage === 'failed' || stage === 'blocked') &&
            <Button variant="secondary" size="sm" onClick={onSwitchToOcr}>{label('switchOcr')}</Button>}
        </>}
      </div>
    </Field>}
    {showComponents && <Field className="nola-settings-field" data-tooltip-text={lockHint}>
      <div className="settings-row__title">
        <span className="type-body font-medium">{label('components')}</span>
        {!!snapshot?.installation.conflicts.length &&
          <UnityHelp name={label('components')}>{snapshot.installation.conflicts.join(' · ')}</UnityHelp>}
      </div>
      <div className="nola-inline-field-controls">
        <div className="type-body" aria-live="polite">{label(desktop && snapshot ? installationLabels[snapshot.installation.status]
          : stage === 'restoring' || stage === 'preparing' ? stage : prepared ? 'prepared' : 'needsComponents')}</div>
        {(stage === 'needsComponents' || stage === 'restored') &&
          <Button variant="secondary" size="sm" aria-haspopup="dialog" disabled={disabled} onClick={() => setConfirmation('prepare')}>{label('prepare')}</Button>}
        {(prepared || desktop && snapshot?.installation.status === 'partial') && <Button variant="secondary" size="sm"
          aria-haspopup="dialog" disabled={disabled}
          onClick={() => setConfirmation('restore')}>{label('restore')}</Button>}
      </div>
    </Field>}
    {prepared && <Field className="nola-settings-field" data-tooltip-text={lockHint}>
      <div className="settings-row__title">
        <span className="type-body font-medium">{label('connection')}</span>
        {settingsPending && <UnityHelp name={label('connection')}>{label('connectionSettingsChanged')}</UnityHelp>}
      </div>
      <div className="nola-inline-field-controls">
        <div className="type-body" aria-live="polite">{label(settingsPending ? 'settingsPending'
          : stage === 'connected' || stage === 'waitingConnection' ? stage : 'needsRestart')}</div>
        {(stage === 'needsRestart' || desktop && (stage === 'waitingConnection' || stage === 'connected' && !unity.ready)) && <Button variant="secondary" size="sm" disabled={disabled}
          onClick={() => desktop ? connect() : changeStage('waitingConnection')}>{label('checkConnection')}</Button>}
      </div>
    </Field>}
    <Field className="nola-settings-field" data-tooltip-text={lockHint}>
      <FieldLabel htmlFor="game-unity-frameworks">{label('textFrameworks')}</FieldLabel>
      <Select multiple disabled={disabled} items={textFrameworks}
        value={frameworks.map(item => item.value)}
        onValueChange={values => {
          if (!values.length) { notifyError(label('frameworkRequired'), { supportCode: 'ARG-001' }); return }
          setTranslationOptions({ ugui: values.includes('ugui'), textMeshPro: values.includes('textMeshPro') })
        }}>
        <SelectTrigger id="game-unity-frameworks" title={frameworks.map(item => item.label).join(' · ')}>
          <SelectValue placeholder={t('screen.select')}>{selectionSummary(t, frameworks.map(item => item.label))}</SelectValue>
        </SelectTrigger>
        <SelectContent><SelectGroup>{textFrameworks.map(item =>
          <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectGroup></SelectContent>
      </Select>
    </Field>
    <Field className="nola-settings-field" data-tooltip-text={lockHint}>
      <div className="settings-row__title">
        <FieldLabel htmlFor="game-unity-max-characters">{label('maxCharacters')}</FieldLabel>
        <UnityHelp name={label('maxCharacters')}>{label('characterLimit')}</UnityHelp>
      </div>
      <Input id="game-unity-max-characters" type="number" min={1} max={2500} step={1} inputMode="numeric"
        disabled={disabled} value={maxDraft ?? translationOptions.maxCharacters}
        onChange={event => setMaxDraft(event.currentTarget.value)}
        onBlur={event => {
          const value = event.currentTarget.valueAsNumber
          if (!Number.isInteger(value) || value < 1 || value > 2500) notifyError(label('characterLimit'), { supportCode: 'ARG-001' })
          else if (value !== translationOptions.maxCharacters) setTranslationOptions({ maxCharacters: value })
          setMaxDraft(null)
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') { event.preventDefault(); event.currentTarget.value = String(translationOptions.maxCharacters); event.currentTarget.blur() }
        }} />
    </Field>
    {running && <Field className="nola-settings-field" data-tooltip-text={snapshot?.status === 'paused' ? resumeHint : undefined}>
      <FieldLabel htmlFor="game-unity-original">{pageText(language, 'originals')}</FieldLabel>
      <Switch id="game-unity-original" checked={original} disabled={busy || desktop && snapshot?.status === 'paused'} onCheckedChange={onOriginalChange}><SwitchThumb /></Switch>
    </Field>}
    <AlertDialog open={!!confirmation} onOpenChange={open => { if (!open && !busy) setConfirmation(undefined) }}>
      {confirmation && <AlertDialogContent initialFocus={confirmCancel} aria-busy={busy}>
        <AlertDialogHeader>
          <div className="settings-row__title">
            <AlertDialogTitle>{label(confirmation)}</AlertDialogTitle>
            <UnityHelp name={label(confirmation)}>BepInEx · {label('connector')}</UnityHelp>
          </div>
          <AlertDialogDescription>{label(confirmation === 'prepare' ? 'prepareHint' : 'restoreHint')}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="type-code wrap-anywhere">{directory?.name}</div>
        <AlertDialogFooter>
          <AlertDialogCancel ref={confirmCancel} disabled={busy}>{t('screen.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant={confirmation === 'restore' ? 'danger' : 'default'} disabled={busy}
            onClick={() => void confirm(confirmation).then(ok => { if (ok) setConfirmation(undefined) })}>
            {label(confirmation === 'prepare' ? busy ? 'preparing' : 'confirmPrepare' : busy ? 'restoring' : 'confirmRestore')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>}
    </AlertDialog>
  </>
}
