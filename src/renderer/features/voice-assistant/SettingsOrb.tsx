import { useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { notifyError } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import type { AssistantSettings } from '../../../shared/voice-assistant'
import { StyleSliderRow } from '../settings/tabs/BrowserTab'
import { assistantLabels } from './SettingsCopy'
import { SettingsCard, SettingsField, selectRow, switchRow, type Change } from './SettingsFields'

export function useOrbSettings(value: AssistantSettings['orb'], change: Change) {
  const { language, t } = useI18n()
  const l = assistantLabels(language)
  const [orb, setOrb] = useState(value)
  const pending = useRef<{ timer: number; save: () => void } | null>(null)
  useEffect(() => { if (!pending.current) setOrb(value) }, [value])
  useEffect(() => () => {
    if (pending.current) {
      window.clearTimeout(pending.current.timer)
      pending.current.save()
    }
  }, [])
  const update = (patch: Partial<typeof value>) => {
    if (pending.current) window.clearTimeout(pending.current.timer)
    const next = { ...orb, ...patch }
    setOrb(next)
    const save = () => {
      pending.current = null
      change({ orb: next })
    }
    if ('size' in patch || 'opacity' in patch || 'sensitivity' in patch) {
      pending.current = { timer: window.setTimeout(save, 180), save }
    } else save()
  }
  const reset = async () => {
    try {
      const { resetOrb } = await import('../../../bridge/voice-assistant')
      await resetOrb()
    } catch (cause) { notifyError(t('suite.actionFailed'), { cause }) }
  }
  const host = window.nolaHost
  const wayland = host?.XDG_SESSION_TYPE === 'wayland' || !!host?.WAYLAND_DISPLAY

  const appearance = (
    <SettingsCard legend={t('settings.groupAppearance')} headingAction={
      <Button variant="bare" size="sm" onClick={reset}>
        <RotateCcw data-icon="inline-start" />{l.resetPosition}
      </Button>
    }>
      {switchRow(l.pinned, orb.enabled, enabled => update({ enabled }))}
      {switchRow(l.pointer, orb.cursor, cursor => update({ cursor }))}
      <SettingsField label={l.size}>
        <StyleSliderRow label={l.size} min={32} max={96} step={1} unit="px" value={orb.size} onChange={size => update({ size })} />
      </SettingsField>
      <SettingsField label={l.opacity}>
        <StyleSliderRow label={l.opacity} min={30} max={100} step={1} unit="%" value={orb.opacity} onChange={opacity => update({ opacity })} />
      </SettingsField>
    </SettingsCard>
  )
  const gestures = !wayland && (
    <SettingsCard legend={l.gestures}>
      {switchRow(l.shake, orb.shake, shake => update({ shake }))}
      {orb.shake && <SettingsField label={l.sensitivity}><StyleSliderRow label={l.sensitivity} value={orb.sensitivity} min={1} max={100} step={1}
        onChange={sensitivity => update({ sensitivity })}
      /></SettingsField>}
      {switchRow(l.click, !!orb.clicks, enabled => update({ clicks: enabled ? 4 : 0 }))}
      {!!orb.clicks && selectRow(l.count, String(orb.clicks), [2, 3, 4, 5, 6].map(n => ({ value: String(n), label: String(n) })),
        next => update({ clicks: Number(next) }))}
      {(!!orb.clicks || orb.shake) && switchRow(l.immediately, orb.direct, direct => update({ direct }))}
    </SettingsCard>
  )
  return { orb, appearance, gestures }
}
