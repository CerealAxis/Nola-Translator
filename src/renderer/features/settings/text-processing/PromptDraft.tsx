import { useState } from 'react'
import { notifyWarning } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { editorLabels } from '../../../../shared/editor-labels'
import { SettingSelect } from '../SettingsControls'
import { defaults, validDraft, variables, type Variable } from '../../../../shared/text-processing'
import { readPreviewSetting, writePreviewSetting } from './text-processing-preview'
import { previewModelFor, previewPrompt, scenes, type Scene } from './prompt-draft'
import { PromptTemplateField } from './PromptTemplateField'

function read(key: string, fallback: string) {
  return readPreviewSetting<string | null>('prompt:' + key, null) ?? fallback
}

function readTemplates() {
  return { system: read('system', defaults.system), user: read('user', defaults.user) }
}

export function PromptDraft({ raw, mtBinding }: { raw: boolean; mtBinding?: string }) {
  const { t, language } = useI18n()
  const copy = editorLabels(language)
  const [{ system, user }, setTemplates] = useState(readTemplates)
  const [scene, setScene] = useState<Scene>('quick-interpret')
  const [selectedModel, setModel] = useState<string>()
  const model = selectedModel ?? previewModelFor(mtBinding)
  const background = read('background:' + scene, defaults.backgrounds[scene])
  const labels: Record<Variable, string> = {
    source: t('suite.promptSource'), target: t('suite.targetLanguage'), background: copy.background,
    glossary: copy.glossary, text: t('suite.source'), contextOriginal: copy.original,
    contextTranslation: copy.translation, contextBoth: copy.both,
  }
  const valid = validDraft('system', system) && validDraft('user', user)

  function save(key: string, value: string, original: string) {
    void writePreviewSetting('prompt:' + key, value === original ? null : value)
  }

  function editBackground(value: string) {
    save('background:' + scene, value, defaults.backgrounds[scene])
  }

  return (
    <FieldGroup>
      {(['system', 'user'] as const).map(role => {
        const text = role === 'system' ? system : user
        return (
          <PromptTemplateField key={role} id={'prompt-' + role} label={copy[role]} raw={raw}
            value={text} original={defaults[role]} valid={validDraft(role, text)}
            options={variables[role].map(name => ({
              name, label: labels[name], token: '{{' + name + '}}',
            }))}
            onChange={value => setTemplates(previous => ({ ...previous, [role]: value }))}
            onCommit={value => {
              if (!validDraft(role, value)) return notifyWarning(copy.invalid)
              save(role, value, defaults[role])
            }} />
        )
      })}
      <Field>
        <div className="prompt-editor-heading">
          <FieldLabel htmlFor="prompt-background">{copy.scene}</FieldLabel>
          {background !== defaults.backgrounds[scene] && (
            <Button type="button" size="xs" variant="bare"
              onClick={() => editBackground(defaults.backgrounds[scene])}>{t('suite.promptRestore')}</Button>
          )}
          <SettingSelect ariaLabel={copy.scene} value={scene} options={Object.entries(scenes).map(([value, key]) => ({
            value, label: key === 'gameVoice' || key === 'gameText' ? copy[key] : t(key),
          }))} onChange={value => setScene(value as Scene)} />
        </div>
        <Textarea id="prompt-background" className="field-sizing-fixed resize-y" rows={2}
          maxLength={3000} value={background} onChange={event => editBackground(event.target.value)} />
      </Field>
      <Field>
        <div className="prompt-editor-heading">
          <FieldLabel htmlFor="prompt-request">{copy.request}</FieldLabel>
          <SettingSelect ariaLabel={copy.previewModel} value={model} onChange={setModel} options={[
            { value: 'hy', label: 'HY-MT' },
            { value: 'index', label: 'Index-Translate' },
            { value: 'chat', label: copy.chat },
          ]} />
        </div>
        <Textarea id="prompt-request" className="resize-y" readOnly
          value={valid ? previewPrompt(scene, system, user, background.trim(), model) : ''} />
      </Field>
    </FieldGroup>
  )
}
