import { modelEngines, translationEngine } from '../../../../shared/model-engines'
import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { updateSettings, stores, useStore } from '@/store'
import { DEFAULT_COMPUTE_SETTINGS, translationLimits, type ComputeSettings } from '../../../../shared/compute'
import { SettingsRow } from '../SettingsRow'
import { SettingGroup, SettingSelect, type SettingsPanelProps } from '../SettingsControls'
import { TooltipHint } from '@/components/ui/tooltip'

export function PerformanceTab({ settings }: SettingsPanelProps) {
  const { t } = useI18n()
  const c = {
    automatic: t('compute.automatic'),
    context: t('compute.context'),
    contextHint: t('compute.contextHint'),
    flash: t('compute.flash'),
    flashHint: t('compute.flashHint'),
    layers: t('compute.layers'),
    layersHint: t('compute.layersHint'),
    none: t('compute.none'),
    off: t('compute.off'),
    on: t('compute.on'),
    precision: t('compute.precision'),
    precisionHint: t('compute.precisionHint'),
    quantHint: t('compute.quantHint'),
    quantization: t('compute.quantization'),
    reserve: t('compute.reserve'),
    reserveHint: t('compute.reserveHint'),
    restore: t('compute.restore'),
    threads: t('compute.threads'),
    threadsHint: t('compute.threadsHint'),
  }
  const compute = settings.compute ?? DEFAULT_COMPUTE_SETTINGS
  const resources = useStore(stores.models, state => state.resources)
  const adapter = resources.find(r => r.resourceId === settings.translation.localModelId)?.provider
  const recognitionModel = resources.find(r => r.resourceId === settings.recognition.modelId)
  const recognitionLoader = recognitionModel ? modelEngines(recognitionModel)[0] : undefined
  const localTranslation = settings.translation.provider === 'local'
  const translationLoader = localTranslation ? translationEngine(compute, adapter, settings.translation.localModelId) : undefined
  const usesTorch = recognitionLoader === 'pytorch' || translationLoader === 'pytorch'
  const usesLlama = recognitionLoader === 'llama' || translationLoader === 'llama'
  const save = (patch: Partial<ComputeSettings>) => {
    void updateSettings({ compute: patch }).catch(() => undefined)
  }
  function loaderLimits(engine: Exclude<ComputeSettings['translationEngine'], 'auto'>, name: string) {
    const limits = translationLimits(compute, engine)
    const overrides = compute.translationLimits?.[engine]
    function field(key: 'contextSize' | 'maxOutputTokens', label: string, hint: string) {
      const commit = (value?: number) => {
        const next = { ...overrides }
        if (value === undefined) delete next[key]
        else next[key] = value
        save({ translationLimits: { ...compute.translationLimits, [engine]: next } })
      }
      return <SettingsRow descriptionTooltip label={label} desc={hint}>
        <NumberSetting label={name + ' ' + label} value={limits[key]} min={1}
          placeholder={t('compute.nativeDefault')} max={engine === 'crisp' ? 2147483647 : undefined} onSave={commit}
          resetLabel={overrides?.[key] === undefined ? undefined : c.restore} onReset={() => commit()} />
      </SettingsRow>
    }
    return <>
      {engine !== 'crisp' && field('contextSize', c.context, c.contextHint)}
      {field('maxOutputTokens', t('settings.maxOutputTokens'), t('compute.outputHint'))}
    </>
  }
  const numeric = (field: 'reservedVramMb' | 'cpuThreads' | 'gpuLayers' | 'contextSize', label: string, desc: string, min: number, max?: number) =>
    <SettingsRow descriptionTooltip label={label} desc={desc}><NumberSetting value={compute[field]} min={min} max={max} label={label} resetLabel={field === 'reservedVramMb' || field === 'cpuThreads' || field === 'contextSize' ? c.restore : undefined} defaultValue={DEFAULT_COMPUTE_SETTINGS[field]} onSave={value => save({ [field]: value })} /></SettingsRow>
  return <div className="settings-panel">
    <SettingGroup legend={t('compute.memoryCpu')}>
      {numeric('reservedVramMb', c.reserve, c.reserveHint, 256, 65536)}
      {numeric('cpuThreads', c.threads, c.threadsHint, 0, 256)}
      {numeric('contextSize', t('compute.defaultContext'), c.contextHint, 1)}
    </SettingGroup>
    <SettingGroup legend="PyTorch">
      {loaderLimits('pytorch', 'PyTorch')}
      {usesTorch && <>
      <SettingsRow descriptionTooltip label={c.precision} desc={c.precisionHint}><SettingSelect ariaLabel={c.precision} value={compute.precision} options={[{ value: 'auto', label: c.automatic }, ...['fp32', 'fp16', 'bf16'].map(value => ({ value, label: value.toUpperCase() }))]} onChange={value => save({ precision: value as ComputeSettings['precision'] })} /></SettingsRow>
      <SettingsRow descriptionTooltip label={c.quantization} desc={c.quantHint}><SettingSelect ariaLabel={c.quantization} value={compute.quantization} options={[{ value: 'auto', label: c.automatic }, { value: 'none', label: c.none }, { value: 'nf4', label: 'NF4' }, { value: '8bit', label: '8bit' }]} onChange={value => save({ quantization: value as ComputeSettings['quantization'] })} /></SettingsRow>
      </>}
    </SettingGroup>
    <SettingGroup legend="llama.cpp">
      {loaderLimits('llama', 'llama.cpp')}
      {usesLlama && <>
      {numeric('gpuLayers', c.layers, c.layersHint, -1, 1000)}
      <SettingsRow descriptionTooltip label={c.flash} desc={c.flashHint}><SettingSelect ariaLabel={c.flash} value={compute.flashAttention} options={[{ value: 'auto', label: c.automatic }, { value: 'on', label: c.on }, { value: 'off', label: c.off }]} onChange={value => save({ flashAttention: value as ComputeSettings['flashAttention'] })} /></SettingsRow>
      </>}
    </SettingGroup>
    <SettingGroup legend="ONNX">{loaderLimits('onnx', 'ONNX')}</SettingGroup>
    <SettingGroup legend="Crisp">{loaderLimits('crisp', 'Crisp')}</SettingGroup>
  </div>
}

function NumberSetting({ value, min, max, placeholder, label, resetLabel, defaultValue, onReset, onSave }: { value?: number; min: number; max?: number; placeholder?: string; label: string; resetLabel?: string; defaultValue?: number; onReset?: () => void; onSave: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return <div style={{ position: 'relative' }}><Input className="compute-number" style={resetLabel ? { paddingRight: '2.5rem' } : undefined} type="number" aria-label={label} min={min} max={max} step={1} placeholder={placeholder} value={draft ?? String(value ?? '')}
    onChange={e => setDraft(e.target.value)} onBlur={() => {
      const next = Number(draft)
      if (draft === '' && onReset) onReset()
      else if (draft !== null && Number.isSafeInteger(next) && next >= min && (max === undefined || next <= max)) onSave(next)
      setDraft(null)
    }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />{resetLabel ? <TooltipHint content={resetLabel}><button type="button" aria-label={`${resetLabel} ${label}`} onMouseDown={e => e.preventDefault()} onClick={() => { setDraft(null); if (onReset) onReset(); else if (defaultValue !== undefined) onSave(defaultValue) }} style={{ position: 'absolute', right: '0.5rem', top: '50%', transform: 'translateY(-50%)', background: 'transparent', border: 0, cursor: 'pointer', color: 'inherit' }}><RotateCcw size={16} /></button></TooltipHint> : null}</div>
}
