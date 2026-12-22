import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { actions, assistantSchema, DEFAULT_ASSISTANT, type Action, type AssistantSettings, type Task } from '../shared/voice-assistant'
import { EDITOR_SHORTCUT_DEFAULTS, normalizeShortcut } from '../shared/keyboard-shortcuts'
import { resolveUiLanguage } from '../shared/languages'
import { DEFAULT_MEETING_MODE } from '../shared/meeting-mode'
import { screenConfigSchema } from '../shared/screen-translation'
import type { AppSettings } from '../shared/settings'
import { voiceError, voiceLabels } from '../shared/voice-labels'
import type { VoiceCommand } from '../shared/voice-surface'
import { desktop, type Invoke } from './screen'
import { storeInvoke } from './stores/adapter'
import { answer, transform, type Job } from './voice-models'
import { VoiceSession, type VoiceSessionActions } from './voice-session'

let session: VoiceSession | undefined
let registered: Record<string, Action> = {}
let suspended = false
let settings: AppSettings
let invoke: Invoke
let saves = Promise.resolve()
const current = () => settings?.voiceAssistant ?? DEFAULT_ASSISTANT
const locale = () => resolveUiLanguage(settings?.uiLanguage ?? 'auto', navigator.language)

type PersistAssistant = (patch: { voiceAssistant: AssistantSettings }) => Promise<void>

export interface AssistantHost {
  persist: PersistAssistant
  prepareVoiceHandoff: VoiceSessionActions['prepareVoiceHandoff']
}

async function register(config: AssistantSettings) {
  registered = await desktop<Record<string, Action>>('assistant:bindings', config.bindings)
}

async function checkBindings(config: AssistantSettings) {
  const stored = await desktop<{ config?: unknown } | null>('screen:read')
  const screen = screenConfigSchema.safeParse(stored?.config ?? stored).data ?? screenConfigSchema.parse({})
  const mac = /Mac/i.test(navigator.platform)
  const normalize = (key: string) => normalizeShortcut(key, mac)
  const taken = new Set([screen.editShortcut, screen.stopShortcut, screen.toggleShortcut, screen.showRegionsShortcut,
    ...Object.values(screen.editorShortcuts ?? EDITOR_SHORTCUT_DEFAULTS),
    ...Object.values(settings.videoShortcuts ?? {}), ...Object.values(settings.comicShortcuts ?? {}),
    'Escape', ...(window.nolaHost?.platform === 'win32' ? ['F12', settings.meetingMode?.passthroughKey ??
      DEFAULT_MEETING_MODE.passthroughKey] : [])].map(normalize))
  for (const action of actions) {
    const { key } = config.bindings[action]
    if (!key) continue
    if (taken.has(normalize(key)) || /^[A-Z0-9]$/i.test(key)) throw new Error('shortcutConflict')
    taken.add(normalize(key))
  }
}

export async function suspendAssistant(active: boolean) {
  if (!isTauri() || active === suspended) return
  if (active && session?.recording) throw new Error(voiceLabels(locale()).busy)
  suspended = active
  try {
    if (active) registered = await desktop('assistant:bindings', {})
    else await register(current())
  } catch (error) {
    suspended = false
    throw error
  }
}

// A blur can commit a template just before a second control changes. Rebase those
// field edits on the last completed write instead of saving an older page snapshot.
function mergeEdits(previous: AssistantSettings, base: AssistantSettings, value: AssistantSettings) {
  const next = { ...previous }
  for (const key of Object.keys(value) as (keyof AssistantSettings)[]) {
    const before = base[key]
    const after = value[key]
    if (before === after) continue
    if (key === 'bindings') {
      const bindings = { ...previous.bindings }
      for (const action of actions) {
        const original = base.bindings[action]
        const updated = value.bindings[action]
        bindings[action] = {
          key: original.key === updated.key ? bindings[action].key : updated.key,
          mode: original.mode === updated.mode ? bindings[action].mode : updated.mode,
        }
      }
      next.bindings = bindings
    } else if (typeof after === 'object' && !Array.isArray(after) && typeof before === 'object') {
      const changes = Object.entries(after).filter(([field, entry]) => Reflect.get(before, field) !== entry)
      Object.assign(next, { [key]: Object.assign({}, previous[key], Object.fromEntries(changes)) })
    } else Object.assign(next, { [key]: after })
  }
  return next
}

export function saveAssistant(value: AssistantSettings, persist: PersistAssistant, base?: AssistantSettings): Promise<void> {
  const pending = saves.then(async () => {
    const previous = current()
    const next = assistantSchema.parse(base && isTauri() ? mergeEdits(previous, base, value) : value)
    if (!isTauri()) return persist({ voiceAssistant: next })
    const changed = JSON.stringify(next.bindings) !== JSON.stringify(previous.bindings)
    if (changed) {
      if (session?.recording) throw new Error(voiceLabels(locale()).busy)
      try { await checkBindings(next); await register(next) }
      catch { throw new Error(voiceLabels(locale()).conflict) }
    }
    try {
      await persist({ voiceAssistant: next })
      settings = { ...settings, voiceAssistant: next }
    } catch (error) {
      if (changed) await register(previous)
      throw error
    }
  })
  saves = pending.catch(() => {})
  return pending
}

export async function resetOrb() {
  if (!isTauri()) return
  await desktop('assistant:position', 'reset')
  session?.resetPosition()
}

export async function previewAssistant(action: Task, spoken: string, selected: string, config: AssistantSettings,
  signal?: AbortSignal) {
  const language = locale()
  try {
    if (!invoke || !settings) throw new Error('llm')
    signal?.throwIfAborted()
    const timeout = AbortSignal.timeout(120000)
    const job: Job = { invoke, settings, config, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }
    return action === 'ask'
      ? await answer(job, spoken, selected, [], () => {})
      : await transform(job, action, spoken, selected)
  } catch (error) {
    signal?.throwIfAborted()
    throw new Error(voiceError(error, language))
  }
}

export async function bootAssistant(call: Invoke, host: AssistantHost) {
  invoke = call
  settings = await storeInvoke('app:get-settings', [], call) as AppSettings
  const controller = session = new VoiceSession(call, settings, {
    prepareVoiceHandoff: host.prepareVoiceHandoff,
    saveSettings: value => saveAssistant(value, host.persist),
  })
  await Promise.all([
    listen<[AppSettings]>('settings:changed', ({ payload: [value] }) => {
      settings = value
      controller.configure(settings)
    }),
    listen<{ id: number; pressed: boolean }>('assistant:trigger', ({ payload: { id, pressed } }) => {
      const action = registered[id]
      if (!action || suspended) return
      controller.hotkey(action, pressed, current().bindings[action].mode, id)
    }),
    listen<boolean>('assistant:gesture', ({ payload }) => {
      if (!suspended) void controller.gesture(payload).catch(error => controller.fail(error))
    }),
    listen<VoiceCommand>('assistant:command', ({ payload }) => {
      void controller.command(payload).catch(error => controller.fail(error))
    }),
    listen<string>('tray:command', ({ payload }) => {
      if (payload === 'voice-assistant') controller.reveal()
    }),
  ])
  controller.configure(settings)
  if (!actions.some(action => current().bindings[action].key)) return
  try { await checkBindings(current()); await register(current()) }
  catch { controller.fail('shortcutConflict') }
}
