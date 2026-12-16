import { useEffect, useState, type CSSProperties } from 'react'

import { Button } from '@/components/ui/button'
import { SliderRow, ColorControl, ObsStyleFields } from '../ObsStyleFields'
import { ChevronDown, Lock, Mic, Minus, Monitor, MoreHorizontal, Pin, Square, X } from 'lucide-react'

import { useModelOptions } from '@/model-options'
import { DEFAULT_SETTINGS, LANGUAGE_LABELS, languageName } from '@/bridge'
import { CAPTION_SCHEMES } from '@/features/overlay'
import { captionScrimColor } from '@/features/overlay/scrimColor'
import { liveText } from '@/i18n/live-translation'
import { useI18n } from '@/i18n'
import { ObsPreview, obsDefaults, readObsStyle, syncObs } from '../../workspace/ObsCaptions'
import { sessionStore, stores, updateSettings, useStore } from '@/store'
import { reportSettingsFailure } from '../settingsErrorChannel'
import { SettingsRow } from '../SettingsRow'
import { SettingGroup, SettingSwitch, SettingTabs } from '../SettingsPage'
import type { SettingsPanelProps } from '../SettingsPage'

export function ResetCaptionAppearanceButton() {
  const { t } = useI18n()
  const pending = useStore(stores.settings, (state) => state.pending)
  const restore = () => {
    // Only appearance preferences are reset; the window pin is an independent control.
    const { alwaysOnTop, ...appearance } = DEFAULT_SETTINGS.overlay
    void alwaysOnTop
    void updateSettings({ overlay: appearance })
      .catch((error: unknown) => reportSettingsFailure(t('settings.resetAppearanceFailed'), error))
  }

  return <Button variant="secondary" size="sm" disabled={pending} onClick={restore}>{t('modelsSettingsUi.resetAppearance')}</Button>
}

export function AppearanceTab({ settings }: SettingsPanelProps) {
  const { t, language } = useI18n()
  const overlay = settings.overlay
  const modelOptions = useModelOptions()
  const session = useStore(sessionStore, (state) => state)
  const sessionActive = !['idle', 'error'].includes(session.status)
  const write = (patch: Partial<typeof overlay>) => {
    void updateSettings({ overlay: patch })
      .catch((error: unknown) => reportSettingsFailure(t('modelsSettingsUi.saveError'), error))
  }
  const label = (code: string) => {
    const entry = LANGUAGE_LABELS[code]
    return entry ? languageName(code, language) : code
  }
  const display = overlay.showSource && overlay.showTranslation ? 'both' : overlay.showSource ? 'source' : 'translation'

  return (
    <div className="settings-panel">
      <div className="nola-overlay-stage" role="region" aria-label={t('shellUi.captionPreview')}>
        <div
          className="nola-caption-preview"
          data-color-scheme={overlay.colorScheme}
          data-transparent-background={overlay.backgroundOpacity <= 0}
          style={{
            '--preview-background-color': overlay.backgroundColor,
            '--preview-background-alpha': `${Math.round(overlay.backgroundOpacity * 100)}%`,
            '--preview-scrim-color': captionScrimColor(overlay.backgroundColor, overlay.backgroundOpacity, overlay.colorScheme === 'light' ? 'light' : 'dark'),
            '--preview-source-color': overlay.sourceColor,
            '--preview-translation-color': overlay.translationColor,
            '--preview-font-size': `${overlay.fontSize}px`,
            '--preview-font-weight': overlay.fontWeight,
            '--preview-line-height': overlay.lineHeight,
            '--preview-translation-font-size': `${overlay.translationFontSize}px`,
            '--preview-translation-font-weight': overlay.translationFontWeight,
            '--preview-translation-line-height': overlay.translationLineHeight,
          } as CSSProperties}
          aria-hidden="true"
        >
          <div className="nola-caption-preview__text">
            {overlay.showSource ? <p className="nola-caption-preview__source">{t('modelsSettingsUi.previewSource')}</p> : null}
            {overlay.showTranslation ? <p className="nola-caption-preview__translation">{t('modelsSettingsUi.previewTranslation')}</p> : null}
            {!overlay.showSource && !overlay.showTranslation ? <p className="nola-caption-preview__source">{t('modelsSettingsUi.previewHidden')}</p> : null}
          </div>
          <div className="nola-caption-preview__scrim" data-edge="top" />
          <div className="nola-caption-preview__scrim" data-edge="bottom" />
          <div className="nola-caption-preview__actions">
            <Monitor /><Lock /><Pin /><i /><MoreHorizontal /><Minus /><X />
          </div>
          <div className="nola-caption-preview__controls">
            <span className="nola-caption-preview__mic">{sessionActive ? <Square /> : <Mic />}</span>
            <span className="nola-caption-preview__pill">{modelOptions.recognitionModels.find(model => model.value === settings.recognition.modelId)?.label ?? settings.recognition.modelId}</span>
            <span className="nola-caption-preview__pill">{label(settings.recognition.sourceLanguage)}</span>
            <span className="nola-caption-preview__pill">{label(settings.translation.targetLanguage)}</span>
            <span className="nola-caption-preview__pill">{t(display === 'both' ? 'workspace.modeBoth' : display === 'source' ? 'workspace.modeSource' : 'workspace.modeTranslation')}<ChevronDown /></span>
            <span className="nola-caption-preview__pill">{t(overlay.layout === 'rolling' ? 'workspace.layoutSplit' : 'workspace.layoutSentence')}<ChevronDown /></span>
          </div>
        </div>
      </div>

      <SettingGroup legend={t('modelsSettingsUi.layoutDisplay')}>
        <SettingsRow label={t('settings.overlayPosition')}>
          <SettingTabs label={t('settings.overlayPosition')} value={overlay.mode} options={[
            { value:'free', label:t('settings.positionFree') }, { value:'top', label:t('settings.positionTop') }, { value:'bottom', label:t('settings.positionBottom') },
          ]} onChange={(mode) => write({ mode:mode as typeof overlay.mode })} />
        </SettingsRow>
        <SettingsRow label={t('settings.captionLayout')} desc={liveText(language, 'layoutHint')} descriptionTooltip>
          <SettingTabs label={t('settings.captionLayout')} value={overlay.layout} options={[
            { value:'rolling', label:t('workspace.layoutSplit') }, { value:'sentence', label:t('workspace.layoutSentence') },
          ]} onChange={(layout) => write({ layout:layout as typeof overlay.layout })} />
        </SettingsRow>
        <SettingsRow label={t('settings.overlayScheme')}>
          <SettingTabs label={t('settings.overlayScheme')} value={overlay.colorScheme} options={[
            { value:'dark', label:t('settings.schemeDark') }, { value:'light', label:t('settings.schemeLight') },
          ]} onChange={(value) => {
            const colorScheme = value as typeof overlay.colorScheme
            const palette = CAPTION_SCHEMES[colorScheme]
            write({ colorScheme, backgroundColor:palette.bg, sourceColor:palette.source, translationColor:palette.target })
          }} />
        </SettingsRow>
        <SettingsRow label={t('settings.showSource')} desc={liveText(language, 'displayHint')} descriptionTooltip><SettingSwitch isSelected={overlay.showSource} ariaLabel={t('settings.showSource')} onChange={(showSource) => write({ showSource })} /></SettingsRow>
        <SettingsRow label={t('settings.showTranslation')} desc={liveText(language, 'displayHint')} descriptionTooltip><SettingSwitch isSelected={overlay.showTranslation} ariaLabel={t('settings.showTranslation')} onChange={(showTranslation) => write({ showTranslation })} /></SettingsRow>
      </SettingGroup>

      <SettingGroup legend={t('modelsSettingsUi.fontColors')}>
        <SliderRow label={t('settings.sourceFontSize')} value={overlay.fontSize} min={10} max={48} step={1} unit="px" onChange={(fontSize) => write({ fontSize })} />
        <SliderRow label={t('settings.translationFontSize')} value={overlay.translationFontSize} min={10} max={48} step={1} unit="px" onChange={(translationFontSize) => write({ translationFontSize })} />
        <SliderRow label={t('settings.lineHeight')} value={overlay.lineHeight} min={1} max={2.5} step={0.05} onChange={(lineHeight) => write({ lineHeight, translationLineHeight:lineHeight })} />
        <SliderRow label={t('settings.backgroundOpacity')} value={Math.round(overlay.backgroundOpacity * 100)} min={0} max={100} step={1} unit="%" onChange={(value) => write({ backgroundOpacity:value / 100 })} />
        <div className="settings-colors">
          <ColorControl label={t('settings.sourceColor')} value={overlay.sourceColor} onChange={(sourceColor) => write({ sourceColor })} />
          <ColorControl label={t('settings.translationColor')} value={overlay.translationColor} onChange={(translationColor) => write({ translationColor })} />
          <ColorControl label={t('settings.backgroundColor')} value={overlay.backgroundColor} onChange={(backgroundColor) => write({ backgroundColor })} />
        </div>
      </SettingGroup>
      <ObsStyleSettings />
    </div>
  )
}

function ObsStyleSettings() {
  const { t } = useI18n()
  const [style, setStyle] = useState(readObsStyle)
  useEffect(() => {
    void syncObs().catch(error => reportSettingsFailure(t('modelsSettingsUi.saveError'), error))
  }, [style, t])
  function write(change: Partial<typeof obsDefaults>) {
    const next = { ...style, ...change }
    try {
      localStorage.setItem('obs.style', JSON.stringify(next))
      setStyle(next)
    } catch (error) {
      reportSettingsFailure(t('modelsSettingsUi.saveError'), error)
    }
  }
  return <SettingGroup legend={t('obs.title')} headingAction={
    <Button variant="secondary" size="sm" onClick={() => write(obsDefaults)}>{t('modelsSettingsUi.resetAppearance')}</Button>
  }>
    <ObsPreview style={style} />
    <ObsStyleFields style={style} write={write} />
  </SettingGroup>
}
