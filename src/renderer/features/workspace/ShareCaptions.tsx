import { useEffect, useMemo, useRef, useState } from 'react'
import { renderSVG } from 'uqr'
import { Copy } from 'lucide-react'
import { sharingLabels } from '../../../shared/sharing-labels'
import { captionLanguages, selectedCaptions, type ShareAction, type ShareState } from '../../../shared/caption-sharing'
import { meetingTitleFor } from '@/meeting-format'
import { selectionSummary, useI18n } from '@/i18n'
import { getBridge, stores, useStore } from '@/store'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { languageOptionLabel } from '@/components/primitives/LanguageDirectionSelect'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CaptionOutputCard } from './CaptionOutputCard'
import { SettingSelect } from '../settings/SettingsControls'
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

export function CaptionLanguages({ available, selected, disabled, change }: {
  available: string[]; selected: string[]; disabled: boolean; change: (languages?: string[]) => void
}) {
  const { t, language } = useI18n()
  if (available.length <= 1) return null
  const copy = sharingLabels(language)
  const name = (code: string) => code === 'source' ? t('records.detailSource') : languageOptionLabel(code, language, false)
  const labels = selected.map(name)
  return <CaptionField label={copy.language}>
    <div className="select settings-control-field">
      <Select<string, true> multiple value={selected} disabled={disabled} onValueChange={values => {
        if (values.length) change(values.length === available.length ? undefined : values)
      }}>
        <SelectTrigger className="settings-select-trigger" aria-label={copy.language} title={labels.join(' · ')}>
          <SelectValue>{selected.length === available.length
            ? copy.all : selectionSummary(t, labels, 'languages')}</SelectValue>
        </SelectTrigger>
        <SelectContent className="settings-select-content" align="start" alignItemWithTrigger={false}>
          <SelectGroup>
            {available.map(code => <SelectItem key={code} value={code} className="settings-select-item"
              disabled={selected.length === 1 && selected[0] === code}>{name(code)}</SelectItem>)}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  </CaptionField>
}

// Keep edits when switching between the settings and transcript in the same window.
// Starting a session never turns on LAN sharing.
type SharingDraft = { name: string; address: string; minutes: string; languages?: string[] }
const drafts = new Map<string, SharingDraft>()

export function ShareCaptions({ meeting = false, face = false, targets }: {
  meeting?: boolean; face?: boolean; targets: readonly string[]
}) {
  const { t, language } = useI18n()
  const { state, command, pending, copy, networks } = useSharing(true)
  const scene = face ? 'face' : meeting ? 'meeting' : 'workspace'
  const [draft, setDraft] = useState<SharingDraft>(() => drafts.get(scene) ?? { name: '', address: '', minutes: '0' })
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
  const available = captionLanguages(current?.session ? current.available : targets)
  const selected = selectedCaptions(available, url ? current.languages : draft.languages)
  const qr = useMemo(() => url ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSVG(url, { border: 4 })) : '', [url])
  const address = networks.find(net => net.address === draft.address)?.address ?? (networks.length === 1 ? networks[0].address : '')
  const disabled = !!url || pending
  function toggle(on: boolean) {
    if (!on) { void command({ action: 'stop' }); return }
    if (!current?.session || !current.available.length || current.paused) return
    if (!address) { notifyError(networks.length ? t('meeting.select') + ' ' + copy.network : copy.networkMissing); return }
    void command({
      action: 'start', scene, session: current.session, title: (draft.name.trim() || fallback).slice(0, 120),
      address, languages: selected, minutes: draft.minutes === '30' ? 30 : draft.minutes === '60' ? 60 : 0,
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
    <CaptionLanguages available={available} selected={selected} disabled={disabled}
      change={languages => patch({ languages })} />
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
