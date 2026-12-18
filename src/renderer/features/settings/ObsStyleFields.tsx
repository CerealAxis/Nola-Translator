import { useEffect, useState, type ReactNode } from 'react'
import { Field } from '@/components/ui/field'
import { ColorPicker } from '@/components/ui/color-picker'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { obsDefaults, type ObsStyle } from '../../../shared/obs-captions'
import { sharingLabels } from '../../../shared/sharing-labels'
import { SettingsRow } from './SettingsRow'
import { SettingSelect, SettingSwitch, SettingTabs } from './SettingsPage'
import { StyleSliderRow } from './tabs/BrowserTab'
import { reportSettingsFailure } from './settingsErrorChannel'

const PRESET_COLORS = ['#F7F7F7', '#D7DEE8', '#87D5FF', '#0D0E10', '#FFFFFF', '#4C9AFF']

export interface SliderRowProps { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (value: number) => void }

export function SliderRow({ label, ...props }: SliderRowProps) {
  return <SettingsRow label={label}><StyleSliderRow label={label} {...props} /></SettingsRow>
}

export interface ColorControlProps { label: string; value: string; onChange: (value: string) => void }

export function ColorControl({ label, value, onChange }: ColorControlProps) {
  return <div className="settings-color"><span>{label}</span><ColorPicker label={label} value={value} presets={PRESET_COLORS} onChange={onChange} /></div>
}

export function CaptionField({ label, children }: { label: string; children: ReactNode }) {
  return <Field className="nola-settings-field"><span>{label}</span>{children}</Field>
}

export function ObsStyleFields({ style, hasTranslations, write }: {
  style: ObsStyle
  hasTranslations: boolean
  write(change: Partial<ObsStyle>): void
}) {
  const { t, language } = useI18n()
  const copy = sharingLabels(language)
  const [fonts, setFonts] = useState<string[]>(['Arial', 'Segoe UI'])
  useEffect(() => {
    void getBridge()?.settings?.listInstalledFonts?.().then(names => {
      setFonts(names.filter(name => /^[\p{L}\p{M}\p{N} ._()-]{1,128}$/u.test(name)))
    }).catch(error => reportSettingsFailure(t('suite.actionFailed'), error))
  }, [])

  function slider(key: 'maxLines' | 'sourceSize' | 'targetSize' | 'weight' | 'lineHeight' | 'opacity' | 'duration' | 'delay',
    label: string, min: number, max: number, step: number, unit?: string) {
    return <CaptionField label={label}><StyleSliderRow label={label} min={min} max={max} step={step} unit={unit} value={style[key]} onChange={value => write({ [key]: value })} /></CaptionField>
  }

  return <>
    {hasTranslations && <CaptionField label={t('videoTranslation.display')}>
      <SettingTabs label={t('videoTranslation.display')} value={style.display} onChange={display => write({ display: display as ObsStyle['display'] })}
        options={(['both', 'source', 'target'] as const).map(value => ({ value, label: t(`videoTranslation.${value}`) }))} />
    </CaptionField>}
    <CaptionField label={t('videoTranslation.align')}>
      <SettingTabs label={t('videoTranslation.align')} value={style.align} onChange={align => write({ align: align as ObsStyle['align'] })}
        options={(['left', 'center', 'right'] as const).map(value => ({ value, label: t(`videoTranslation.${value}`) }))} />
    </CaptionField>
    <CaptionField label={copy.background}>
      <SettingSelect ariaLabel={copy.background} value={style.backdrop} onChange={value => write({ backdrop: value as ObsStyle['backdrop'] })}
        options={(['bar', 'pill', 'transparent', 'chroma'] as const).map(value => ({ value, label: copy[value] }))} />
    </CaptionField>
    <CaptionField label={copy.placement}>
      <SettingTabs label={copy.placement} value={style.placement} onChange={value => write({ placement: value as ObsStyle['placement'] })}
        options={(['top', 'bottom'] as const).map(value => ({ value, label: copy[value] }))} />
    </CaptionField>
    {slider('maxLines', copy.limit, 1, 6, 1)}
    <CaptionField label={t('videoTranslation.font')}>
      <SettingSelect ariaLabel={t('videoTranslation.font')} value={style.font} onChange={font => write({ font })}
        options={Array.from(new Set([obsDefaults.font, ...fonts]), value => ({ value, label: value, fontFamily: value }))} />
    </CaptionField>
    {slider('sourceSize', t('settings.sourceFontSize'), 10, 64, 1, 'px')}
    {hasTranslations && slider('targetSize', t('settings.translationFontSize'), 10, 96, 1, 'px')}
    {slider('weight', t('obs.weight'), 100, 900, 100)}
    {slider('lineHeight', t('settings.lineHeight'), 1, 2.5, 0.05)}
    {slider('opacity', t('settings.backgroundOpacity'), 0, 100, 1, '%')}
    {(['sourceColor', 'targetColor', 'background'] as const).map(key => {
      if (key === 'targetColor' && !hasTranslations) return null
      const label = t(key === 'background' ? 'settings.backgroundColor' : key === 'targetColor' ? 'settings.translationColor' : 'settings.sourceColor')
      return <CaptionField key={key} label={label}>
        <ColorPicker label={label} value={style[key]} presets={PRESET_COLORS} onChange={value => write({ [key]: value })} />
      </CaptionField>
    })}
    <CaptionField label={copy.fade}>
      <SettingSwitch ariaLabel={copy.fade} isSelected={style.duration > 0} onChange={on => write({ duration: on ? obsDefaults.duration : 0 })} />
    </CaptionField>
    {style.duration > 0 && slider('duration', t('obs.duration'), 1, 300, 1, 's')}
    {slider('delay', t('obs.delay'), 0, 5000, 100, 'ms')}
  </>
}
