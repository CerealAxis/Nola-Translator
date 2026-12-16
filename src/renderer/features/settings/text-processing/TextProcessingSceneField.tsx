import { useId } from 'react'
import { CircleHelp } from 'lucide-react'
import { Field, FieldLabel } from '@/components/ui/field'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { TooltipHint } from '@/components/ui/tooltip'
import { notifyWarning } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { supportsTranslationOptimization } from '../../../../shared/text-processing'
import { usePreviewSetting } from './text-processing-preview'

const hotwordModel = /^resource:(?:qwen3-asr-(?:0\.6|1\.7)b-(?:hf|gguf-.+|crisp-.+)|fun-asr-(?:mlt-)?nano-2512-pytorch|vibevoice-asr-(?:8b-(?:llama|pytorch)-.+|q4-k|q8-0|f16)|mimo-v2\.5-asr-(?:q4-k|f16))$/

interface SceneProps {
  scene: string
  model: string
  disabled?: boolean
  disabledReason?: string
  compact?: boolean
  onConfigure?: () => void
}

function RuleField({ label, hint, path, setting, initial, supported, disabled, disabledReason, compact, onConfigure }: {
  label: string
  hint: string
  path: string
  setting: string
  initial: boolean
  supported: boolean
} & Pick<SceneProps, 'disabled' | 'disabledReason' | 'compact' | 'onConfigure'>) {
  const id = useId()
  const { t } = useI18n()
  const [enabled, setEnabled] = usePreviewSetting(setting, initial)
  const href = '#/settings/text-processing' + path
  const description = [hint, !supported && t('suite.ruleUnavailable'), disabled && disabledReason].filter(Boolean).join(' ')
  return <Field className={compact ? 'inline-flex w-auto flex-row items-center gap-2' : 'nola-settings-field text-processing-scene'}>
    <div className="inline-flex items-center gap-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <TooltipHint content={<span className="block max-w-72 whitespace-normal">{description} <a href={href} onClick={onConfigure} className="underline">{t('suite.ruleConfigure')}</a></span>}>
        <a href={href} onClick={onConfigure}
          aria-label={t('suite.textOptions') + ' ' + label}
          className="inline-flex shrink-0 text-muted-foreground hover:text-primary">
          <CircleHelp className="size-3.5" aria-hidden="true" />
        </a>
      </TooltipHint>
    </div>
    <Switch id={id} checked={supported && enabled} disabled={disabled}
      aria-description={description} onCheckedChange={checked => {
        if (!supported) {
          notifyWarning(label, { description: t('suite.ruleUnavailable') })
          return
        }
        setEnabled(checked)
      }}><SwitchThumb /></Switch>
  </Field>
}

export function HotwordSceneField({ scene, model, ...props }: SceneProps) {
  const { t } = useI18n()
  return <RuleField {...props} label={t('suite.recognitionOptimize')} hint={t('suite.recognitionHint')}
    path="/recognition" setting={'hotwords:' + scene} initial supported={hotwordModel.test(model)} />
}

export function TextProcessingSceneField({ scene, model, asrModel, ...props }: SceneProps & { asrModel?: string }) {
  const { t } = useI18n()
  const translation = !!model && model !== 'cloud:recognition'
  return <>
    <RuleField {...props} label={t('suite.textPreprocess')} hint={t('suite.preprocessHint')}
      path="" setting={'preprocess:' + scene} initial={false} supported={translation} />
    {asrModel !== undefined && <HotwordSceneField {...props} scene={scene} model={asrModel} />}
    <RuleField {...props} label={t('suite.textOptimize')} hint={t('suite.translationHint')}
      path="/optimization" setting={'scene:' + scene} initial supported={translation && supportsTranslationOptimization(model)} />
  </>
}
