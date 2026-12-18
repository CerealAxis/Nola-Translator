import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SearchX, Keyboard, Pencil, RotateCcw, Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EmptyState } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { ShortcutKeys, shortcutLabel } from '@/components/primitives/ShortcutKeys'
import { notifyError } from '@/components/primitives/notify'
import { reportSettingsFailure } from '../settingsErrorChannel'
import { useI18n } from '@/i18n'
import { actions, getBridge, stores } from '@/store'
import { useComicPrototypeText } from '@/features/comic/comic-prototype-copy'
import { DEFAULT_MEETING_MODE } from '../../../../shared/meeting-mode'
import { EDITOR_SHORTCUT_DEFAULTS, normalizeShortcut, shortcutFromEvent, type EditorShortcut } from '../../../../shared/keyboard-shortcuts'
import { VIDEO_SHORTCUT_COMMANDS, COMIC_SHORTCUT_COMMANDS, DEFAULT_SETTINGS, type ComicShortcutCommand } from '../../../../shared/settings'
import { screenConfigSchema, type ScreenShortcuts, type ScreenSnapshot } from '../../../../shared/screen-translation'
import type { SettingsPanelProps } from '../SettingsPage'
import { actions as assistantActions, DEFAULT_ASSISTANT, type Action } from '../../../../shared/voice-assistant'
import { assistantLabels } from '../../voice-assistant/SettingsCopy'
import { saveBinding, suspendShortcuts } from '../../voice-assistant/SettingsBinding'

type Row = { id: string; label: string; scope: 'global' | 'meeting' | 'editor' | 'comic' | 'video'; value: string; defaultValue: string }
const DEFAULTS = screenConfigSchema.parse({})
const mac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

export function ShortcutsTab({ settings, headingActionTarget }: SettingsPanelProps & { headingActionTarget?: HTMLElement | null }) {
  const { t, language } = useI18n()
  const assistant = settings.voiceAssistant ?? DEFAULT_ASSISTANT
  const labels = assistantLabels(language)
  const p = useComicPrototypeText()
  const api = getBridge()?.screenTranslation
  const [snapshot, setSnapshot] = useState<ScreenSnapshot>()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string>()
  const [draft, setDraft] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const recorder = useRef<HTMLButtonElement>(null)
  const saving = useRef(false)
  const captured = useRef<string | null>(null)
  const generation = useRef(0)
  const current = useRef(snapshot)
  const accept = (value: ScreenSnapshot) => { current.current = value; setSnapshot(value) }
  useEffect(() => {
    if (!api) return
    let alive = true, changed = false
    const off = api.onChanged(value => { changed = true; if (alive) accept(value) })
    void api.snapshot().then(value => { if (alive && !changed) accept(value) }).catch(cause => {
      if (alive && !changed) notifyError(t('screen.errors.backendUnavailable'), {
        cause,
        action: { label: t('suite.retry'), onPress: () => setLoadAttempt(value => value + 1) },
      })
    })
    const blur = () => {
      generation.current++
      if (saving.current) return
      setEditing(undefined)
      void suspendShortcuts(false).catch(cause => reportSettingsFailure(t('shortcuts.saveFailed'), cause))
    }
    window.addEventListener('blur', blur)
    return () => { generation.current++; alive = false; off(); window.removeEventListener('blur', blur); void suspendShortcuts(false).catch(() => {}) }
  }, [api, loadAttempt, t])
  useEffect(() => { if (editing && !busy) recorder.current?.focus() }, [editing, busy])

  const config = snapshot?.config ?? DEFAULTS
  const rows: Row[] = [
    ...assistantActions.map(action => ({ id: `assistant:${action}`, label: labels[action], scope: 'global' as const,
      value: assistant.bindings[action].key, defaultValue: DEFAULT_ASSISTANT.bindings[action].key })),
    ...(['toggleShortcut', 'editShortcut', 'stopShortcut', 'showRegionsShortcut'] as const).map(id => ({ id, label: t(`screen.${id}`), scope: 'global' as const, value: config[id], defaultValue: DEFAULTS[id] })),
    ...(window.nolaTranslator?.isWindows === false ? [] : [{ id: 'meeting', label: t('meeting.passthroughKey'), scope: 'meeting' as const, value: settings.meetingMode?.passthroughKey ?? DEFAULT_MEETING_MODE.passthroughKey, defaultValue: DEFAULT_MEETING_MODE.passthroughKey }]),
    ...Object.entries(EDITOR_SHORTCUT_DEFAULTS).map(([id, defaultValue]) => ({ id: `editor:${id}`, label: id === 'cancel' ? t('screen.cancel') : id === 'remove' ? t('screen.remove') : t(`shortcuts.actions.${id as Exclude<EditorShortcut, 'cancel' | 'remove'>}`),
      scope: 'editor' as const, value: config.editorShortcuts?.[id as EditorShortcut] ?? defaultValue, defaultValue })),
    ...VIDEO_SHORTCUT_COMMANDS.map(id => ({ id: `video:${id}`, label: t(`videoTranslation.${id}`),
      scope: 'video' as const, value: settings.videoShortcuts[id], defaultValue: DEFAULT_SETTINGS.videoShortcuts[id] })),
    ...COMIC_SHORTCUT_COMMANDS.map(id => ({ id: `comic:${id}`, label: id === 'applyNext' ? p('next') : id === 'selection' ? p('selection') : t(`suite.${id}`),
      scope: 'comic' as const, value: settings.comicShortcuts[id], defaultValue: DEFAULT_SETTINGS.comicShortcuts[id] })),
  ]
  const scopeName = (scope: Row['scope']) => t(scope === 'global' ? 'shortcuts.global' : scope === 'meeting' ? 'meeting.title' : scope === 'video' ? 'suite.videoTitle' : scope === 'comic' ? 'suite.comicTitle' : 'shortcuts.editor')
  const equal = (left: string, right: string) => normalizeShortcut(left, mac) === normalizeShortcut(right, mac)
  const visible = rows.filter(row => query.trim().toLowerCase().split(/[\s+]+/).every(term => `${row.label} ${scopeName(row.scope)} ${row.value} ${shortcutLabel(row.value)} ${normalizeShortcut(row.value, mac)}`.toLowerCase().includes(term)))
  const stopRecording = async () => { captured.current = null; if (api) await suspendShortcuts(false) }
  const cancel = () => { setEditing(undefined); setDraft(''); void stopRecording().catch(reportFailure) }
  const meetingIdle = async () => {
    const state = await getBridge()?.meetingMode?.snapshot()
    if (state && ['starting', 'running', 'stopping', 'unknown'].includes(state.state)) throw new Error('meetingRunning')
  }
  const reportFailure = (cause: unknown) => {
    // ScreenTranslationNotice reports registration failures from the published snapshot.
    if (cause instanceof Error && cause.message === 'shortcutConflict') return
    if (cause instanceof Error && cause.message === 'meetingRunning') notifyError(t('shortcuts.meetingRunning'))
    else reportSettingsFailure(t('shortcuts.saveFailed'), cause)
  }
  const begin = async (row: Row) => {
    if (!api || saving.current) return
    setBusy(true); setDraft(''); captured.current = null
    const version = generation.current
    try {
      await meetingIdle()
      if (version !== generation.current) return
      await suspendShortcuts(true)
      if (version !== generation.current) { await stopRecording(); return }
      setEditing(row.id)
    }
    catch (cause) { reportFailure(cause) }
    finally { setBusy(false) }
  }
  const save = async (row: Row, value: string) => {
    if (!api || !current.current || saving.current) return
    const version = generation.current
    const conflict = value && rows.find(other => other.id !== row.id && other.value && equal(other.value, value)
      && (other.scope === row.scope || other.scope === 'global' || row.scope === 'global'))
    if (conflict) {
      notifyError(t('shortcuts.conflict', { command: conflict.label }), { supportCode: 'SCR-005' })
      captured.current = null
      return
    }
    saving.current = true; setBusy(true)
    try {
      await stopRecording()
      if (row.id.startsWith('assistant:')) {
        const action = row.id.slice(10) as Action
        await saveBinding(action, { ...assistant.bindings[action], key: value })
      } else if (row.scope === 'video') {
        await actions.settings.updateSettings({ videoShortcuts: { [row.id.slice(6)]: value } })
      } else if (row.id.startsWith('comic:')) {
        const key = row.id.slice(6) as ComicShortcutCommand
        await actions.settings.updateSettings({ comicShortcuts: { [key]: value } })
      } else if (row.id === 'meeting') {
        await meetingIdle()
        await actions.settings.updateSettings({ meetingMode: { ...(stores.settings.getState().settings?.meetingMode ?? DEFAULT_MEETING_MODE), passthroughKey: value } })
      } else {
        const { toggleShortcut, editShortcut, stopShortcut, showRegionsShortcut, editorShortcuts } = current.current.config
        const shortcuts: ScreenShortcuts = { toggleShortcut, editShortcut, stopShortcut, showRegionsShortcut, editorShortcuts }
        if (row.scope === 'editor') shortcuts.editorShortcuts = { ...editorShortcuts, [row.id.slice(7)]: value }
        else shortcuts[row.id as 'toggleShortcut' | 'editShortcut' | 'stopShortcut' | 'showRegionsShortcut'] = value
        const result = await api.command({ action: 'shortcuts', shortcuts })
        accept(result)
        if (result.shortcutError) throw new Error('shortcutConflict')
      }
      setEditing(undefined); setDraft('')
    } catch (cause) {
      reportFailure(cause)
      if (editing && version === generation.current && !(cause instanceof Error && cause.message === 'meetingRunning')) {
        await suspendShortcuts(true).catch(() => setEditing(undefined))
        if (version !== generation.current) await stopRecording().catch(reportFailure)
      }
      else setEditing(undefined)
    } finally { saving.current = false; setBusy(false) }
  }
  const restoreAll = async () => {
    if (!api || !current.current || saving.current) return
    saving.current = true; setBusy(true); setEditing(undefined)
    const { toggleShortcut, editShortcut, stopShortcut, showRegionsShortcut, editorShortcuts } = current.current.config
    const previous: ScreenShortcuts = { toggleShortcut, editShortcut, stopShortcut, showRegionsShortcut, editorShortcuts }
    let applied = false
    let cleared = false
    try {
      await stopRecording()
      await meetingIdle()
      if (assistantActions.some(action => assistant.bindings[action].key || assistant.bindings[action].mode !== 'toggle')) {
        const { saveAssistant } = await import('../../../../bridge/voice-assistant')
        await saveAssistant({ ...assistant, bindings: DEFAULT_ASSISTANT.bindings })
        cleared = true
      }
      const result = await api.command({ action: 'shortcuts', shortcuts: { toggleShortcut: DEFAULTS.toggleShortcut, editShortcut: DEFAULTS.editShortcut, stopShortcut: DEFAULTS.stopShortcut, showRegionsShortcut: DEFAULTS.showRegionsShortcut, editorShortcuts: { ...EDITOR_SHORTCUT_DEFAULTS } } })
      accept(result)
      if (result.shortcutError) throw new Error('shortcutConflict')
      applied = true
      await actions.settings.updateSettings({ meetingMode: { ...(stores.settings.getState().settings?.meetingMode ?? DEFAULT_MEETING_MODE), passthroughKey: DEFAULT_MEETING_MODE.passthroughKey }, videoShortcuts: DEFAULT_SETTINGS.videoShortcuts, comicShortcuts: DEFAULT_SETTINGS.comicShortcuts })
    } catch (cause) {
      if (applied) { try { accept(await api.command({ action: 'shortcuts', shortcuts: previous })) } catch {} }
      if (cleared) {
        const { saveAssistant } = await import('../../../../bridge/voice-assistant')
        await saveAssistant(assistant).catch(reportFailure)
      }
      reportFailure(cause)
    } finally { saving.current = false; setBusy(false) }
  }
  const keydown = (event: KeyboardEvent<HTMLButtonElement>, row: Row) => {
    event.preventDefault(); event.stopPropagation()
    if (event.repeat || saving.current) return
    if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) { cancel(); return }
    if (row.scope !== 'video' && event.key === 'Backspace' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) { void save(row, row.defaultValue); return }
    const value = shortcutFromEvent(event.nativeEvent)
    if (value) { captured.current = value; setDraft(value) }
  }
  const icon = (label: string, onClick: () => void, disabled: boolean, content: ReactNode) => <Tooltip>
    <TooltipTrigger render={<Button variant="bare" size="icon-sm" disabled={disabled} aria-label={label} onClick={onClick}>{content}</Button>} />
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
  const restoreDefaults = <Button variant="secondary" size="sm" disabled={busy || !snapshot}
    onClick={() => void restoreAll()}>{t('shortcuts.restoreAll')}</Button>
  const headerActions = <div className="shortcuts-page__header-actions">
    <InputGroup className="shortcuts-page__search"><InputGroupAddon><Search /></InputGroupAddon><InputGroupInput type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('shortcuts.search')} aria-label={t('shortcuts.search')} /></InputGroup>
    {restoreDefaults}
  </div>
  return <div className="settings-panel shortcuts-page type-body">
    {headingActionTarget ? createPortal(headerActions, headingActionTarget) : headerActions}
    <div className="shortcuts-page__table">
      <Table aria-label={t('shortcuts.title')}><TableHeader><TableRow><TableHead>{t('shortcuts.command')}</TableHead><TableHead>{t('shortcuts.binding')}</TableHead><TableHead>{t('shortcuts.scope')}</TableHead><TableHead>{t('shortcuts.operations')}</TableHead></TableRow></TableHeader>
        <TableBody>{visible.map(row => <TableRow key={row.id} data-shortcut-id={row.id}>
          <TableCell>{row.label}</TableCell>
          <TableCell><div className="shortcuts-page__binding">
            {editing === row.id ? <div className="shortcuts-page__recording"><Button ref={recorder} data-shortcut-recorder variant="secondary" size="sm" disabled={busy} onKeyDown={event => keydown(event, row)}
              onKeyUp={event => { event.preventDefault(); if (captured.current && !saving.current) void save(row, captured.current) }}
              onBlur={() => { if (!saving.current) cancel() }} aria-label={t('shortcuts.record')}>
              {busy ? <Spinner data-icon="inline-start" /> : <Keyboard data-icon="inline-start" />}{draft ? <ShortcutKeys value={draft} /> : t('shortcuts.record')}
            </Button>{row.value ? <ShortcutKeys value={row.value} /> : <Badge variant="secondary">{t('shortcuts.unassigned')}</Badge>}</div> : <>
              {row.value ? <ShortcutKeys value={row.value} /> : <Badge variant="secondary">{t('shortcuts.unassigned')}</Badge>}
              {icon(t('shortcuts.editCommand', { command: row.label }), () => void begin(row), busy || !snapshot, <Pencil />)}
            </>}
          </div></TableCell>
          <TableCell>{scopeName(row.scope)}</TableCell>
          <TableCell><div className="shortcuts-page__operations">
            {icon(t('shortcuts.resetCommand', { command: row.label }), () => void save(row, row.defaultValue), busy || !snapshot || equal(row.value, row.defaultValue), <RotateCcw />)}
            {icon(t('shortcuts.deleteCommand', { command: row.label }), () => void save(row, ''), busy || !snapshot || !row.value, <Trash2 />)}
          </div></TableCell>
        </TableRow>)}
        {!visible.length && <TableRow><TableCell colSpan={4}><EmptyState icon={SearchX} label={t('shortcuts.noResults')} /></TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
  </div>
}
