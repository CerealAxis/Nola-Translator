import { useI18n } from '@/i18n'
import { useEffect, useRef } from 'react'
import { dismissNotice, notifyWarning } from '@/components/primitives/notify'
import { modelManagementPath, useRoute } from '@/routes'
import { OPENAI_TRANSLATE, GEMINI_TRANSLATE, DOUBAO_TRANSLATE, AZURE_TRANSLATE, type DesktopS2sModel } from '../../../shared/live-translation'
import { SettingSelect } from '../settings/SettingsControls'
import { ModelAvailabilityLabel } from './ModelAvailabilityLabel'

const realtimeS2sNames: Record<DesktopS2sModel, string> = {
  [OPENAI_TRANSLATE]: 'OpenAI Realtime Translate',
  [GEMINI_TRANSLATE]: 'Gemini 4 Live Translate',
  [DOUBAO_TRANSLATE]: 'Doubao Simultaneous Interpretation',
  [AZURE_TRANSLATE]: 'Azure Live Interpreter',
  'qwen3.8-livetranslate-flash-realtime': 'Qwen3.8 LiveTranslate',
  'qwen3.5-livetranslate-flash-realtime': 'Qwen3.5 LiveTranslate',
}

export function realtimeS2sName(model: DesktopS2sModel, language: string) {
  if (model === DOUBAO_TRANSLATE && language.startsWith('zh')) {
    return language === 'zh-CN' ? '豆包同声传译' : '豆包同聲傳譯'
  }
  return realtimeS2sNames[model]
}

export function RealtimePipelineLabel({ followDefault = false }: { followDefault?: boolean }) {
  const { t } = useI18n()
  return <ModelAvailabilityLabel label={t('session.pipeline')} hint={<div className="flex max-w-80 flex-col gap-2 whitespace-normal">
    {followDefault ? <p><strong>{t('session.followDefault')}</strong><br />{t('session.followDefaultHint')}</p> : null}
    <p><strong>{t('session.cascade')}</strong><br />{t('session.cascadeHint')}</p>
    <p><strong>{t('session.directSpeech')}</strong><br />{t('session.directSpeechHint')}</p>
  </div>} />
}

type ProcessingMode = 'default' | 'cascade' | 's2s'

export function RealtimeProcessingField({ value, onChange, disabled, className, id }: {
  value: ProcessingMode
  onChange: (value: ProcessingMode) => void
  disabled?: boolean
  className?: string
  id?: string
}) {
  const { t } = useI18n()
  return <div data-slot="field" className={className}>
    <RealtimePipelineLabel followDefault />
    <SettingSelect id={id} ariaLabel={t('session.pipeline')} isDisabled={disabled} value={value} options={[
      { value: 'default', label: t('session.followDefault') },
      { value: 'cascade', label: t('session.cascade') },
      { value: 's2s', label: t('session.directSpeech') },
    ]} onChange={next => { if (next === 'default' || next === 'cascade' || next === 's2s') onChange(next) }} />
  </div>
}

export function RealtimePipelineFields({ model, gatewayModel, choices, onChange, disabled, className, hideInheritedModel }: {
  model: DesktopS2sModel | null | undefined
  gatewayModel: DesktopS2sModel | null
  choices: readonly DesktopS2sModel[]
  onChange: (model: DesktopS2sModel | null | undefined) => void
  disabled?: boolean
  className?: string
  hideInheritedModel?: boolean
}) {
  const { t, language } = useI18n()
  const { navigate } = useRoute()
  const warning = useRef<string | undefined>(undefined)
  useEffect(() => () => { if (warning.current) dismissNotice(warning.current) }, [])
  const effectiveModel = model === undefined ? gatewayModel : model
  const s2sReady = choices.length > 0
  return <>
    <RealtimeProcessingField className={className} disabled={disabled} value={model === undefined ? 'default' : model ? 's2s' : 'cascade'} onChange={value => {
      if (!s2sReady && value === 's2s') {
        if (warning.current) dismissNotice(warning.current)
        warning.current = notifyWarning(t('session.s2sModelRequired'), {
          action: { label: t('nav.models'), onPress: () => navigate(modelManagementPath('S2S')) },
        })
        return
      }
      onChange(value === 'default' ? undefined : value === 's2s' ? effectiveModel && choices.includes(effectiveModel)
        ? effectiveModel : choices[0] : null)
    }} />
    {effectiveModel && (model === undefined ? !hideInheritedModel : s2sReady) ? <div className={className}>
      <ModelAvailabilityLabel label={t('models.s2sModels')} hint={t('models.s2sModelsHint')} />
      {model === undefined ? <span>{realtimeS2sName(effectiveModel, language)} · {t('session.followDefault')}</span>
        : <SettingSelect ariaLabel={t('models.s2sModels')} isDisabled={disabled} value={effectiveModel}
          options={choices.map(value => ({ value, label: realtimeS2sName(value, language) }))}
          onChange={value => { const selected = choices.find(item => item === value); if (selected) onChange(selected) }} />}
    </div> : null}
  </>
}
