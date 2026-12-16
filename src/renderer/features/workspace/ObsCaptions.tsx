import { obsDefaults, obsLayout, obsOptions, type ObsStyle } from '../../../shared/obs-captions'
import { getBridge } from '@/store'
import { useEffect, useState } from 'react'
import { LANGUAGE_CODES, languageName } from '../../../shared/languages'
import { sharingLabels } from '../../../shared/sharing-labels'
import { SharingChoice } from './ShareCaptions'
import { Copy, Play, Radio, RotateCcw } from 'lucide-react'
import { ObsStyleFields } from '../settings/ObsStyleFields'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { CardContent } from '@/components/ui/card'
import { Dialog, DialogCloseButton, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { SettingsRow } from '../settings/SettingsRow'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { useI18n } from '@/i18n'

export { obsDefaults }

export function readObsStyle() {
  return obsOptions.shape.style.parse({ ...obsDefaults, ...readOptions('obs.style') })
}

function readOptions(key: string): Partial<typeof obsDefaults> & { enabled?: boolean; filter?: string } {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

export async function syncObs(change: Partial<Record<'meeting' | 'workspace', boolean>> = {}, source?: { scene: 'workspace' | 'meeting'; filter: string; reset?: boolean }) {
  const options = obsOptions.parse({
    style: readObsStyle(), ...(source && { source }), meeting: readOptions('obs.meeting').enabled === true,
    workspace: readOptions('obs.workspace').enabled === true, ...change,
  })
  if (!source && !options.meeting && !options.workspace && !Object.keys(change).length && !localStorage.getItem('obs.meeting') && !localStorage.getItem('obs.workspace')) return { workspace: '', meeting: '' }
  const configure = getBridge()?.app.configureObs
  if (!configure) {
    if (source || options.meeting || options.workspace) throw new Error('OBS_UNAVAILABLE')
    return { workspace: '', meeting: '' }
  }
  return configure(options)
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
    {lines.slice(-style.maxLines).map((line, i) => <div key={i} className="transition-opacity motion-reduce:transition-none"
      style={{ ...row, opacity: frame === 2 && style.duration ? 0 : 1 }}>
      <div dir="auto" style={source}>{line.source}</div>
      <div dir="auto" style={target}>{line.target}</div>
    </div>)}
  </div>
}

type Scene = 'workspace' | 'meeting'

export function ObsCaptions({ meeting = false }: { meeting?: boolean }) {
  const { t, language } = useI18n()
  const labels = sharingLabels(language)
  const [scene, setScene] = useState<Scene>(meeting ? 'meeting' : 'workspace')
  const [filter, setFilter] = useState('all')
  const [confirm, setConfirm] = useState(false)
  const [frame, setFrame] = useState(-1)
  const [open, setOpen] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [style, setStyle] = useState(readObsStyle)
  const [url, setUrl] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (frame < 0 || !open) return
    const timer = setTimeout(() => setFrame(frame < 2 ? frame + 1 : -1), frame === 1 ? 2400 : 1100)
    return () => clearTimeout(timer)
  }, [frame, open])

  async function select(next: Scene, value: string, output?: boolean, reset = false) {
    const key = 'obs.' + next
    const previous = readOptions(key)
    const active = output ?? previous.enabled === true
    setPending(true)
    setConfirm(false)
    try {
      const addresses = await syncObs({ [next]: active }, { scene: next, filter: value === 'all' ? '' : value, reset })
      localStorage.setItem(key, JSON.stringify({ enabled: active, filter: value }))
      setScene(next)
      setFilter(value)
      setEnabled(active)
      setUrl(addresses[next])
      if (reset) notifySuccess(t('common.saved'))
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    } finally { setPending(false) }
  }

  function showScene(next: Scene) {
    const saved = readOptions('obs.' + next)
    const last = saved.filter ?? 'all'
    const valid = next === 'meeting' ? ['uplink', 'downlink'].includes(last) : LANGUAGE_CODES.some(code => code === last)
    void select(next, valid ? last : 'all')
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      notifySuccess(t('common.copied'))
    } catch (cause) { notifyError(t('suite.actionFailed'), { cause }) }
  }

  function write(change: Partial<ObsStyle>) {
    const next = { ...style, ...change }
    try {
      localStorage.setItem('obs.style', JSON.stringify(next))
      setStyle(next)
      void syncObs().catch(cause => notifyError(t('suite.actionFailed'), { cause }))
    } catch (cause) { notifyError(t('suite.actionFailed'), { cause }) }
  }

  return <Dialog open={open} onOpenChange={next => {
    if (next) {
      setFrame(-1)
      setUrl('')
      setStyle(readObsStyle())
      showScene(meeting ? 'meeting' : 'workspace')
    }
    setOpen(next)
  }}>
    <DialogTrigger render={<Button variant="secondary" />}><Radio data-icon="inline-start" />{t('obs.title')}</DialogTrigger>
    <DialogContent className="obs-dialog">
      <DialogHeader><DialogTitle>{t('obs.title')}</DialogTitle><DialogCloseButton /></DialogHeader>
      <CardContent className="flex min-h-0 min-w-0 flex-col gap-(--panel-gap) overflow-x-hidden overflow-y-auto">
        <div inert={pending}>
          <SettingsRow label={t('obs.enable')}>
            <Switch aria-label={t('obs.enable')} checked={enabled} onCheckedChange={on => void select(scene, filter, on)}><SwitchThumb /></Switch>
          </SettingsRow>
          <SharingChoice label={labels.scene} value={scene} choices={{ workspace: labels.live, meeting: labels.meeting }}
            change={next => showScene(next === 'meeting' ? 'meeting' : 'workspace')} />
          <SharingChoice label={scene === 'meeting' ? labels.lane : labels.language} value={filter}
            choices={scene === 'meeting' ? { all: labels.all, uplink: labels.outgoing, downlink: labels.incoming }
              : { all: labels.all, ...Object.fromEntries(LANGUAGE_CODES.map(code => [code, languageName(code, language)])) }}
            change={value => void select(scene, value)} />
          <SettingsRow label={t('obs.url')}>
            <InputGroup>
              <InputGroupInput aria-label={t('obs.url')} readOnly value={url} placeholder={pending ? labels.loading : labels.again}
                onFocus={event => event.target.select()} />
              <InputGroupAddon align="inline-end" className="gap-0 has-[>button]:mr-0">
                <Button variant="bare" size="icon-sm" disabled={!url || pending} onClick={() => void copy()}
                  aria-label={t('obs.copy')} tooltip={t('obs.copy')}><Copy /></Button>
                <Button variant="bare" size="icon-sm" disabled={pending} onClick={() => url ? setConfirm(true) : showScene(scene)}
                  aria-label={url ? labels.reset : labels.again} tooltip={url ? labels.reset : labels.again}><RotateCcw /></Button>
              </InputGroupAddon>
            </InputGroup>
          </SettingsRow>
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 pb-(--label-gap)">
            <span>{t('shellUi.captionPreview')}</span>
            <Button variant="secondary" size="sm" disabled={frame >= 0} onClick={() => setFrame(0)}>
              <Play data-icon="inline-start" />{labels.sample}
            </Button>
          </div>
          <ObsPreview style={style} frame={frame} />
        </div>
        <div>
          <ObsStyleFields style={style} write={write} />
          <Button variant="secondary" size="sm" onClick={() => write(obsDefaults)}>{t('modelsSettingsUi.resetAppearance')}</Button>
        </div>
      </CardContent>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{labels.reset}</AlertDialogTitle>
            <AlertDialogDescription>{labels.confirm}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="danger" onClick={() => void select(scene, filter, enabled, true)}>{labels.reset}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  </Dialog>
}
