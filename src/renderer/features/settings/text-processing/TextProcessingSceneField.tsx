import { useId } from 'react'
import { Field, FieldLabel } from '@/components/ui/field'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { useI18n } from '@/i18n'
import { usePreviewSetting } from './text-processing-preview'
import { CircleHelp } from 'lucide-react'
import { TooltipHint } from '@/components/ui/tooltip'
import { supportsTranslationOptimization } from '../../../../shared/text-processing'

export function TextProcessingSceneField({ scene, model, disabled, compact }: {
  scene: string
  model: string
  disabled?: boolean
  compact?: boolean
}) {
  const id = useId()
  const { t } = useI18n()
  const [preprocess, setPreprocess] = usePreviewSetting('preprocess:' + scene, false)
  const [optimize, setOptimize] = usePreviewSetting('scene:' + scene, true)
  const layout = compact ? 'inline-flex w-auto flex-row items-center gap-2' : 'nola-settings-field text-processing-scene'

  return <>
    <Field className={layout}>
      <FieldLabel htmlFor={id}>{t('suite.textPreprocess')}</FieldLabel>
      <Switch id={id} aria-description={t('suite.textSceneSupport')} checked={preprocess} onCheckedChange={setPreprocess} disabled={disabled}><SwitchThumb /></Switch>
    </Field>
    {supportsTranslationOptimization(model) && <Field className={layout}>
      <div className="inline-flex items-center gap-1">
        <FieldLabel htmlFor={id + '-opt'}>{t('suite.textOptimize')}</FieldLabel>
        <TooltipHint content={t('suite.textOptimizeHint')}>
          <button type="button" className="inline-flex shrink-0 text-muted" aria-label={t('suite.textOptimize')}>
            <CircleHelp className="size-3.5" aria-hidden="true" />
          </button>
        </TooltipHint>
      </div>
      <Switch id={id + '-opt'} checked={optimize} onCheckedChange={setOptimize} disabled={disabled}
        aria-description={t('suite.textOptimizeHint')}><SwitchThumb /></Switch>
    </Field>}
  </>
}
