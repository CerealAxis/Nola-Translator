import { useId, useState, type CSSProperties } from 'react'
import { Menu } from '@base-ui/react/menu'
import { Check, ChevronDown, ChevronRight, Copy, Upload } from 'lucide-react'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { desktopPalette, desktopThemeDocumentSchema, fontFamilyCss } from '../../../../shared/desktop-appearance'
import {
  DESKTOP_THEMES, desktopThemeBaseId, desktopThemePalette, type AppearancePrefs, type DesktopColorMode,
  type ImportedDesktopTheme, type PalettePreferences, type TypographyPreferences,
} from '../../../../shared/settings'
import { exportDesktopTheme, importDesktopTheme } from './theme-transfer'

const THEME_ITEM = 'select__item interface-appearance__theme-item'
const CATEGORIES = ['minimal', 'nature', 'expressive', 'retro', 'product', 'community', 'imported'] as const
type Category = typeof CATEGORIES[number]
type ThemeOption = {
  id: AppearancePrefs['themeId']
  label: string
  palette: PalettePreferences
  typography?: TypographyPreferences
  category?: Category
}

function ThemePreview({ option, mode }: { option: ThemeOption; mode: DesktopColorMode }) {
  const font = option.typography?.body?.font
  const themeFont = 'var(--theme-font-body, var(--font-system))'
  const previewStyle = {
    ...desktopPalette(option.palette),
    fontFamily: font && font !== 'system' ? `${fontFamilyCss(font)}, ${themeFont}` : themeFont,
  } as CSSProperties

  return <span className="interface-appearance__theme-option">
    <span className="interface-appearance__theme-preview" aria-hidden="true" data-theme={mode} style={previewStyle}>Aa</span>
    <span className="interface-appearance__theme-label">{option.label}</span>
  </span>
}

export function ThemePicker({ appearance, mode, canCustomize, onSelect, onImport }: {
  appearance: AppearancePrefs
  mode: DesktopColorMode
  canCustomize: boolean
  onSelect: (id: AppearancePrefs['themeId']) => void
  onImport: (theme: ImportedDesktopTheme) => Promise<boolean>
}) {
  const { t } = useI18n()
  const [importOpen, setImportOpen] = useState(false)
  const [input, setInput] = useState('')
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const importNameId = useId()
  const importTextId = useId()
  const themeLabel = t('settings.theme')
  const importLabel = t('settings.desktopAppearance.themeTransfer.import')
  const exportLabel = t('settings.desktopAppearance.themeTransfer.export')
  const [nola, ...presets] = DESKTOP_THEMES
  const defaultTheme: ThemeOption = { id: nola.id, label: nola.label, palette: nola[mode] }
  const custom = appearance.customTheme
  const customTheme: ThemeOption = {
    id: 'custom',
    label: t('settings.desktopAppearance.customTheme'),
    palette: desktopThemePalette(custom?.baseThemeId ?? desktopThemeBaseId(appearance), mode,
      custom?.palette ?? appearance.palette, appearance.importedThemes),
    typography: custom?.typography ?? appearance.typography,
  }
  const themes: ThemeOption[] = [
    ...presets.map(preset => ({
      id: preset.id, label: preset.label, palette: preset[mode],
      category: 'category' in preset ? preset.category : 'community' as const,
    })),
    ...(appearance.importedThemes ?? []).map(preset => ({
      id: preset.id, label: preset.label, palette: preset[mode], typography: preset.typography,
      category: 'imported' as const,
    })),
  ]
  const selected = themes.find(option => option.id === appearance.themeId)
    ?? (appearance.themeId === 'custom' ? customTheme : defaultTheme)
  const groups = CATEGORIES.flatMap(id => {
    const options = themes.filter(option => option.category === id)
    return options.length ? [{ id, options, label: t(`settings.desktopAppearance.themeTransfer.categories.${id}`) }] : []
  })

  async function handleImport() {
    let theme: ImportedDesktopTheme
    try {
      const document = importDesktopTheme(input, t('settings.desktopAppearance.themeTransfer.unnamed'))
      const data = desktopThemeDocumentSchema.parse({ ...document, label: name.trim() || document.label })
      theme = { ...data, id: `imported-${crypto.randomUUID()}` }
    } catch {
      notifyError(t('settings.desktopAppearance.themeTransfer.invalid'))
      return
    }
    setPending(true)
    try {
      if (await onImport(theme)) {
        setImportOpen(false)
        setInput('')
        setName('')
        if (canCustomize) notifySuccess(t('settings.desktopAppearance.themeTransfer.imported'))
      }
    } finally {
      setPending(false)
    }
  }

  async function handleExport() {
    try {
      await navigator.clipboard.writeText(exportDesktopTheme(appearance, selected.label))
      notifySuccess(t('settings.desktopAppearance.themeTransfer.copied'))
    } catch (cause) {
      notifyError(t('settings.desktopAppearance.themeTransfer.copyFailed'), { cause })
    }
  }

  function radioOptions(options: ThemeOption[]) {
    return <Menu.RadioGroup value={selected.id} onValueChange={value => {
      const option = options.find(item => item.id === value)
      if (option && value !== selected.id) onSelect(option.id)
    }}>
      {options.map(option => <Menu.RadioItem key={option.id} value={option.id} label={option.label}
        closeOnClick className={THEME_ITEM} title={option.label}>
        <ThemePreview option={option} mode={mode} />
        <Menu.RadioItemIndicator className="interface-appearance__theme-trailing">
          <Check aria-hidden="true" />
        </Menu.RadioItemIndicator>
      </Menu.RadioItem>)}
    </Menu.RadioGroup>
  }

  return <div className="settings-control-field interface-appearance__theme-control">
    <Dialog open={importOpen} onOpenChange={open => { if (!pending) setImportOpen(open) }}>
      <DialogTrigger render={<Button variant="bare" size="icon" aria-label={importLabel} tooltip={importLabel} />}>
        <Upload aria-hidden="true" />
      </DialogTrigger>
      <DialogContent className="interface-appearance__theme-dialog">
        <DialogHeader>
          <DialogTitle>{importLabel}</DialogTitle>
          <DialogDescription>{t('settings.desktopAppearance.themeTransfer.description')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={event => { event.preventDefault(); void handleImport() }} className="grid gap-3">
          <Label htmlFor={importNameId}>{t('settings.desktopAppearance.themeTransfer.name')}</Label>
          <Input id={importNameId} value={name} maxLength={120} onChange={event => setName(event.target.value)} />
          <Label htmlFor={importTextId}>{t('settings.desktopAppearance.themeTransfer.text')}</Label>
          <Textarea rows={5} id={importTextId} className="interface-appearance__theme-code" value={input}
            spellCheck={false} onChange={event => setInput(event.target.value)} />
          <DialogFooter>
            <DialogClose render={<Button variant="secondary" disabled={pending} />}>{t('common.cancel')}</DialogClose>
            <Button type="submit" disabled={pending || !input.trim()}>{importLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <Button variant="bare" size="icon" aria-label={exportLabel} tooltip={exportLabel} onClick={() => void handleExport()}>
      <Copy aria-hidden="true" />
    </Button>
    <Menu.Root modal={false}>
      <Menu.Trigger className="select__trigger settings-select-trigger interface-appearance__theme-trigger"
        aria-label={`${themeLabel} · ${selected.label}`}
        aria-description={canCustomize ? undefined : t('settings.desktopAppearance.previewNotice')}>
        <ThemePreview option={selected} mode={mode} />
        <ChevronDown aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="isolate z-popup" sideOffset={4} align="end">
          <Menu.Popup data-slot="dropdown-menu-content" className="select__popover interface-appearance__theme-menu">
            <Menu.List>
              {radioOptions([defaultTheme])}
              {groups.map(({ id, label, options }) => <Menu.SubmenuRoot key={id}>
                <Menu.SubmenuTrigger label={label} className={THEME_ITEM}>
                  <span className="interface-appearance__theme-label">{label}</span>
                  <span className="interface-appearance__theme-trailing"><ChevronRight aria-hidden="true" /></span>
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner className="isolate z-popup" side="inline-end" sideOffset={4} alignOffset={-4}
                    collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}>
                    <Menu.Popup data-slot="dropdown-menu-content" aria-label={label}
                      className="select__popover interface-appearance__theme-menu interface-appearance__theme-submenu">
                      <Menu.List>{radioOptions(options)}</Menu.List>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>)}
              {radioOptions([customTheme])}
            </Menu.List>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  </div>
}
