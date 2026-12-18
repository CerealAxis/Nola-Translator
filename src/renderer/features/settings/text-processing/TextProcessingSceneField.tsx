import { lazy, Suspense, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Dialog, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { supportsTranslationOptimization } from '../../../../shared/text-processing'
import { SettingSwitch } from '../SettingsPage'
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

export interface SceneRule {
  label: string
  hint: string
  supported: boolean
  selected: boolean
  save: (next: boolean) => Promise<boolean>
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
  const [master, saveMaster] = usePreviewSetting('localRulesEnabled:' + scene, true)
  const [preprocess, savePreprocess] = usePreviewSetting('preprocess:' + scene, false)
  const [recognize, saveRecognize] = usePreviewSetting('hotwords:' + scene, true)
  const [optimize, saveOptimize] = usePreviewSetting('scene:' + scene, true)
  const translation = !!model && model !== 'cloud:recognition'
  const groups = {
    preprocess: { label: t('suite.textPreprocess'), hint: t('suite.preprocessHint'), supported: translation || scene === 'voice-input',
      selected: preprocess, save: savePreprocess },
    recognition: { label: t('suite.recognitionOptimize'), hint: t('suite.recognitionHint'), supported: !!asrModel && hotwordModel.test(asrModel),
      selected: recognize, save: saveRecognize },
    optimization: { label: t('suite.textOptimize'), hint: t('suite.translationHint'), supported: translation && supportsTranslationOptimization(model),
      selected: optimize, save: saveOptimize },
  }
  const available = Object.values(groups).filter(item => item.supported)
  const selected = available.some(item => item.selected)
  const enabled = master && selected
  const locked = disabled || saving || !ready
  const title = t('modelsSettingsUi.textRules')

  async function toggle(next: boolean) {
    if (locked || !available.length) return
    setSaving(true)
    try {
      // Keep the current combination of rules when the feature is switched off and back on.
      if (next && !selected && !await available[0].save(true)) return
      if (master !== next) await saveMaster(next)
    } finally {
      setSaving(false)
    }
  }

  return <Dialog open={open} onOpenChange={setOpen}>
    <div className={compact ? 'inline-flex items-center gap-2' : 'local-rules-field'} title={disabledReason}>
      <DialogTrigger disabled={disabled || !ready} render={<Button type="button" variant="bare"
        className="local-rules-trigger" aria-label={title} />}>
        <span data-slot="field-label" className="me-auto type-body font-medium text-foreground">{title}</span>
        {!compact && <span className={enabled ? 'text-primary' : 'text-muted-foreground'}>
          {t(enabled ? 'workbench.enabled' : 'workbench.disabled')}
        </span>}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </DialogTrigger>
      <SettingSwitch ariaLabel={title} isSelected={enabled} isDisabled={locked || !available.length}
        onChange={value => void toggle(value)} />
    </div>
    {open && <Suspense fallback={null}>
      <LocalRulesDialog groups={groups} enabled={enabled} disabled={!!locked} toggle={toggle}
        initial={scene === 'tool' && !model ? 'recognition' : 'preprocess'} />
    </Suspense>}
  </Dialog>
}
