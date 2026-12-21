import { lazy, Suspense, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Dialog, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { emptySceneRules, supportsTranslationOptimization, type SceneRules } from '../../../../shared/text-processing'
import { SettingSwitch } from '../SettingsControls'
import { usePreviewSetting, useTextProcessingReady } from './text-processing-preview'

const LocalRulesDialog = lazy(() => import('./LocalRulesDialog'))

const hotwordModel = /^resource:(?:qwen3-asr-(?:0\.6|1\.7)b-(?:hf|gguf-.+|crisp-.+)|fun-asr-(?:mlt-)?nano-2512-pytorch|vibevoice-asr-(?:8b-(?:llama|pytorch)-.+|q4-k|q8-0|f16)|mimo-v2\.5-asr-(?:q4-k|f16))$/

interface SceneProps {
  scene: string
  model: string
  disabled?: boolean
  disabledReason?: string
  compact?: boolean
}

export function HotwordSceneField({ model, ...props }: SceneProps) {
  return <TextProcessingSceneField {...props} model="" asrModel={model} />
}

export function VoiceRulesField({ asrModel }: { asrModel: string }) {
  return <TextProcessingSceneField scene="voice-input" model="" asrModel={asrModel} />
}

export function TextProcessingSceneField({ scene, model, asrModel, disabled, disabledReason, compact }: SceneProps & { asrModel?: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const ready = useTextProcessingReady()
  const [rules, save] = usePreviewSetting('sceneRules:' + scene, emptySceneRules)
  const translation = !!model && model !== 'cloud:recognition'
  const support = {
    preprocess: translation || scene === 'voice-input',
    recognition: !!asrModel && hotwordModel.test(asrModel),
    optimization: translation && supportsTranslationOptimization(model),
    mask: ['quick-interpret', 'meeting', 'video'].includes(scene) || scene.startsWith('game:'),
  }
  const available = Object.values(support).some(Boolean)
  const selected = (support.preprocess && (rules.regex.length > 0 || rules.features.includes('python-pre')))
    || (support.recognition && rules.hotwords.length > 0)
    || (support.optimization && (rules.glossary.length > 0 || rules.protect.length > 0 || rules.features.some(id => id !== 'python-pre')))
    || (support.mask && rules.mask.length > 0)
  const enabled = rules.enabled && selected
  const locked = disabled || saving || !ready
  const title = t('modelsSettingsUi.textRules')

  async function update(next: SceneRules) {
    if (locked) return
    setSaving(true)
    try {
      await save(next)
    } finally {
      setSaving(false)
    }
  }

  function toggle(next: boolean) {
    if (next && !selected) setOpen(true)
    else void update({ ...rules, enabled: next })
  }

  return <Dialog open={open} onOpenChange={setOpen}>
    <div className={compact ? 'inline-flex items-center gap-2' : 'local-rules-field'} title={disabledReason ?? (available ? undefined : t('suite.ruleUnavailable'))}>
      <DialogTrigger disabled={disabled || !ready || !available} render={<Button type="button" variant="bare"
        className="local-rules-trigger" aria-label={title} />}>
        <span data-slot="field-label" className="me-auto type-body font-medium text-foreground">{title}</span>
        {!compact && <span className={enabled ? 'text-primary' : 'text-muted-foreground'}>
          {t(enabled ? 'workbench.enabled' : 'workbench.disabled')}
        </span>}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </DialogTrigger>
      <SettingSwitch ariaLabel={title} isSelected={enabled} isDisabled={locked || !available}
        onChange={toggle} />
    </div>
    {open && <Suspense fallback={null}>
      <LocalRulesDialog support={support} rules={rules} update={update} enabled={enabled}
        disabled={!!locked} toggle={toggle} selected={selected} />
    </Suspense>}
  </Dialog>
}
