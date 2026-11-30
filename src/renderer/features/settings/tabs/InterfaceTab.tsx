import { SettingsRow } from '../SettingsRow'

import { useCallback, useEffect, useState } from 'react'
import { TabsRoot, TabsList, TabsTrigger } from '@/components/ui'

import { useNolaTheme } from '@/components/primitives'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { updateSettings } from '@/store'
import { DEFAULT_SETTINGS, UI_FONTS, type UiFont } from '../../../../shared/settings'
import { loadInterfaceFont } from '@/theme/interface-font'
import { SettingGroup, SettingSelect, SettingSwitch } from '../SettingsPage'
import type { SettingsPanelProps } from '../SettingsPage'

export function InterfaceTab({ settings }: SettingsPanelProps) {
  const { t } = useI18n()
  const { setTheme } = useNolaTheme()
  const reduceMotion = settings.appearance?.reduceMotion ?? false
  const [fontBusy, setFontBusy] = useState(false)
  const [fontFallback, setFontFallback] = useState(document.documentElement.dataset.fontState === 'error')

  useEffect(() => {
    const changed = () => setFontFallback(document.documentElement.dataset.fontState === 'error')
    window.addEventListener('nola-font-state', changed)
    return () => window.removeEventListener('nola-font-state', changed)
  }, [])

  const saveAppearance = (appearance: Partial<typeof settings.appearance>) => updateSettings({ appearance }).catch((error: unknown) => {
    notifyError(t('settings.appearanceSaveFailed'), { cause: error })
  })

  const changeFont = async (font: UiFont) => {
    setFontBusy(true)
    try {
      await loadInterfaceFont(font)
      await saveAppearance({ interfaceFont: font })
    } catch (error) {
      notifyError(t('settings.fontUnavailable'), { cause: error })
    } finally {
      setFontBusy(false)
    }
  }

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = reduceMotion ? 'true' : 'false'
  }, [reduceMotion])

  const onReduceMotion = useCallback((next: boolean) => {
    void updateSettings({ appearance: { reduceMotion: next } }).catch(() => undefined)
  }, [])

  const fontOptions = UI_FONTS.map(value => ({ value, label: value === 'system' ? t('settings.systemFont') : value }))
  const resetAppearance = () => {
    setTheme(DEFAULT_SETTINGS.theme)
    void saveAppearance({ ...DEFAULT_SETTINGS.appearance })
  }

  return (
    <div className="settings-panel">
      <SettingGroup legend={t('settings.groupAppearance')} headingAction={
        <Button variant="secondary" size="sm" disabled={fontBusy} onClick={resetAppearance}>
          {t('modelsSettingsUi.resetAppearance')}
        </Button>
      }>
        <ThemeRow />
        <SettingsRow label={t('settings.interfaceFont')}>
          <SettingSelect value={settings.appearance.interfaceFont} options={fontOptions}
            isDisabled={fontBusy} ariaLabel={t('settings.interfaceFont')}
            onChange={value => { if (UI_FONTS.includes(value as UiFont)) void changeFont(value as UiFont) }} />
        </SettingsRow>
        {fontFallback && <p role="status" className="type-muted">{t('settings.fontFallback')}</p>}
        <SettingsRow label={t('settings.density')}>
          <SettingSelect value={settings.appearance.density} ariaLabel={t('settings.density')}
            options={[{ value: 'compact', label: t('settings.densityCompact') }, { value: 'comfortable', label: t('settings.densityComfortable') }]}
            onChange={value => { if (value === 'compact' || value === 'comfortable') void saveAppearance({ density: value }) }} />
        </SettingsRow>
        <SettingsRow label={t('settings.reduceMotion')}>
          <SettingSwitch
            isSelected={reduceMotion}
            ariaLabel={t('settings.reduceMotion')}
            onChange={onReduceMotion}
          />
        </SettingsRow>
      </SettingGroup>
    </div>
  )
}

function ThemeRow() {
  const { t } = useI18n()
  const { theme, setTheme } = useNolaTheme()

  const options = [
    { id: 'light', label: t('titleBar.themeLight') },
    { id: 'dark', label: t('titleBar.themeDark') },
    { id: 'system', label: t('titleBar.themeSystem') },
  ] as const

  return (
    <SettingsRow label={t('settings.theme')}>
      <TabsRoot value={theme} onValueChange={next => { if (next) setTheme(next as typeof theme) }}>
        <TabsList className="nola-segmented" aria-label={t('settings.theme')}>
          {options.map(option => <TabsTrigger key={option.id} value={option.id}>{option.label}</TabsTrigger>)}
        </TabsList>
      </TabsRoot>
    </SettingsRow>
  )
}