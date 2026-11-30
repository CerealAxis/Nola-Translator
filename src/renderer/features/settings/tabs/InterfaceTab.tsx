import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'

import { useNolaTheme } from '@/components/primitives'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ColorPicker } from '@/components/ui/color-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useI18n } from '@/i18n'
import { getBridge, updateSettings } from '@/store'
import { fontFamilyCss, loadInterfaceFont } from '@/theme/interface-font'

import {
  DEFAULT_APPEARANCE, DEFAULT_SETTINGS, DESKTOP_THEMES, TYPOGRAPHY_SIZE, TYPOGRAPHY_STYLES, UI_FONTS,
  type TypographyStyle, type UiFont,
} from '../../../../shared/settings'
import { SettingGroup, SettingSelect, SettingTabs } from '../SettingsPage'
import type { SettingsPanelProps } from '../SettingsPage'
import { SettingsRow } from '../SettingsRow'
import { AppearanceMiniature } from './AppearanceMiniature'
import { StyleNumberField } from './BrowserTab'

import './interface-appearance.css'

type ColorMode = 'light' | 'dark'
type ColorRole = 'accent' | 'background' | 'foreground'
const SWATCHES = ['#1476DE', '#7C56C4', '#C94C66', '#207B59', '#FFFFFF', '#17181B']
const ACCENT_PRESETS = ['#1476DE', '#207B59', '#D4A000', '#C94C66', '#D9641B', '#7C56C4']
const BUILT_IN_FONTS = UI_FONTS.filter(font => font !== 'system')
const APP_FONT_NAMES = new Set(UI_FONTS.map(font => font.toLowerCase()))

function cssHex(canvas: CanvasRenderingContext2D, color: string, background?: string) {
  canvas.clearRect(0, 0, 1, 1)
  if (background) {
    canvas.fillStyle = background
    canvas.fillRect(0, 0, 1, 1)
  }
  canvas.fillStyle = color
  canvas.fillRect(0, 0, 1, 1)
  const rgb = canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)
  return '#' + Array.from(rgb, channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase()
}

function fontOption(value: UiFont, group: string) {
  return { value, label: value, group, fontFamily: `${fontFamilyCss(value)}, var(--font-ui)` }
}

export function InterfaceTab({ settings }: SettingsPanelProps) {
  const { t, language } = useI18n()
  const { theme, resolved, setTheme } = useNolaTheme()
  const mode: ColorMode = resolved === 'dark' ? 'dark' : 'light'
  const appearance = { ...DEFAULT_APPEARANCE, ...settings.appearance }
  const [fontBusy, setFontBusy] = useState(false)
  const [installedFonts, setInstalledFonts] = useState<string[]>([])
  const [defaultColors, setDefaultColors] = useState<Partial<Record<ColorRole | 'systemAccent', string>>>({})
  const [defaultSizes, setDefaultSizes] = useState<Partial<Record<TypographyStyle, number>>>({})
  const tokenSource = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const request = getBridge()?.settings.listInstalledFonts?.()
    if (!request) return
    let active = true
    void request.then(fonts => {
      if (active) setInstalledFonts(fonts)
    }).catch(cause => {
      if (active) notifyError(t('settings.fontUnavailable'), { cause })
    })
    return () => { active = false }
  }, [t])

  useLayoutEffect(() => {
    const element = tokenSource.current
    if (!element) return
    const sizes: Partial<Record<TypographyStyle, number>> = {}
    for (const probe of element.querySelectorAll<HTMLElement>('[data-typography-style]')) {
      const role = probe.dataset.typographyStyle as TypographyStyle
      sizes[role] = Number.parseFloat(getComputedStyle(probe).fontSize)
    }
    setDefaultSizes(sizes)
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    if (!canvas) return
    const style = getComputedStyle(element)
    const background = style.getPropertyValue('--background').trim()
    setDefaultColors({
      accent: cssHex(canvas, style.getPropertyValue('--primary').trim()),
      background: cssHex(canvas, background),
      foreground: cssHex(canvas, style.getPropertyValue('--foreground').trim(), background),
      systemAccent: cssHex(canvas, style.color),
    })
  }, [mode, appearance.themeId])

  async function saveAppearance(patch: Partial<typeof settings.appearance>) {
    try {
      await updateSettings({ appearance: patch })
    } catch (cause) {
      notifyError(t('settings.appearanceSaveFailed'), { cause })
    }
  }

  async function changeFont(role: TypographyStyle, font: UiFont) {
    setFontBusy(true)
    try {
      await loadInterfaceFont(font)
      await saveAppearance({ typography: { [role]: { font } } })
    } catch (cause) {
      notifyError(t('settings.fontUnavailable'), { cause })
    } finally {
      setFontBusy(false)
    }
  }

  function resetAppearance() {
    void updateSettings({ theme: DEFAULT_SETTINGS.theme, appearance: DEFAULT_APPEARANCE }).catch(cause => {
      notifyError(t('settings.appearanceSaveFailed'), { cause })
    })
  }

  const modeChoices = [
    { value: 'system', label: t('titleBar.themeSystem') },
    { value: 'light', label: t('titleBar.themeLight') },
    { value: 'dark', label: t('titleBar.themeDark') },
  ] as const
  const systemFonts = installedFonts
    .filter(font => !APP_FONT_NAMES.has(font.toLowerCase()))
    .sort(new Intl.Collator(language).compare)
  const builtInFontsLabel = t('settings.desktopAppearance.builtInFonts')
  const systemFontsLabel = t('settings.desktopAppearance.systemFonts')
  const fonts = [
    { value: 'system', label: t('modelsSettingsUi.default') },
    ...BUILT_IN_FONTS.map(value => fontOption(value, builtInFontsLabel)),
    ...systemFonts.map(value => fontOption(value, systemFontsLabel)),
  ]
  const typographyLabels: Record<TypographyStyle, string> = {
    h1: 'H1', h2: 'H2', h3: 'H3', h4: 'H4',
    body: t('settings.desktopAppearance.body'),
    small: 'Small',
    muted: 'Muted',
    code: t('settings.desktopAppearance.code'),
  }
  const colorRows = [
    { role: 'accent', label: t('settings.desktopAppearance.accent') },
    { role: 'background', label: t('settings.desktopAppearance.background') },
    { role: 'foreground', label: t('settings.desktopAppearance.foreground') },
  ] as const
  const colorModeLabel = t('settings.desktopAppearance.colorMode')
  const bottomBarLabel = t('settings.desktopAppearance.bottomBar')
  const transitionLabel = t('settings.desktopAppearance.pageTransition')
  const glassLabel = t('settings.desktopAppearance.glass')
  const advancedLabel = t('settings.desktopAppearance.advanced')

  return (
    <div className="settings-panel">
      <span ref={tokenSource} data-theme={mode} data-appearance={mode} style={{ color: 'AccentColor' }} hidden aria-hidden="true">
        {TYPOGRAPHY_STYLES.map(role => <span key={role} data-typography-style={role}
          style={{ fontSize: 'calc(var(--nola-rem) * var(--base-text-' + role + '))' }} />)}
      </span>
      <AppearanceMiniature
        mode={mode}
        appearance={appearance}
      />

      <SettingGroup legend={t('settings.desktopAppearance.visualStyle')} headingAction={
        <Button variant="secondary" size="sm" disabled={fontBusy} onClick={resetAppearance}>{t('modelsSettingsUi.resetAppearance')}</Button>
      }>
        <SettingsRow label={colorModeLabel}>
          <SettingTabs label={colorModeLabel} value={theme} options={modeChoices}
            onChange={value => { if (value === 'system' || value === 'light' || value === 'dark') setTheme(value) }} />
        </SettingsRow>
        <SettingsRow label={t('settings.theme')}>
          <div className="select settings-control-field">
            <Select value={appearance.themeId} onValueChange={id => {
              const preset = DESKTOP_THEMES.find(theme => theme.id === id)
              if (preset) void saveAppearance({ themeId: preset.id })
            }}>
              <SelectTrigger className="settings-select-trigger" aria-label={t('settings.theme')}><SelectValue>
                {current => DESKTOP_THEMES.find(preset => preset.id === current)?.label}
              </SelectValue></SelectTrigger>
              <SelectContent className="settings-select-content" align="start" alignItemWithTrigger={false}>
                {DESKTOP_THEMES.map(preset => <SelectItem key={preset.id} className="settings-select-item" value={preset.id}>
                  {preset.label}
                </SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </SettingsRow>
        {colorRows.map(({ role, label }) => {
          const key = `${role}Color` as const
          const value = appearance[key] ?? defaultColors[role]
          const presets = role === 'accent' ? [...new Set([
            ...(defaultColors.systemAccent ? [defaultColors.systemAccent] : []),
            ...ACCENT_PRESETS, mode === 'dark' ? '#FFFFFF' : '#17181B',
          ])] : SWATCHES
          return <SettingsRow key={role} label={label}>
            {value && <ColorPicker showValue label={label} value={value} presets={presets}
              reset={appearance[key] ? {
                label: t('settings.desktopAppearance.resetColor', { color: label }),
                onClick: () => { void saveAppearance({ [key]: null }) },
              } : undefined}
              onChange={color => { void saveAppearance({ [key]: color }) }} />}
          </SettingsRow>
        })}
      </SettingGroup>

      <SettingGroup legend={t('settings.desktopAppearance.layout')}>
        <SettingsRow label={bottomBarLabel}>
          <SettingTabs label={bottomBarLabel} value={appearance.bottomBar} options={[
            { value: 'floating', label: t('settings.desktopAppearance.floating') },
            { value: 'fixed', label: t('settings.desktopAppearance.fixed') },
          ]} onChange={value => { void saveAppearance({ bottomBar: value === 'floating' ? 'floating' : 'fixed' }) }} />
        </SettingsRow>
        <SettingsRow label={transitionLabel}>
          <SettingTabs label={transitionLabel} value={appearance.pageTransition} options={[
            { value: 'slide', label: t('settings.desktopAppearance.slide') },
            { value: 'fade', label: t('settings.desktopAppearance.fade') },
          ]} onChange={value => { void saveAppearance({ pageTransition: value === 'slide' ? 'slide' : 'fade' }) }} />
        </SettingsRow>
        <SettingsRow label={glassLabel}>
          <SettingTabs label={glassLabel} value={appearance.glass} options={[
            { value: 'off', label: t('settings.desktopAppearance.off') },
            { value: 'standard', label: t('settings.desktopAppearance.standard') },
            { value: 'ultra', label: t('settings.desktopAppearance.ultra') },
          ]} onChange={value => {
            if (value === 'off' || value === 'standard' || value === 'ultra') void saveAppearance({ glass: value })
          }} />
        </SettingsRow>
        <SettingsRow label={t('settings.density')}>
          <SettingTabs label={t('settings.density')} value={settings.appearance.density}
            options={[{ value: 'compact', label: t('settings.densityCompact') }, { value: 'comfortable', label: t('settings.densityComfortable') }]}
            onChange={value => { if (value === 'compact' || value === 'comfortable') void saveAppearance({ density: value }) }} />
        </SettingsRow>
      </SettingGroup>

      <Collapsible>
        <SettingGroup legend={advancedLabel} headingAction={
          <CollapsibleTrigger render={<Button variant="bare" size="icon-sm" />} className="interface-appearance__advanced" aria-label={advancedLabel}>
            <ChevronDown aria-hidden="true" />
          </CollapsibleTrigger>
        }>
          <CollapsibleContent>
            {TYPOGRAPHY_STYLES.map(role => {
              const label = typographyLabels[role]
              const { font = 'system', size } = appearance.typography[role] ?? {}
              const baseline = defaultSizes[role]
              const value = size ?? baseline
              return <SettingsRow key={role} label={label}>
                <div className="interface-appearance__typography">
                  <SettingSelect ariaLabel={t('settings.desktopAppearance.fontFamily', { area: label })}
                    value={fonts.some(option => option.value === font) ? font : 'system'}
                    options={fonts} isDisabled={fontBusy} onChange={next => { void changeFont(role, next) }} />
                  {value !== undefined && <StyleNumberField label={t('settings.desktopAppearance.fontSize', { area: label })}
                    unit="px" min={TYPOGRAPHY_SIZE.min} max={TYPOGRAPHY_SIZE.max} step={1} value={value}
                    onCommit={next => {
                      if (next !== value) void saveAppearance({ typography: { [role]: { size: next === baseline ? null : next } } })
                    }} />}
                </div>
              </SettingsRow>
            })}
          </CollapsibleContent>
        </SettingGroup>
      </Collapsible>
    </div>
  )
}
