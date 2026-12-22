import { useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ShortcutKeys } from '@/components/primitives/ShortcutKeys'
import { notifyError } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { shortcutFromEvent, shortcutModifiers } from '../../../shared/keyboard-shortcuts'
import { meetingIdle, suspendShortcuts } from '../voice-assistant/SettingsBinding'
import { reportSettingsFailure } from './settingsErrorChannel'

type Recording = { ready: Promise<boolean>; suspended: boolean }

export function ShortcutRecorder({ className, resetValue, onSave, onClose }: {
  className?: string
  resetValue?: string
  onSave: (value: string) => Promise<boolean>
  onClose: () => void
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState('')
  const recorder = useRef<HTMLDivElement>(null)
  const recording = useRef<Recording | null>(null)
  const captured = useRef<string | undefined>(undefined)
  const saving = useRef(false)
  const close = useEffectEvent(onClose)
  const reportFailure = (cause: unknown) => {
    if (cause instanceof Error && cause.message === 'meetingRunning') {
      notifyError(t('shortcuts.meetingRunning'))
    } else {
      reportSettingsFailure(t('shortcuts.saveFailed'), cause)
    }
  }
  const reportRecordingFailure = useEffectEvent(reportFailure)

  useLayoutEffect(() => {
    const current: Recording = {
      suspended: false,
      ready: meetingIdle().then(async () => {
        if (recording.current !== current) return false
        current.suspended = true
        await suspendShortcuts(true)
        return true
      }).catch(cause => {
        if (recording.current === current) {
          reportRecordingFailure(cause)
          close()
        }
        return false
      }),
    }
    recording.current = current

    const blur = () => close()
    window.addEventListener('blur', blur)
    recorder.current?.focus()
    return () => {
      recording.current = null
      window.removeEventListener('blur', blur)
      if (current.suspended) void suspendShortcuts(false).catch(reportRecordingFailure)
    }
  }, [])

  const commit = async (value: string) => {
    const current = recording.current
    if (!current || saving.current) return
    captured.current = undefined
    saving.current = true
    try {
      if (!await current.ready || recording.current !== current) return
      current.suspended = false
      await suspendShortcuts(false)
      if (recording.current !== current) return
      const saved = await onSave(value)
      if (recording.current !== current) return
      if (saved) {
        onClose()
      } else {
        current.suspended = true
        await suspendShortcuts(true)
        setDraft('')
      }
    } catch (cause) {
      if (recording.current === current) {
        reportFailure(cause)
        onClose()
      }
    } finally {
      saving.current = false
    }
  }

  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || saving.current) return
    const modifiers = shortcutModifiers(event)
    if (event.key === 'Escape' && modifiers.length === 0) {
      onClose()
      return
    }
    if (event.key === 'Backspace' && modifiers.length === 0 && resetValue !== undefined) {
      captured.current = resetValue
      setDraft(resetValue)
      return
    }
    const value = shortcutFromEvent(event.nativeEvent)
    if (value !== null) captured.current = value
    setDraft(captured.current ?? modifiers.join('+'))
  }

  const keyup = (event: KeyboardEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (saving.current) return
    const modifiers = shortcutModifiers(event)
    if (captured.current !== undefined && modifiers.length === 0) {
      void commit(captured.current)
    } else if (captured.current === undefined) {
      setDraft(modifiers.join('+'))
    }
  }

  return (
    <div
      ref={recorder}
      data-shortcut-recorder
      role="group"
      aria-label={t('shortcuts.record')}
      className={cn('flex items-center outline-none', className)}
      tabIndex={-1}
      onKeyDown={keydown}
      onKeyUp={keyup}
      onBlur={onClose}
    >
      {draft && <ShortcutKeys value={draft} />}
    </div>
  )
}
