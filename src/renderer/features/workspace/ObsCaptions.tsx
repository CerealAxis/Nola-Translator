import { obsDefaults, obsLayout, obsOptions, type ObsOptions, type ObsStyle } from '../../../shared/obs-captions'
import { getBridge, stores, useStore } from '@/store'
import { DEFAULT_SETTINGS } from '@/bridge'
import { useModelOptions } from '@/model-options'
import { quickGatewayBinding } from '../../../shared/model-policy'
import { defaultDesktopS2s, quickTargets } from '../../../shared/live-translation'
import { captionLanguages, selectedCaptions } from '../../../shared/caption-sharing'
import { useEffect, useState } from 'react'
import { sharingLabels } from '../../../shared/sharing-labels'
import { CaptionLanguages, SharingChoice } from './ShareCaptions'
import { Copy, Play, RotateCcw } from 'lucide-react'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { CaptionField, ObsStyleFields } from '../settings/ObsStyleFields'
import { CaptionOutputCard } from './CaptionOutputCard'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useI18n } from '@/i18n'

export { obsDefaults }

export function readObsStyle() {
  return obsOptions.shape.style.parse({ ...obsDefaults, ...readOptions('obs.style') })
}

function readOptions(key: string): Partial<typeof obsDefaults> & { enabled?: boolean; filter?: string; languages?: string[] } {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function readWorkspaceLanguages() {
  const result = obsOptions.shape.workspaceLanguages.safeParse(readOptions('obs.workspace').languages)
  return result.success ? result.data : undefined
}

export async function syncObs(change: Partial<Pick<ObsOptions, 'meeting' | 'workspace' | 'workspaceLanguages'>> = {},
  source?: { scene: 'workspace' | 'meeting'; filter: string; reset?: boolean }) {
  const options = obsOptions.parse({
    style: readObsStyle(), ...(source && { source }), meeting: readOptions('obs.meeting').enabled === true,
    workspace: readOptions('obs.workspace').enabled === true, workspaceLanguages: readWorkspaceLanguages(), ...change,
  })
  if (!source && !options.meeting && !options.workspace && !Object.keys(change).length && !localStorage.getItem('obs.meeting') && !localStorage.getItem('obs.workspace')) return { workspace: '', meeting: '' }
  const configure = getBridge()?.app.configureObs
  if (!configure) {
    if (source || options.meeting || options.workspace) throw new Error('OBS_UNAVAILABLE')
    return { workspace: '', meeting: '' }
  }
  return configure(options)
}

const previewSegmenter = typeof Intl.Segmenter === 'undefined' ? null : new Intl.Segmenter()

function previewText(text: string, playing: boolean) {
  if (!playing) return text
  const chars = previewSegmenter ? Array.from(previewSegmenter.segment(text), item => item.segment) : Array.from(text)
  return chars.map((char, i) => (
    <span key={i} className="nola-caption-change" data-entering="true"
      style={{ animationDelay: `calc(var(--dur-enter) * ${i / 8})` }}>{char}</span>
  ))
}

export function ObsPreview({ style, frame = -1 }: { style: ObsStyle; frame?: number }) {
  const { language, t } = useI18n()
  const labels = sharingLabels(language)
  const { frame: container, row, source, target } = obsLayout(style)
  const example = language === 'en' ? '欢迎来到直播间' : 'Welcome to the stream!'
  const lines = [{ source: example, target: frame === 0 && style.display !== 'target' ? '' : t('obs.greeting') }]
  if (frame === 1 || frame === 2) lines.push({
    source: language === 'en' ? '今天我们一起讨论下一步计划。' : 'Let’s discuss the next steps today.',
    target: labels.example,
  })
  return <div role="region" aria-label={t('shellUi.captionPreview')} className="rounded-lg bg-muted" style={container}>
    {lines.slice(-style.maxLines).map(line => <div key={line.source} className="transition-opacity motion-reduce:transition-none"
      style={{ ...row, opacity: frame === 2 && style.duration ? 0 : 1 }}>
      <div dir="auto" style={source}>{previewText(line.source, frame >= 0)}</div>
      <div dir="auto" style={target}>{previewText(line.target, frame >= 0)}</div>
    </div>)}
  </div>
}

type Scene = 'workspace' | 'meeting'

function WorkspaceSource({ setScene }: { setScene: (scene: Scene) => void }) {
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const options = useModelOptions(quickGatewayBinding(settings, 'asr'), quickGatewayBinding(settings, 'mt'))
  const s2s = settings.realtime?.quickS2sModel === undefined ? defaultDesktopS2s(settings) : settings.realtime.quickS2sModel
  const { targets } = quickTargets(settings, settings.translation.targetLanguage, !!s2s, options.targetLanguages)
  return <ObsSource scene="workspace" setScene={setScene} targets={targets} />
}

export function ObsCaptions({ meeting = false, targets, meetingHasTranslations }: {
  meeting?: boolean; targets?: readonly string[]; meetingHasTranslations?: boolean
}) {
  const [scene, setScene] = useState<Scene>(meeting ? 'meeting' : 'workspace')
  if (scene === 'workspace' && !targets) return <WorkspaceSource setScene={setScene} />
  return <ObsSource key={scene} scene={scene} setScene={setScene} targets={targets}
    meetingHasTranslations={meetingHasTranslations} />
}

function ObsSource({ scene, setScene, targets, meetingHasTranslations }: {
  scene: Scene; setScene: (scene: Scene) => void; targets?: readonly string[]; meetingHasTranslations?: boolean
}) {
  const { t, language } = useI18n()
  const labels = sharingLabels(language)
  const [baseStyle, setStyle] = useState(readObsStyle)
  const [languages, setLanguages] = useState(readWorkspaceLanguages)
  const live = useStore(stores.session, state => state.sessionId ? state.liveConfig : undefined)
  const savedMeetingHasTranslations = useStore(stores.settings, state => {
    const mode = state.settings?.meetingMode
    return !mode || mode.uplinkEnabled || mode.downlinkEnabled
  })
  const available = captionLanguages(live ? live.outputMode === 'source' ? [] : live.targetLanguages : targets ?? [])
  const selected = selectedCaptions(available, languages)
  const hasTranslations = scene === 'meeting'
    ? meetingHasTranslations ?? savedMeetingHasTranslations
    : available.length > 1
  const workspaceDisplay = !selected.includes('source') ? 'target' : selected.length === 1 ? 'source' : 'both'
  const style: ObsStyle = { ...baseStyle,
    display: scene === 'workspace' ? workspaceDisplay : hasTranslations ? baseStyle.display : 'source',
  }
  const [saved] = useState(() => readOptions('obs.' + scene))
  const [initialFilter] = useState(() => {
    const last = saved.filter ?? 'all'
    const valid = scene === 'meeting' && ['uplink', 'downlink'].includes(last)
    return valid ? last : 'all'
  })
  const [filter, setFilter] = useState(initialFilter)
  const [confirm, setConfirm] = useState(false)
  const [frame, setFrame] = useState(-1)
  const [enabled, setEnabled] = useState(saved.enabled === true)
  const [url, setUrl] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (frame < 0 || !enabled) return
    const timer = setTimeout(() => setFrame(frame < 2 ? frame + 1 : -1), frame === 1 ? 2400 : 1100)
    return () => clearTimeout(timer)
  }, [frame, enabled])

  useEffect(() => {
    if (!saved.enabled) return
    let current = true
    setPending(true)
    void syncObs({}, { scene, filter: initialFilter === 'all' ? '' : initialFilter }).then(addresses => { if (current) setUrl(addresses[scene]) })
      .catch(cause => { if (current) notifyError(t('suite.actionFailed'), { cause }) })
      .finally(() => { if (current) setPending(false) })
    return () => { current = false }
  }, [saved.enabled, scene, initialFilter, t])

  async function select(value: string, active = enabled, reset = false, selection: { languages?: string[] } = { languages }) {
    const key = 'obs.' + scene
    setPending(true)
    setConfirm(false)
    try {
      const change = scene === 'workspace' ? { workspace: active, workspaceLanguages: selection.languages } : { meeting: active }
      const addresses = active || enabled
        ? await syncObs(change, { scene, filter: value === 'all' ? '' : value, reset })
        : undefined
      localStorage.setItem(key, JSON.stringify({ enabled: active, filter: value, languages: change.workspaceLanguages }))
      setLanguages(change.workspaceLanguages)
      setFrame(-1)
      setFilter(value)
      setEnabled(active)
      setUrl(addresses?.[scene] ?? '')
      if (reset) notifySuccess(t('common.saved'))
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    } finally { setPending(false) }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      notifySuccess(t('common.copied'))
    } catch (cause) { notifyError(t('suite.actionFailed'), { cause }) }
  }

  function chooseLanguages(codes?: string[]) {
    void select('all', enabled, false, { languages: codes })
  }

  function write(change: Partial<ObsStyle>) {
    if (scene === 'workspace' && change.display && Object.keys(change).length === 1) {
      const translations = selected.filter(code => code !== 'source')
      const chosen = translations.length ? translations : available.slice(1)
      const next = change.display === 'source' ? ['source'] : change.display === 'target' ? chosen : ['source', ...chosen]
      if (next.length) chooseLanguages(next.length === available.length ? undefined : next)
      return
    }
    const next = { ...baseStyle, ...change }
    try {
      localStorage.setItem('obs.style', JSON.stringify(next))
      setStyle(next)
      void syncObs().catch(cause => notifyError(t('suite.actionFailed'), { cause }))
    } catch (cause) { notifyError(t('suite.actionFailed'), { cause }) }
  }

  return <CaptionOutputCard title={t('obs.title')} enabled={enabled} disabled={pending}
    onChange={on => void select(filter, on)}>
    <SharingChoice label={labels.scene} value={scene} disabled={pending} choices={{ workspace: labels.live, meeting: labels.meeting }}
      change={next => setScene(next === 'meeting' ? 'meeting' : 'workspace')} />
    {scene === 'workspace' && <CaptionLanguages available={available} selected={selected} disabled={pending}
      change={chooseLanguages} />}
    {scene === 'meeting' && hasTranslations && <SharingChoice disabled={pending} label={labels.lane} value={filter}
      choices={{ all: labels.all, uplink: labels.outgoing, downlink: labels.incoming }}
      change={value => void select(value)} />}
    {enabled && <>
      <CaptionField label={t('obs.url')}>
        <InputGroup>
          <InputGroupInput aria-label={t('obs.url')} readOnly value={url} placeholder={pending ? labels.loading : labels.again}
            onFocus={event => event.target.select()} />
          <InputGroupAddon align="inline-end" className="gap-0 has-[>button]:mr-0">
            <Button variant="bare" size="icon-sm" disabled={!url || pending} onClick={() => void copy()}
              aria-label={t('obs.copy')} tooltip={t('obs.copy')}><Copy /></Button>
            <Button variant="bare" size="icon-sm" disabled={pending} onClick={() => url ? setConfirm(true) : void select(filter)}
              aria-label={url ? labels.reset : labels.again} tooltip={url ? labels.reset : labels.again}><RotateCcw /></Button>
          </InputGroupAddon>
        </InputGroup>
      </CaptionField>
      <ObsStyleFields style={style} hasTranslations={hasTranslations} write={write} />
      <div className="col-span-full flex flex-wrap items-center gap-(--label-gap)">
        <span>{t('shellUi.captionPreview')}</span>
        <Button variant="secondary" className="ms-auto" size="sm" onClick={() => write(obsDefaults)}>{t('modelsSettingsUi.resetAppearance')}</Button>
        <Button variant="secondary" size="sm" disabled={frame >= 0} onClick={() => setFrame(0)}>
          <Play data-icon="inline-start" />{labels.sample}
        </Button>
      </div>
      <div className="col-span-full"><ObsPreview style={style} frame={frame} /></div>
    </>}
    <AlertDialog open={confirm} onOpenChange={setConfirm}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{labels.reset}</AlertDialogTitle>
          <AlertDialogDescription>{labels.confirm}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="danger" onClick={() => void select(filter, enabled, true)}>{labels.reset}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </CaptionOutputCard>
}
