import { useState } from 'react'
import { Keyboard } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ShortcutKeys } from '@/components/primitives/ShortcutKeys'
import { useI18n } from '@/i18n'
import type { Action, AssistantSettings } from '../../../shared/voice-assistant'
import { SettingTabs } from '../settings/SettingsControls'
import { ShortcutRecorder } from '../settings/ShortcutRecorder'
import { SettingsField, type Change } from './SettingsFields'
import { saveBinding } from './SettingsBinding'
import { assistantLabels } from './SettingsCopy'

export function SettingsShortcut({ action, bindings, change }: {
  action: Action; bindings: AssistantSettings['bindings']; change: Change
}) {
  const { language, t } = useI18n()
  const [recording, setRecording] = useState(false)
  const l = assistantLabels(language)
  const binding = bindings[action]
  return <>
    <SettingsField label={t('screen.shortcuts')}>
      {recording ? (
        <ShortcutRecorder
          className="h-[var(--field-control-height)] justify-center rounded-[var(--field-radius)] border border-ring bg-nola-ui-field-background"
          resetValue=""
          onSave={async key => {
            await saveBinding(action, key)
            return true
          }}
          onClose={() => setRecording(false)}
        />
      ) : (
        <Button
          variant="secondary"
          onClick={() => setRecording(true)}
          aria-label={t('shortcuts.editCommand', { command: l[action] })}
        >
          <Keyboard data-icon="inline-start" />
          {binding.key ? <ShortcutKeys value={binding.key} /> : l.bind}
        </Button>
      )}
    </SettingsField>
    <SettingsField label={l.trigger}>
      <SettingTabs label={l.trigger} value={binding.mode}
        options={[{ value: 'toggle', label: l.toggle }, { value: 'hold', label: l.hold }]}
        onChange={mode => change({ bindings: { ...bindings, [action]: { ...binding, mode: mode === 'hold' ? 'hold' : 'toggle' } } })}
      />
    </SettingsField>
  </>
}
