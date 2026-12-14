import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Select as SelectPrimitive } from '@base-ui/react/select'
import { getBridge } from '@/store'
import { useI18n } from '@/i18n'
import { ttsText } from '@/i18n/tts-ui'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { notifyError } from '@/components/primitives/notify'
import { ttsCompatibilityReason, ttsCompatibilityStatus } from './tts-error-copy'
import { voiceRefKey, type TtsVoiceRef } from '../../../shared/tts/voice-ref'
import type { TtsVoiceProfile } from '../../../shared/tts/voice-profile'
import { ttsSupportsCustomVoices } from '../../../shared/tts/capabilities'
import type { TtsUsage, TtsVoiceCompatibility } from '../../../shared/tts/voice-library-api'
import { useTtsCapabilities } from './use-tts-capabilities'
import { useVoiceCompatibility } from './use-voice-compatibility'

export function TtsVoiceSelector({ modelBinding, targetLanguage, label: fieldLabel, usage = 'synthesis', value, onChange, disabled, id, profilesOnly = false, sessionSpeakers = [], renderTrigger }: {
  modelBinding: string; targetLanguage: string; label?: string; usage?: TtsUsage;
  value: TtsVoiceRef; onChange: (ref: TtsVoiceRef) => void;
  disabled?: boolean; id?: string; profilesOnly?: boolean;
  renderTrigger?: (label: string, open: boolean) => ReactElement;
  sessionSpeakers?: Array<{ name: string; voiceRef: Extract<TtsVoiceRef, { kind: 'session-speaker' }> }>;
}) {
  const { language, t } = useI18n()
  const text = (key: Parameters<typeof ttsText>[1]) => ttsText(language, key)
  const { capabilities, error } = useTtsCapabilities(modelBinding)
  const [profiles, setProfiles] = useState<TtsVoiceProfile[]>([])
  const [open, setOpen] = useState(false)
  const [refreshRevision, setRefreshRevision] = useState(0)
  const inventoryFailure = useRef(false)
  const [profilesLoaded, setProfilesLoaded] = useState(false)
  const customVoices = !!capabilities && ttsSupportsCustomVoices(capabilities)
  useEffect(() => {
    if (!customVoices) return
    let active = true
    void getBridge()?.voices?.list().then(items => { if (active) { setProfiles(items); setProfilesLoaded(true); inventoryFailure.current = false } })
      .catch(cause => { if (active && !inventoryFailure.current) { inventoryFailure.current = true; notifyError(text('inventoryFailed'), { cause }) } })
    return () => { active = false }
  }, [modelBinding, refreshRevision, customVoices])
  useEffect(() => { if (error) notifyError(text('inventoryFailed'), { cause: error }) }, [error])
  const options = useMemo(() => {
    const items: Array<{ ref: TtsVoiceRef; name: string }> = profilesOnly ? [] : [{ ref: { kind: 'engine-default' }, name: usage === 'realtime' ? t('suite.auto') : text('defaultVoice') }]
    for (const speaker of sessionSpeakers) items.push({ ref: speaker.voiceRef, name: speaker.name })
    if (customVoices) for (const profile of profiles.filter(item => !item.deletedAt)) items.push({
      ref: value.kind === 'profile' && value.profileId === profile.id ? value : { kind: 'profile', profileId: profile.id }, name: profile.name })
    if (!profilesOnly) for (const voice of capabilities?.presetVoices ?? []) items.push({ ref: { kind: 'preset', modelBinding, voiceId: voice.id }, name: voice.name })
    return items
  }, [capabilities, customVoices, profiles, value, profilesOnly, sessionSpeakers, modelBinding, language, usage])
  const key = voiceRefKey(value)
  const selected = options.find(item => voiceRefKey(item.ref) === key)
  const emptySelection = profilesOnly && value.kind === 'engine-default'
  const missing = customVoices && value.kind === 'profile' && profilesLoaded && !profiles.some(profile => profile.id === value.profileId && !profile.deletedAt)
  const label = missing ? text('missing') : selected?.name ?? (value.kind === 'preset' ? value.voiceId : text('chooseVoice'))
  const includeSaved = !selected && !emptySelection && (value.kind !== 'profile' || customVoices)
  const refs = includeSaved ? [...options.map(item => item.ref), value] : options.map(item => item.ref)
  const { results, pending, failed } = useVoiceCompatibility(modelBinding, capabilities && targetLanguage ? [targetLanguage] : [], refs,
    JSON.stringify([refreshRevision, profiles.map(profile => [profile.id, profile.revision, profile.deletedAt])]), usage)
  const reason = (item?: TtsVoiceCompatibility) => !targetLanguage ? text('noOutputDirection')
    : ttsCompatibilityReason(language, item?.code, item?.details, targetLanguage) ?? text('incompatible')
  const selectedResult = results.get(key)
  const notice = refreshRevision > 0 && !pending && !failed && capabilities && profilesLoaded && selectedResult && !selectedResult.compatible && value.kind !== 'engine-default'
    ? `${modelBinding}:${key}:${targetLanguage}:${reason(selectedResult)}` : ''
  const notified = useRef('')
  useEffect(() => {
    if (notice && notified.current !== notice) { notified.current = notice; notifyError(reason(selectedResult)) }
    if (selectedResult?.compatible) notified.current = ''
  }, [notice, selectedResult?.compatible])
  const entries = includeSaved ? [...options, { ref: value, name: label }] : options
  const triggerProps = { id, 'aria-label': fieldLabel ?? text('voice'), 'aria-busy': pending || !capabilities && !error && !!modelBinding }
  return <div className={renderTrigger ? 'min-w-0' : 'select settings-control-field'}>
    <Select value={emptySelection ? null : key} open={open} onOpenChange={next => { setOpen(next); if (next) setRefreshRevision(revision => revision + 1) }} disabled={disabled || !modelBinding}
      onValueChange={next => {
        const item = options.find(item => voiceRefKey(item.ref) === next)
        if (!pending && !failed && capabilities && item && results.get(String(next))?.compatible) onChange(item.ref)
      }}>
      {renderTrigger
        ? <SelectPrimitive.Trigger {...triggerProps} render={renderTrigger(label, open)} />
        : <SelectTrigger {...triggerProps} className="settings-select-trigger"><SelectValue>{label}</SelectValue></SelectTrigger>}
      <SelectContent className="settings-select-content" align="start" side={profilesOnly || renderTrigger ? 'top' : 'bottom'} alignItemWithTrigger={false}>
        <SelectGroup>
          {entries.map((item, index) => {
            const itemKey = voiceRefKey(item.ref), result = results.get(itemKey)
            const ready = !pending && !!capabilities && !failed && !error
            const available = ready && result?.compatible === true && index < options.length
            const checkFailed = failed || ready && !!targetLanguage && !result
            const message = checkFailed ? text('compatibilityFailed') : error ? text('inventoryFailed') : ready && !available ? reason(result) : text('loading')
            const status = checkFailed || error ? 'checkFailed' : !ready ? 'loading' : available ? 'statusCompatible'
              : !targetLanguage ? 'statusNoOutput' : ttsCompatibilityStatus(result?.code)
            return <Tooltip key={itemKey} disabled={available}>
              <TooltipTrigger render={<SelectItem value={itemKey} label={item.name} disabled={!available}
                className="settings-select-item tts-voice-option" aria-description={!available ? message : undefined} />}>
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                <Badge variant={!ready ? 'secondary' : available ? 'success' : 'danger'}>{text(status)}</Badge>
              </TooltipTrigger>
              {!available && <TooltipContent>{message}</TooltipContent>}
            </Tooltip>
          })}
        </SelectGroup>
      </SelectContent>
    </Select>
  </div>
}
