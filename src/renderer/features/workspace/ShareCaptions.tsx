import { useEffect, useMemo, useRef, useState } from 'react'
import { renderSVG } from 'uqr'
import { Copy } from 'lucide-react'
import { languageName } from '../../../shared/languages'
import { sharingLabels } from '../../../shared/sharing-labels'
import type { ShareAction, ShareState } from '../../../shared/caption-sharing'
import { meetingTitleFor } from '@/meeting-format'
import { useI18n } from '@/i18n'
import { getBridge, stores, useStore } from '@/store'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CaptionOutputCard } from './CaptionOutputCard'
import { SettingSelect } from '../settings/SettingsPage'
import { CaptionField } from '../settings/ObsStyleFields'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'

function useSharing(options = false) {
  const [networks, setNetworks] = useState<NonNullable<ShareState['networks']>>([])
  const [state, setState] = useState<ShareState>()
  const { t, language } = useI18n()
  const copy = sharingLabels(language)
  const [pending, setPending] = useState(false)
  const revision = useRef(0)
  useEffect(() => {
    const api = getBridge()?.app
    const refresh = () => {
      const id = ++revision.current
      void api?.shareCaptions?.({ action: options ? 'options' : 'status' }).then(next => {
        if (id !== revision.current) return
        setState(next)
        if (next.networks) setNetworks(next.networks)
      }).catch(() => { if (id === revision.current) setState(undefined) })
    }
    refresh()
    return api?.onShareChanged?.(refresh)
  }, [options])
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
  return { state, command, pending, copy, networks }
}

export function StopSharing() {
  const { state, command, pending, copy } = useSharing()
  if (!state?.url) return null
  return <Button className="nola-no-drag" size="sm" variant="secondary" disabled={pending}
    onClick={() => void command({ action: 'stop' })}>{copy.active} · {copy.stop}</Button>
}

export function SharingChoice({ label, value, choices, change, disabled }: {
  label: string; value: string; choices: Record<string, string>; change: (value: string) => void; disabled?: boolean
}) {
  return <CaptionField label={label}>
    <SettingSelect ariaLabel={label} value={value} isDisabled={disabled}
      options={Object.entries(choices).map(([value, label]) => ({ value, label }))} onChange={change} />
  </CaptionField>
}

// Keep edits when switching between the settings and transcript in the same window.
// Starting a session never turns on LAN sharing.
const drafts = new Map<string, { name: string; address: string; minutes: string }>()

export function ShareCaptions({ meeting = false, face = false, targets }: {
  meeting?: boolean; face?: boolean; targets: readonly string[]
}) {
  const { t, language } = useI18n()
  const { state, command, pending, copy, networks } = useSharing(true)
  const scene = face ? 'face' : meeting ? 'meeting' : 'workspace'
  const [draft, setDraft] = useState(() => drafts.get(scene) ?? { name: '', address: '', minutes: '0' })
  function patch(change: Partial<typeof draft>) {
    const next = { ...draft, ...change }
    drafts.set(scene, next)
    setDraft(next)
  }
  const meetingId = useStore(stores.session, session => session.meetingId)
  const record = useStore(stores.meetings, store => store.meetings.find(item => item.meetingId === meetingId))
  const fallback = meeting || face ? copy.meeting : record ? meetingTitleFor(record, language) : copy.live
  const current = state?.scene === scene ? state : undefined
  const url = current?.url
  const qr = useMemo(() => url ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSVG(url, { border: 4 })) : '', [url])
  const languages = current?.available.length ? current.available : targets
  const names = [t('records.detailSource'), ...new Set(languages.filter(code => !['source', 'none', 'auto'].includes(code)).map(code => languageName(code, language)))].join(' · ')
  const address = networks.find(net => net.address === draft.address)?.address ?? (networks.length === 1 ? networks[0].address : '')
  const disabled = !!url || pending
  function toggle(on: boolean) {
    if (!on) { void command({ action: 'stop' }); return }
    if (!current?.session || !current.available.length || current.paused) return
    if (!address) { notifyError(networks.length ? t('meeting.select') + ' ' + copy.network : copy.networkMissing); return }
    void command({
      action: 'start', scene, session: current.session, title: (draft.name.trim() || fallback).slice(0, 120),
      address, languages: current.available, minutes: draft.minutes === '30' ? 30 : draft.minutes === '60' ? 60 : 0,
    })
  }
  return <CaptionOutputCard title={copy.title} enabled={!!url} hint={!current?.session ? copy.startFirst : undefined}
    disabled={pending || !url && (!current?.session || !current.available.length || current.paused)} onChange={toggle}>
    <SharingChoice label={copy.network} value={address} disabled={disabled}
      choices={{ ...(!address ? { '': t('meeting.select') } : {}), ...Object.fromEntries(networks.map(net => [net.address, net.name + ' · ' + net.address])) }}
      change={address => patch({ address })} />
    <CaptionField label={t('session.name')}>
      <Input aria-label={t('session.name')} value={url ? current?.title ?? fallback : draft.name} maxLength={120}
        placeholder={fallback} disabled={disabled} onChange={event => patch({ name: event.target.value })} />
    </CaptionField>
    <CaptionField label={copy.language}><span className="truncate" title={names}>{names}</span></CaptionField>
    <SharingChoice label={copy.duration} value={draft.minutes} disabled={disabled}
      choices={{ 0: copy.untilEnd, 30: '30 ' + copy.minutes, 60: '60 ' + copy.minutes }} change={minutes => patch({ minutes })} />
    {url && <div className="col-span-full flex min-w-0 flex-wrap items-center gap-(--panel-gap)">
      <img src={qr} alt={copy.title} className="size-44 max-w-full" />
      <div className="flex min-w-0 flex-1 basis-xs flex-col gap-(--label-gap)">
        <p className="type-body">{current.connections} {copy.connections} · {current.expires ? new Date(current.expires).toLocaleTimeString(language) : copy.untilEnd}</p>
        <InputGroup>
          <InputGroupInput readOnly value={url} aria-label={copy.title} />
          <InputGroupAddon align="inline-end" className="has-[>button]:mr-0"><Button size="icon-sm" variant="bare" aria-label={t('obs.copy')} tooltip={t('obs.copy')}
            onClick={() => void navigator.clipboard.writeText(url).then(() => notifySuccess(t('common.copied'))).catch(() => notifyError(t('suite.actionFailed')))}><Copy /></Button></InputGroupAddon>
        </InputGroup>
        <Button variant="secondary" className="self-start" disabled={pending} onClick={() => void command({ action: 'rotate' })}>{copy.rotate}</Button>
      </div>
    </div>}
  </CaptionOutputCard>
}
