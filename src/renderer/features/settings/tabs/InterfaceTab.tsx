import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'

import { useNolaTheme } from '@/components/primitives'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { ColorPicker } from '@/components/ui/color-picker'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useI18n } from '@/i18n'
import { getBridge, updateSettings } from '@/store'
import { desktopPalette, fontFamilyCss } from '../../../../shared/desktop-appearance'

import {
  desktopThemeBaseId, desktopThemePalette, DEFAULT_APPEARANCE, DEFAULT_SETTINGS, DESKTOP_THEMES,
  PALETTE_COLORS, TYPOGRAPHY_SIZE, TYPOGRAPHY_STYLES,
  type AppearancePrefs, type PaletteColor, type TypographyStyle, type UiFont,
} from '../../../../shared/settings'
import { SettingGroup, SettingSelect, SettingTabs } from '../SettingsPage'
import type { SettingsPanelProps } from '../SettingsPage'
import { SettingsRow } from '../SettingsRow'
import { AppearanceMiniature } from './AppearanceMiniature'
import { StyleNumberField } from './BrowserTab'

import './interface-appearance.css'

type ColorMode = 'light' | 'dark'

function cssHex(canvas: CanvasRenderingContext2D, color: string) {
  canvas.clearRect(0, 0, 1, 1)
  canvas.fillStyle = color
  canvas.fillRect(0, 0, 1, 1)
  const rgb = canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)
  return '#' + Array.from(rgb, channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase()
}

function fontOption(value: UiFont, group: string) {
  return { value, label: value, group, fontFamily: `${fontFamilyCss(value)}, var(--font-ui)` }
}

function ThemeOption({ label, mode, palette, typography }: Pick<AppearancePrefs, 'palette' | 'typography'> & {
  label: string
  mode: ColorMode
}) {
  const font = typography.body?.font
  const themeFont = 'var(--theme-font-body, var(--font-system))'
  const previewStyle = {
    ...desktopPalette(palette),
    fontFamily: font && font !== 'system' ? `${fontFamilyCss(font)}, ${themeFont}` : themeFont,
  } as CSSProperties

  return <span className="interface-appearance__theme-option">
    <span className="interface-appearance__theme-preview" aria-hidden="true" data-theme={mode} style={previewStyle}>Aa</span>
    <span className="interface-appearance__theme-label">{label}</span>
  </span>
}

export function InterfaceTab({ settings }: SettingsPanelProps) {
  const { t, language } = useI18n()
  const { theme, resolved, setTheme } = useNolaTheme()
  const mode: ColorMode = resolved === 'dark' ? 'dark' : 'light'
  const appearance = { ...DEFAULT_APPEARANCE, ...settings.appearance }
  const [installedFonts, setInstalledFonts] = useState<string[]>([])
  const [defaultColors, setDefaultColors] = useState<Partial<Record<PaletteColor, string>>>({})
  const [themeFontStacks, setThemeFontStacks] = useState<Partial<Record<TypographyStyle, string>>>({})
  const [defaultSizes, setDefaultSizes] = useState<Partial<Record<TypographyStyle, number>>>({})
  const [canCustomize, setCanCustomize] = useState(false)
  const tokenSource = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const account = getBridge()?.nolaAccount
    if (!account) return
    let revision = 0
    const refresh = async () => {
      const current = ++revision
      const snapshot = await account.command('appearance-access').catch(() => null)
      if (current === revision) setCanCustomize(snapshot?.status === 'signed-in' && snapshot.plusAppearance === true)
    }
    const unsubscribe = account.onChanged(snapshot => {
      if (snapshot.status === 'signed-in') void refresh()
      else {
        revision++
        setCanCustomize(false)
      }
    })
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      revision++
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [])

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
    const style = getComputedStyle(element)
    setThemeFontStacks(Object.fromEntries(TYPOGRAPHY_STYLES.map(role => [
      role, style.getPropertyValue('--theme-font-' + role).trim() ||
        style.getPropertyValue(role === 'code' ? '--font-code-system' : '--font-system').trim(),
    ])))
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    if (canvas) setDefaultColors(Object.fromEntries(PALETTE_COLORS.map(color => [
      color, cssHex(canvas, style.getPropertyValue('--palette-' + color).trim()),
    ])))
  }, [mode, appearance.themeId])

  async function saveAppearance(patch: Partial<typeof settings.appearance>) {
    try {
      await updateSettings({ appearance: patch })
    } catch (cause) {
      notifyError(t('settings.appearanceSaveFailed'), { cause })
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
  const systemFontsLabel = t('settings.desktopAppearance.systemFonts')
  const fonts = [...installedFonts].sort(new Intl.Collator(language).compare)
    .map(value => fontOption(value, systemFontsLabel))
  const typographyLabels: Record<TypographyStyle, string> = {
    h1: 'H1', h2: 'H2', h3: 'H3', h4: 'H4',
    body: t('settings.desktopAppearance.body'),
    small: 'Small',
    muted: 'Muted',
    code: t('settings.desktopAppearance.code'),
  }
  const baseThemeId = desktopThemeBaseId(appearance)
  const baseColors = { ...defaultColors, ...desktopThemePalette(baseThemeId, mode) }
  const swatches = [...new Set(PALETTE_COLORS.flatMap(color => baseColors[color] ?? []))]
  const colorModeLabel = t('settings.desktopAppearance.colorMode')
  const bottomBarLabel = t('settings.desktopAppearance.bottomBar')
  const transitionLabel = t('settings.desktopAppearance.pageTransition')
  const glassLabel = t('settings.desktopAppearance.glass')
  const advancedLabel = t('settings.desktopAppearance.advanced')
  const savedCustom = appearance.customTheme
  const customBaseId = savedCustom ? savedCustom.baseThemeId ?? DESKTOP_THEMES[0].id : baseThemeId
  const customTheme = {
    id: 'custom' as const,
    label: t('settings.desktopAppearance.customTheme'),
    palette: desktopThemePalette(customBaseId, mode, savedCustom?.palette ?? appearance.palette),
    typography: savedCustom?.typography ?? appearance.typography,
  }
  const presets = DESKTOP_THEMES.map(preset => ({
    id: preset.id, label: preset.label, palette: preset[mode], typography: DEFAULT_APPEARANCE.typography,
  }))
  const themeOptions = [...presets, customTheme]
  const activeTheme = themeOptions.find(option => option.id === appearance.themeId) ?? customTheme

  return (
    <div className="settings-panel">
      <span ref={tokenSource} data-theme={mode} data-appearance={mode} hidden aria-hidden="true">
        {TYPOGRAPHY_STYLES.map(role => <span key={role} data-typography-style={role}
          style={{ fontSize: 'calc(var(--nola-rem) * var(--base-text-' + role + '))' }} />)}
      </span>
      <AppearanceMiniature
        mode={mode}
        appearance={appearance}
      />

      <SettingGroup legend={t('settings.desktopAppearance.visualStyle')} headingAction={
        <Button variant="secondary" size="sm" onClick={resetAppearance}>{t('modelsSettingsUi.resetAppearance')}</Button>
      }>
        <SettingsRow label={colorModeLabel}>
          <SettingTabs label={colorModeLabel} value={theme} options={modeChoices}
            onChange={value => { if (value === 'system' || value === 'light' || value === 'dark') setTheme(value) }} />
        </SettingsRow>
        <SettingsRow label={t('settings.theme')}>
          {!canCustomize && <Button variant="secondary" size="sm" onClick={() => {
            void getBridge()?.nolaAccount?.command('open-pricing').catch(cause => notifyError(t('shellAccount.failed'), { cause }))
          }}>Nola Plus</Button>}
          <fieldset disabled={!canCustomize} className="contents">
          <div className="select settings-control-field">
            <Select value={activeTheme.id} onValueChange={id => {
              if (id !== null) void saveAppearance({ themeId: id })
            }}>
              <SelectTrigger className="settings-select-trigger" aria-label={t('settings.theme')}>
                <SelectValue><ThemeOption {...activeTheme} mode={mode} /></SelectValue>
              </SelectTrigger>
              <SelectContent className="settings-select-content" align="start" alignItemWithTrigger={false}>
                {themeOptions.map(option => <SelectItem key={option.id} className="settings-select-item"
                  value={option.id} label={option.label}>
                  <ThemeOption {...option} mode={mode} />
                </SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          </fieldset>
        </SettingsRow>
      </SettingGroup>

      <SettingGroup legend={advancedLabel}>
        <fieldset disabled={!canCustomize} className="contents">
        {PALETTE_COLORS.map((color, index) => {
          const label = color.startsWith('chart-')
            ? t('settings.desktopAppearance.palette.chartColor', { index: color.slice('chart-'.length) })
            : t('settings.desktopAppearance.palette.themeColor', { index: index + 1 })
          const customColor = appearance.palette[color]
          const baseline = baseColors[color]
          const value = customColor ?? baseline
          return <SettingsRow key={color} label={label}>
            {value && <ColorPicker showValue label={label} value={value} presets={swatches}
              reset={customColor ? {
                label: t('settings.desktopAppearance.resetColor', { color: label }),
                onClick: () => { void saveAppearance({ palette: { [color]: null } }) },
              } : undefined}
              onChange={next => {
                if (next !== value.toUpperCase()) {
                  void saveAppearance({ palette: { [color]: next === baseline ? null : next } })
                }
              }} />}
          </SettingsRow>
        })}
        {TYPOGRAPHY_STYLES.map(role => {
          const label = typographyLabels[role]
          const { font = 'system', size } = appearance.typography[role] ?? {}
          const baseline = defaultSizes[role]
          const value = size ?? baseline
          const stack = themeFontStacks[role]
          const families = stack?.match(/"[^"]*"|'[^']*'|[^,]+/g)?.map(value => value.trim().replace(/^['"]|['"]$/g, '')) ?? []
          const themeFont = families.find(name => fonts.some(option => option.value.toLowerCase() === name.toLowerCase()) ||
            (window.nolaTranslator?.isWindows && (name === 'Segoe UI' || name === 'Consolas')))
            ?? families.find(name => !name.startsWith('-') && name !== 'BlinkMacSystemFont')
          const options = [
            { value: 'system', label: themeFont ?? 'system-ui', fontFamily: stack },
            ...fonts.filter(option => option.value.toLowerCase() !== themeFont?.toLowerCase()),
          ]
          return <SettingsRow key={role} label={label}>
            <div className="interface-appearance__typography">
              {stack && <SettingSelect ariaLabel={t('settings.desktopAppearance.fontFamily', { area: label })}
                value={options.some(option => option.value === font) ? font : 'system'}
                options={options} onChange={font => { void saveAppearance({ typography: { [role]: { font } } }) }} />}
              {value !== undefined && <StyleNumberField label={t('settings.desktopAppearance.fontSize', { area: label })}
                unit="px" min={TYPOGRAPHY_SIZE.min} max={TYPOGRAPHY_SIZE.max} step={1} value={value}
                onCommit={next => {
                  if (next !== value) void saveAppearance({ typography: { [role]: { size: next === baseline ? null : next } } })
                }} />}
            </div>
          </SettingsRow>
        })}
        </fieldset>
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
    </div>
  )
}
