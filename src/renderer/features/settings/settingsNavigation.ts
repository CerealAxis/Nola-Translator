import { AudioLines, Captions, CircleHelp, Cpu, FilePenLine, FlaskConical, FolderOpen, Keyboard, Languages, ListFilter, Palette, PanelsTopLeft, SlidersHorizontal } from 'lucide-react'
import type { SettingsTab } from '@/routes'

export const SETTINGS_NAVIGATION = {
  general: { label: 'modelsSettingsUi.general', icon: SlidersHorizontal },
  interface: { label: 'modelsSettingsUi.interface', icon: Palette },
  translation: { label: 'modelsSettingsUi.translation', icon: Languages },
  'text-processing': { label: 'modelsSettingsUi.textRules', icon: ListFilter },
  prompts: { label: 'suite.promptSettings', icon: FilePenLine },
  audio: { label: 'modelsSettingsUi.audio', icon: AudioLines },
  appearance: { label: 'modelsSettingsUi.appearance', icon: Captions },
  browser: { label: 'browser.title', icon: PanelsTopLeft },
  shortcuts: { label: 'modelsSettingsUi.shortcuts', icon: Keyboard },
  engine: { label: 'modelsSettingsUi.engine', icon: Cpu },
  storage: { label: 'modelsSettingsUi.storage', icon: FolderOpen },
  help: { label: 'modelsSettingsUi.help', icon: CircleHelp },
  developer: { label: 'dev.tabLabel', icon: FlaskConical },
} as const satisfies Record<SettingsTab, { label: string; icon: typeof AudioLines }>
