import { useI18n } from '@/i18n'
import { SettingTabs } from '../settings/SettingsControls'

export function TranslationOutputTabs({ speech, captions, disabled, onChange }: {
  speech: boolean
  captions: boolean
  disabled?: boolean
  onChange: (speech: boolean, captions: boolean) => void
}) {
  const { t } = useI18n()
  return <div className="nola-settings-field">
    <span>{t('session.outputMode')}</span>
    <div className="min-w-0 [&_[data-slot=tabs-trigger]]:flex-auto">
      <SettingTabs label={t('session.outputMode')} value={!speech ? 'captions' : captions ? 'both' : 'speech'}
        options={[
          { value: 'captions', label: t('session.captionsOnly'), isDisabled: disabled },
          { value: 'speech', label: t('session.speechOnly'), isDisabled: disabled },
          { value: 'both', label: t('session.captionsAndSpeech'), isDisabled: disabled },
        ]}
        onChange={value => onChange(value !== 'captions', value !== 'speech')} />
    </div>
  </div>
}
