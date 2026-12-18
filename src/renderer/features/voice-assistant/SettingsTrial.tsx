import { useEffect, useEffectEvent, useState } from 'react'
import { ChoiceLabel } from '@/components/primitives/ChoiceField'
import { notifyError } from '@/components/primitives/notify'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { stores, useStore } from '@/store'
import { followGatewayBinding } from '../../../shared/model-policy'
import type { Task, AssistantSettings } from '../../../shared/voice-assistant'
import { assistantLabels } from './SettingsCopy'
import { translationExample } from './SettingsDemo'
import { SettingsCard } from './SettingsFields'

interface TrialProps { action: Task; settings: AssistantSettings; target?: string }

export function SettingsTrial(props: TrialProps) {
  // Never submit text from a different task when the settings route changes.
  return <Trial key={props.action} {...props} />
}

function Trial({ action, settings, target }: TrialProps) {
  const { language, t } = useI18n()
  const l = assistantLabels(language)
  const [selected, setSelected] = useState('')
  const [spoken, setSpoken] = useState('')
  const [composing, setComposing] = useState(false)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState('')
  const group = settings[action]
  const kind = action === 'translate' && !settings.translate.llm ? 'mt' : 'llm'
  const model = useStore(stores.settings, state =>
    group.model || (state.settings ? followGatewayBinding(state.settings, kind) : ''))
  const template = group.templates.find(item => item.id === group.active) ?? group.templates[0]
  // Only changes that affect this request should trigger another potentially paid call.
  const parameters = JSON.stringify([
    kind, model,
    kind === 'llm' && [group.active, template?.prompt ?? language],
    action === 'translate' && [settings.translate.source, settings.translate.target || target],
    action === 'ask' && [settings.ask.web, settings.ask.effort],
    !!selected.trim() && settings.allowOnlineSelection,
  ])

  const run = useEffectEvent(async (signal: AbortSignal) => {
    setRunning(true)
    try {
      const { previewAssistant } = await import('../../../bridge/voice-assistant')
      signal.throwIfAborted()
      const output = await previewAssistant(action, spoken.trim(), selected.trim() ? selected : '', settings, signal)
      if (!signal.aborted) setResult(output)
    } catch (cause) {
      if (!signal.aborted) {
        notifyError(t('suite.actionFailed'), { cause, description: cause instanceof Error ? cause.message : undefined })
      }
    } finally {
      if (!signal.aborted) setRunning(false)
    }
  })

  useEffect(() => {
    setResult('')
    setRunning(false)
    if (composing || !spoken.trim() || (action === 'edit' && !selected.trim())) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => { void run(controller.signal) }, 800)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [action, spoken, selected, composing, parameters])

  const label = action === 'translate' ? l.trialInput : action === 'ask' ? l.trialQuestion : l.speech
  const example = action === 'translate'
    ? target ? translationExample(language, settings.translate.source, target).spoken : l.phrase
    : action === 'ask' ? l.question : l.command
  return (
    <SettingsCard legend={l.test} headingAction={<ChoiceLabel label={l.trialAuto} hint={l.cost} />}>
      <FieldGroup className="col-span-full"
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}>
        {action !== 'translate' && <Field>
          <FieldLabel htmlFor="assistant-selection">{action === 'ask' ? l.trialContext : l.selection}</FieldLabel>
          <Textarea id="assistant-selection" value={selected} rows={2} placeholder={action === 'edit' ? l.source : undefined}
            onChange={event => setSelected(event.currentTarget.value)} />
        </Field>}
        <Field>
          <FieldLabel htmlFor="assistant-speech">{label}</FieldLabel>
          <Textarea id="assistant-speech" value={spoken} rows={2} placeholder={example}
            onChange={event => setSpoken(event.currentTarget.value)} />
        </Field>
        <Field aria-busy={running}>
          <FieldLabel htmlFor="assistant-result" className="inline-flex items-center gap-2">
            {l.result}{running && <Spinner />}
          </FieldLabel>
          <Textarea value={result} id="assistant-result" rows={3} readOnly aria-live="polite" />
        </Field>
      </FieldGroup>
    </SettingsCard>
  )
}
