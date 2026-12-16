import { useEffect, useMemo, useRef, useState } from 'react'
import { renderSVG } from 'uqr'
import { Copy, Share2 } from 'lucide-react'
import { languageName } from '../../../shared/languages'
import { sharingLabels } from '../../../shared/sharing-labels'
import type { ShareAction, ShareState } from '../../../shared/caption-sharing'
import { meetingTitleFor } from '@/meeting-format'
import { useI18n } from '@/i18n'
import { getBridge, stores, useStore } from '@/store'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogCloseButton, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SettingsRow } from '../settings/SettingsRow'

function useSharing() {
  const [state, setState] = useState<ShareState>()
  const { t, language } = useI18n()
  const copy = sharingLabels(language)
  const [pending, setPending] = useState(false)
  const revision = useRef(0)
  useEffect(() => {
    const api = getBridge()?.app
    const refresh = () => {
      const id = ++revision.current
      void api?.shareCaptions?.({ action: 'status' }).then(next => {
        if (id === revision.current) setState(next)
      }).catch(() => { if (id === revision.current) setState(undefined) })
    }
    refresh()
    return api?.onShareChanged?.(refresh)
  }, [])
  async function command(request: ShareAction) {
    setPending(true)
    try {
      const result = await getBridge()?.app.shareCaptions?.(request)
      if (!result) throw new Error('SHARE_UNAVAILABLE')
      revision.current++
      setState(result)
      return result
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    } finally { setPending(false) }
  }
  return { state, command, pending, copy }
}

export function StopSharing() {
  const { state, command, pending, copy } = useSharing()
  if (!state?.url) return null
  return <Button className="nola-no-drag" size="sm" variant="secondary" disabled={pending}
    onClick={() => void command({ action: 'stop' })}>{copy.active} · {copy.stop}</Button>
}

export function SharingChoice({ label, value, choices, change }: {
  label: string; value: string; choices: Record<string, string>; change: (value: string) => void
}) {
  return <SettingsRow label={label}>
    <Select value={value} onValueChange={next => { if (next !== null) change(next) }}>
      <SelectTrigger aria-label={label}><SelectValue>{choices[value] ?? '—'}</SelectValue></SelectTrigger>
      <SelectContent><SelectGroup>
        {Object.entries(choices).map(([id, name]) => <SelectItem value={id} key={id}>{name}</SelectItem>)}
      </SelectGroup></SelectContent>
    </Select>
  </SettingsRow>
}

export function ShareCaptions({ meeting = false, face = false }: { meeting?: boolean; face?: boolean }) {
  const { t, language } = useI18n()
  const { state, command, pending, copy } = useSharing()
  const [open, setOpen] = useState(false)
  const [networks, setNetworks] = useState<NonNullable<ShareState['networks']>>([])
  const [address, setAddress] = useState('')
  const [minutes, setMinutes] = useState('0')
  const meetingId = useStore(stores.session, session => session.meetingId)
  const record = useStore(stores.meetings, store => store.meetings.find(item => item.meetingId === meetingId))
  const [name, setName] = useState('')
  const title = meeting || face ? name.trim() || copy.meeting : record ? meetingTitleFor(record, language) : copy.live
  const url = state?.url
  const sharing = !!url
  useEffect(() => {
    if (!sharing) setOpen(false)
  }, [sharing, state?.session])
  const qr = useMemo(() => url ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSVG(url, { border: 4 })) : '', [url])
  if (!state?.session || state.scene !== (face ? 'face' : meeting ? 'meeting' : 'workspace') || !state.available.length) {
    return <Button variant="secondary" disabled tooltip={copy.startFirst}>
      <Share2 data-icon="inline-start" />{copy.title}
    </Button>
  }
  const scene = state.scene
  const session = state.session
  const allowed = state.available
  const names = (languages: string[]) => [t('records.detailSource'), ...languages.filter(code => code !== 'source').map(code => languageName(code, language))].join(' · ')
  return <Dialog open={open} onOpenChange={next => {
    setOpen(next)
    if (next && !url) {
      setNetworks([])
      setAddress('')
      setName('')
      setMinutes('0')
      void command({ action: 'options' }).then(result => {
        const list = result?.networks ?? []
        setNetworks(list)
        if (!list.length && result) notifyError(copy.networkMissing)
        setAddress(list.length === 1 ? list[0].address : '')
      })
    }
  }}>
    <DialogTrigger render={<Button variant="secondary" disabled={!url && state.paused} />}>
      <Share2 data-icon="inline-start" />{url ? copy.active : copy.title}
    </DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle className="truncate">{url ? state.title : copy.title}</DialogTitle><DialogCloseButton /></DialogHeader>
      <div className="min-h-0 overflow-y-auto">
        {url ? <>
          <img src={qr} alt={copy.title} className="mx-auto size-44" />
          <p className="type-muted py-(--label-gap) text-center">{names(state.languages)} · {state.connections} {copy.connections} · {state.expires ? new Date(state.expires).toLocaleTimeString(language) : copy.untilEnd}</p>
          <InputGroup>
            <InputGroupInput readOnly value={url} aria-label={copy.title} />
            <InputGroupAddon align="inline-end" className="has-[>button]:mr-0"><Button size="icon-sm" variant="bare" aria-label={t('obs.copy')} tooltip={t('obs.copy')}
              onClick={() => void navigator.clipboard.writeText(url).then(() => notifySuccess(t('common.copied'))).catch(() => notifyError(t('suite.actionFailed')))}><Copy /></Button></InputGroupAddon>
          </InputGroup>
        </> : <>
          <SharingChoice label={copy.network} value={address} choices={Object.fromEntries(networks.map(n => [n.address, n.name + ' · ' + n.address]))} change={setAddress} />
          <SettingsRow label={t('session.name')}>
            {meeting || face ? <Input aria-label={t('session.name')} value={name} maxLength={120} placeholder={copy.meeting}
              onChange={event => setName(event.target.value)} /> : <span className="truncate">{title}</span>}
          </SettingsRow>
          <SettingsRow label={copy.language}><span>{names(allowed)}</span></SettingsRow>
          <SharingChoice label={copy.duration} value={minutes} choices={{ 0: copy.untilEnd, 30: '30 ' + copy.minutes, 60: '60 ' + copy.minutes }} change={setMinutes} />
        </>}
      </div>
      <DialogFooter>{url ? <>
        <Button variant="secondary" disabled={pending} onClick={() => void command({ action: 'rotate' })}>{copy.rotate}</Button>
        <Button variant="danger" disabled={pending} onClick={async () => { if (await command({ action: 'stop' })) setOpen(false) }}>{copy.stop}</Button>
      </> : <>
        <Button variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
        <Button disabled={pending || !address || !allowed.length || state.paused} onClick={() => void command({
          action: 'start', scene, session, title: title.slice(0, 120), address, languages: allowed, minutes: minutes === '30' ? 30 : minutes === '60' ? 60 : 0,
        })}>{copy.start}</Button>
      </>}</DialogFooter>
    </DialogContent>
  </Dialog>
}
