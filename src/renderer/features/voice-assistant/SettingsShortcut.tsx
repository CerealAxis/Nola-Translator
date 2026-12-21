import { Keyboard } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ShortcutKeys } from '@/components/primitives/ShortcutKeys'
import { useI18n } from '@/i18n'
import { settingsPath, useRoute } from '@/routes'
import type { Action, AssistantSettings } from '../../../shared/voice-assistant'
import { SettingTabs } from '../settings/SettingsControls'
import { SettingsField, type Change } from './SettingsFields'
import { assistantLabels } from './SettingsCopy'

export function SettingsShortcut({ action, bindings, change }: {
  action: Action; bindings: AssistantSettings['bindings']; change: Change
}) {
  const { language, t } = useI18n()
  const { navigate } = useRoute()
  const l = assistantLabels(language)
  const binding = bindings[action]
  return <>
    <SettingsField label={t('screen.shortcuts')}>
      <Button variant="secondary" onClick={() => navigate(settingsPath('shortcuts'))}
        aria-label={t('shortcuts.editCommand', { command: l[action] })}>
        <Keyboard data-icon="inline-start" />
        {binding.key ? <ShortcutKeys value={binding.key} /> : l.bind}
      </Button>
    </SettingsField>
    <SettingsField label={l.trigger}>
      <SettingTabs label={l.trigger} value={binding.mode}
        options={[{ value: 'toggle', label: l.toggle }, { value: 'hold', label: l.hold }]}
        onChange={mode => change({ bindings: { ...bindings, [action]: { ...binding, mode: mode === 'hold' ? 'hold' : 'toggle' } } })}
      />
    </SettingsField>
  </>
}
