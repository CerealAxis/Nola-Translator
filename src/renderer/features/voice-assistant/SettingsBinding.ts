import { actions, getBridge, stores } from '@/store'
import { useI18n } from '@/i18n'
import { reportSettingsFailure } from '../settings/settingsErrorChannel'
import type { Change } from './SettingsFields'
import { DEFAULT_ASSISTANT, type Action, type AssistantSettings, type Binding } from '../../../shared/voice-assistant'

export async function saveAssistantSettings(value: AssistantSettings, base?: AssistantSettings) {
  const { saveAssistant } = await import('../../../bridge/voice-assistant')
  await saveAssistant(value, actions.settings.updateSettings, base)
}

export function useAssistantChange(settings = DEFAULT_ASSISTANT): Change {
  const { t } = useI18n()
  return (patch, onSaved) => {
    void saveAssistantSettings({ ...settings, ...patch }, settings)
      .then(onSaved).catch(cause => reportSettingsFailure(t('suite.actionFailed'), cause))
  }
}

export async function saveBinding(action: Action, binding: Binding) {
  const { saveAssistant } = await import('../../../bridge/voice-assistant')
  const current = stores.settings.getState().settings?.voiceAssistant ?? DEFAULT_ASSISTANT
  await saveAssistant({ ...current, bindings: { ...current.bindings, [action]: binding } }, actions.settings.updateSettings, current)
}

let transitions = Promise.resolve()
let suspended = false

// Blur can arrive while native registration is still in flight.
export function suspendShortcuts(active: boolean) {
  const pending = transitions.then(() => setSuspended(active))
  transitions = pending.catch(() => {})
  return pending
}

async function setSuspended(active: boolean) {
  if (active === suspended) return
  const { suspendAssistant } = await import('../../../bridge/voice-assistant')
  const screen = getBridge()?.screenTranslation
  try {
    await suspendAssistant(active)
    await screen?.command({ action: 'shortcutRecording', active })
    suspended = active
  } catch (error) {
    await Promise.allSettled([
      suspendAssistant(false),
      screen?.command({ action: 'shortcutRecording', active: false }),
    ])
    suspended = false
    throw error
  }
}
