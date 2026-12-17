import { EmptyState } from '@/components/ui/empty'
import { useEffect, useRef, useState } from 'react'
import { SearchX, Search } from 'lucide-react'
import { Dialog, DialogCloseButton, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { ShortcutKeys } from '@/components/primitives/ShortcutKeys'
import { useI18n } from '@/i18n'
import { getBridge, settingsStore, useStore } from '@/store'
import { useComicPrototypeText } from '@/features/comic/comic-prototype-copy'
import { DEFAULT_MEETING_MODE } from '../../../shared/meeting-mode'
import { EDITOR_SHORTCUT_DEFAULTS, type EditorShortcut } from '../../../shared/keyboard-shortcuts'
import { DEFAULT_SETTINGS, VIDEO_SHORTCUT_COMMANDS } from '../../../shared/settings'
import { screenConfigSchema, type ScreenSnapshot } from '../../../shared/screen-translation'

const defaults = screenConfigSchema.parse({})

export function ShortcutOverview({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n()
  const p = useComicPrototypeText()
  const settings = useStore(settingsStore, state => state.settings)
  const [snapshot, setSnapshot] = useState<ScreenSnapshot>()
  const [query, setQuery] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const api = getBridge()?.screenTranslation
    if (!api) return
    let alive = true, changed = false
    const off = api.onChanged(value => { changed = true; if (alive) setSnapshot(value) })
    void api.snapshot().then(value => { if (alive && !changed) setSnapshot(value) }).catch(() => {})
    return () => { alive = false; off() }
  }, [])
  useEffect(() => {
    if (!open) { setQuery(''); return }
    listRef.current?.scrollTo({ top: 0 })
  }, [open])
  const config = snapshot?.config ?? defaults
  const comicShortcuts = settings?.comicShortcuts ?? DEFAULT_SETTINGS.comicShortcuts
  const sections = [
    { title: t('shortcuts.global'), rows: (['toggleShortcut', 'editShortcut', 'stopShortcut', 'showRegionsShortcut'] as const).map(id => ({ label: t(`screen.${id}`), key: config[id] })) },
    ...(window.nolaTranslator?.isWindows === false ? [] : [{ title: t('meeting.title'), rows: [{ label: t('meeting.passthroughKey'), key: settings?.meetingMode?.passthroughKey ?? DEFAULT_MEETING_MODE.passthroughKey }] }]),
    { title: t('shortcuts.editor'), rows: Object.entries(EDITOR_SHORTCUT_DEFAULTS).map(([id, value]) => ({ label: id === 'cancel' ? t('screen.cancel') : id === 'remove' ? t('screen.remove') : t(`shortcuts.actions.${id as Exclude<EditorShortcut, 'cancel' | 'remove'>}`), key: config.editorShortcuts?.[id as EditorShortcut] ?? value })) },
    { title: t('suite.videoTitle'), rows: VIDEO_SHORTCUT_COMMANDS.map(id => ({
      label: t(`videoTranslation.${id}`), key: (settings?.videoShortcuts ?? DEFAULT_SETTINGS.videoShortcuts)[id],
    })) },
    { title: t('suite.comicTitle'), rows: [
      { label: t('suite.previous'), key: comicShortcuts.previous }, { label: t('suite.next'), key: comicShortcuts.next },
      { label: p('next'), key: comicShortcuts.applyNext }, { label: t('suite.delete'), key: comicShortcuts.delete },
      { label: t('suite.undo'), key: comicShortcuts.undo }, { label: t('suite.redo'), key: comicShortcuts.redo },
      { label: p('selection'), key: comicShortcuts.selection },
    ] },
  ]
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const visible = sections.map(section => ({ ...section, rows: section.rows.filter(row => terms.every(term => `${section.title} ${row.label} ${row.key}`.toLowerCase().includes(term))) })).filter(section => section.rows.length > 0)
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="shortcut-overview">
      <DialogHeader><DialogTitle>{p('shortcuts')}</DialogTitle><DialogCloseButton /></DialogHeader>
      <InputGroup><InputGroupInput type="search" aria-label={t('shortcuts.search')} placeholder={t('shortcuts.search')} value={query} onChange={event => setQuery(event.target.value)} /><InputGroupAddon><Search /></InputGroupAddon></InputGroup>
      <div ref={listRef} className="shortcut-overview__list">
        {!visible.length && <EmptyState icon={SearchX} label={t('shortcuts.noResults')} />}
        {visible.map(section => <section key={section.title} className="shortcut-overview__section">
          <p>{section.title}</p>
          {section.rows.map(row => <div className="shortcut-overview__row" key={`${row.label}-${row.key}`}><span>{row.label}</span>{row.key ? <ShortcutKeys value={row.key} /> : <span>{t('shortcuts.unassigned')}</span>}</div>)}
        </section>)}
      </div>
    </DialogContent>
  </Dialog>
}
