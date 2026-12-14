import { obsOptions } from '../../../shared/obs-captions'
import { getBridge } from '@/store'
import { useState } from 'react'
import { Copy, Radio } from 'lucide-react'
import { fontFamilyCss } from '../../../shared/desktop-appearance'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { CardContent } from '@/components/ui/card'
import { Dialog, DialogCloseButton, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { SettingsRow } from '../settings/SettingsRow'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { useI18n } from '@/i18n'

export const obsDefaults = {
  display: 'both', align: 'center', font: 'Microsoft YaHei', weight: 500, lineHeight: 1.4,
  sourceSize: 20, targetSize: 24, sourceColor: '#FFFFFF', targetColor: '#87D5FF',
  background: '#0D0E10', opacity: 80, duration: 5, delay: 0,
}

export function readObsStyle() {
  return { ...obsDefaults, ...readOptions('obs.style') }
}

function readOptions(key: string): Partial<typeof obsDefaults> & { enabled?: boolean } {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

export async function syncObs(change: Partial<Record<'meeting' | 'workspace', boolean>> = {}) {
  const options = obsOptions.parse({
    style: readObsStyle(), meeting: readOptions('obs.meeting').enabled === true,
    workspace: readOptions('obs.workspace').enabled === true, ...change,
  })
  if (!options.meeting && !options.workspace && !Object.keys(change).length) return { workspace: '', meeting: '' }
  const configure = getBridge()?.app.configureObs
  if (!configure) {
    if (options.meeting || options.workspace) throw new Error('OBS_UNAVAILABLE')
    return { workspace: '', meeting: '' }
  }
  return configure(options)
}

export function ObsPreview({ style }: { style: typeof obsDefaults }) {
  const { language, t } = useI18n()
  return <div role="region" aria-label={t('shellUi.captionPreview')} className="rounded-lg bg-muted p-4 wrap-anywhere" style={{
    fontFamily: fontFamilyCss(style.font), fontWeight: style.weight, lineHeight: style.lineHeight,
    textAlign: style.align === 'left' ? 'left' : style.align === 'right' ? 'right' : 'center',
    backgroundColor: style.background + Math.round(style.opacity * 2.55).toString(16).padStart(2, '0'),
  }}>
    {style.display !== 'target' && <div style={{ color: style.sourceColor, fontSize: style.sourceSize }}>
      {language === 'en' ? '欢迎来到直播间' : 'Welcome to the stream!'}
    </div>}
    {style.display !== 'source' && <div style={{ color: style.targetColor, fontSize: style.targetSize }}>{t('obs.greeting')}</div>}
  </div>
}

export function ObsCaptions({ meeting = false }: { meeting?: boolean }) {
  const { t } = useI18n()
  const key = meeting ? 'obs.meeting' : 'obs.workspace'
  const [open, setOpen] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [style, setStyle] = useState(readObsStyle)
  const scene = meeting ? 'meeting' : 'workspace'
  const [url, setUrl] = useState('')
  const [pending, setPending] = useState(false)
  async function save() {
    setPending(true)
    try {
      const addresses = await syncObs({ [scene]: enabled })
      localStorage.setItem(key, JSON.stringify({ enabled }))
      setUrl(addresses[scene])
      if (!enabled || url) setOpen(false)
      else notifySuccess(t('common.saved'))
    } catch (cause) {
      void syncObs().catch(() => {})
      notifyError(t('suite.actionFailed'), { cause })
    } finally {
      setPending(false)
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      notifySuccess(t('common.copied'))
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    }
  }
  return <Dialog open={open} onOpenChange={next => {
    if (next) {
      const saved = readOptions(key).enabled === true
      setEnabled(saved)
      setUrl('')
      if (saved) void syncObs().then(addresses => setUrl(addresses[scene])).catch(cause => notifyError(t('suite.actionFailed'), { cause }))
      setStyle(readObsStyle())
    }
    setOpen(next)
  }}>
    <DialogTrigger render={<Button variant="secondary" />}><Radio data-icon="inline-start" />{t('obs.title')}</DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>{t('obs.title')}</DialogTitle><DialogCloseButton /></DialogHeader>
      <CardContent>
        <div className="mb-4">
          <SettingsRow label={t('obs.enable')}>
            <Switch aria-label={t('obs.enable')} disabled={pending} checked={enabled} onCheckedChange={setEnabled}><SwitchThumb /></Switch>
          </SettingsRow>
          <SettingsRow label={t('obs.url')}>
            <InputGroup>
              <InputGroupInput aria-label={t('obs.url')} readOnly disabled={!enabled || !url} value={enabled ? url : ''} />
              <InputGroupAddon align="inline-end">
                <Button variant="bare" size="icon-sm" disabled={!enabled || !url} onClick={() => void copy()} aria-label={t('obs.copy')}><Copy /></Button>
              </InputGroupAddon>
            </InputGroup>
          </SettingsRow>
        </div>
        <ObsPreview style={style} />
      </CardContent>
      <DialogFooter>
        <Button variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
        <Button disabled={pending} onClick={save}>{t('suite.save')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
