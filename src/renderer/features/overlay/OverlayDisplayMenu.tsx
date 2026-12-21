import { useLayoutEffect, useState } from 'react'
import { TooltipHint } from '@/components/ui/tooltip'
import { Menu } from '@base-ui/react/menu'
import { Check, ChevronDown } from 'lucide-react'

import type { AppSettingsPatch, OverlaySettings } from '@/bridge'

import { OverlayDropdown } from './OverlayDropdown'
import { actions, stores, useStore } from '@/store'
import { liveText } from '@/i18n/live-translation'
import { useI18n } from '@/i18n'
import type { TranslationKey } from '@/i18n'
import { notifyError } from '@/components/primitives/notify'

import { LANGUAGE_MENU_MAX_HEIGHT, LANGUAGE_MENU_SCREEN_FRACTION } from '../../../shared/overlay-menu'

/**
 * Measured room above and below the trigger, minus one row.
 *
 * react-aria writes its own collision-detected `max-height` as an inline style,
 * which no stylesheet can override. A `maxHeight` prop is merged as a cap that
 * can only lower that value, never raise it, so the cap has to be measured here
 * rather than fixed. The floor keeps one row visible: a sliver too short to
 * scroll is worse than a short menu. See `useMenuMaxHeight`.
 */
const MENU_ROW_MIN = 30
/** Popover corner radius plus the gap to the trigger, deducted from the measured room. */
const MENU_CHROME = 12

/**
 * Usable height near the trigger.
 *
 * With no trigger to measure (SSR, jsdom), fall back to half the viewport, which
 * tracks window height instead of overflowing a short caption window.
 */
function fallbackMaxHeight(): number {
  if (typeof document === 'undefined') return MENU_ROW_MIN
  const trigger = document.querySelector<HTMLElement>('.nola-caption-pill')
  const viewportHeight = window.innerHeight
  if (!trigger) {
    return Math.min(LANGUAGE_MENU_MAX_HEIGHT, Math.max(MENU_ROW_MIN, Math.floor(viewportHeight / 2) - MENU_CHROME))
  }
  const box = trigger.getBoundingClientRect()
  const roomUp = box.bottom
  const roomDown = viewportHeight - box.top
  // The larger side: react-aria flips to whichever side has room.
  const room = Math.max(roomUp, roomDown)
  return Math.max(MENU_ROW_MIN, Math.min(LANGUAGE_MENU_MAX_HEIGHT, Math.floor(viewportHeight * LANGUAGE_MENU_SCREEN_FRACTION), Math.floor(room) - MENU_CHROME))
}

/** Cap both the positioning surface and its scrolling list, using the shared language-menu limit. */
function useMenuMaxHeight(): number {
  const nativeLimit = useStore(stores.settings, state => state.overlayMenu?.maxHeight)
  const [maxHeight, setMaxHeight] = useState<number>(fallbackMaxHeight)
  useLayoutEffect(() => {
    const measure = (): void => setMaxHeight(fallbackMaxHeight())
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  return nativeLimit ?? maxHeight
}

type DisplayKey = 'both' | 'source' | 'translation'
type LayoutKey = 'rolling' | 'sentence'

const DISPLAY_LABELS: Record<DisplayKey, TranslationKey> = {
  both: 'workspace.modeBoth',
  source: 'workspace.modeSource',
  translation: 'workspace.modeTranslation',
}

const LAYOUT_LABELS: Record<LayoutKey, TranslationKey> = {
  rolling: 'workspace.layoutSplit',
  sentence: 'workspace.layoutSentence',
}

/** The fields each display mode writes when selected. */
const DISPLAY_PATCH: Record<DisplayKey, Pick<OverlaySettings, 'showSource' | 'showTranslation'>> = {
  both: { showSource: true, showTranslation: true },
  source: { showSource: true, showTranslation: false },
  translation: { showSource: false, showTranslation: true },
}

export function OverlayDisplayMenu({ isDisabled = false }: { isDisabled?: boolean }) {
  const { t } = useI18n()
  const overlay = useStore(stores.settings, (state) => state.settings?.overlay)

  const showSource = overlay?.showSource ?? true
  const showTranslation = overlay?.showTranslation ?? true
  const display: DisplayKey = showSource && showTranslation ? 'both' : showSource ? 'source' : 'translation'

  return (
    <OverlayPill kind="display" label={t('overlay.displayMode')} value={t(DISPLAY_LABELS[display])} isDisabled={isDisabled} options={[
      { id: 'display:both', label: t('workspace.modeBoth'), active: display === 'both', patch: { overlay: DISPLAY_PATCH.both } },
      { id: 'display:source', label: t('workspace.modeSource'), active: display === 'source', patch: { overlay: DISPLAY_PATCH.source } },
      { id: 'display:translation', label: t('workspace.modeTranslation'), active: display === 'translation', patch: { overlay: DISPLAY_PATCH.translation } },
    ]} />
  )
}

export function OverlayLayoutMenu({ isDisabled = false }: { isDisabled?: boolean }) {
  const { t } = useI18n()
  const overlay = useStore(stores.settings, (state) => state.settings?.overlay)
  const layout: LayoutKey = overlay?.layout === 'sentence' ? 'sentence' : 'rolling'

  return (
    <OverlayPill kind="layout" label={t('overlay.layout')} value={t(LAYOUT_LABELS[layout])} isDisabled={isDisabled} options={[
      /*
        `layoutSplit` rather than `workspace.layout`: the latter is a group
        heading, and using it on a single item would label the row "layout"
        instead of naming the option.
      */
      { id: 'layout:rolling', label: t('workspace.layoutSplit'), active: layout === 'rolling', patch: { overlay: { layout: 'rolling' } } },
      { id: 'layout:sentence', label: t('workspace.layoutSentence'), active: layout === 'sentence', patch: { overlay: { layout: 'sentence' } } },
    ]} />
  )
}

/**
 * A pill plus a single-select menu.
 *
 * An `options` array rather than `children`, because `selectedKeys` hangs off
 * the whole Menu and can only be derived from which option is active.
 */
function OverlayPill({ kind, label, value, options, isDisabled = false }: { kind: 'display' | 'layout'; label: string; value: string; options: readonly OptionSpec[]; isDisabled?: boolean }) {
  const { t, language } = useI18n()
  const maxHeight = useMenuMaxHeight()
  const nativeMenu = useStore(stores.settings, state => state.overlayMenu?.kind === kind)
  return (
    <OverlayDropdown kind={kind}>
      <TooltipHint content={liveText(language, kind === 'layout' ? 'layoutHint' : 'displayHint')}>
        <Menu.Trigger disabled={isDisabled} tabIndex={nativeMenu ? -1 : undefined}
          className="nola-caption-pill" aria-label={label}>
          {/* The pill shows the active option, not a group heading: a heading
              reads as navigation, and then pressing it appears to do nothing. */}
          <span className="max-w-24 truncate">{value}</span>
          <ChevronDown aria-hidden="true" />
        </Menu.Trigger>
      </TooltipHint>
      <Menu.Portal>
        <Menu.Positioner className="z-dropdown" style={{ maxHeight }}>
          <Menu.Popup className="nola-popup-surface nola-caption-menu" finalFocus={nativeMenu ? false : undefined}>
            <Menu.List className="nola-caption-menu-list" aria-label={label} style={{ maxHeight }}>
              <Menu.RadioGroup value={options.find(option => option.active)?.id} onValueChange={id => {
                const option = options.find(option => option.id === id)
                if (!option) return
                void actions.settings.updateSettings(option.patch).catch((error: unknown) => {
                  notifyError(t('errors.settingsSaveFailed'), { cause: error })
                })
              }}>
                {options.map(option => (
                  <Menu.RadioItem key={option.id} value={option.id} label={option.label} closeOnClick
                    className="nola-menu-item">
                    {option.label}
                    <Menu.RadioItemIndicator><Check aria-hidden="true" /></Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.List>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </OverlayDropdown>
  )
}

interface OptionSpec {
  /** Prefixed with the menu kind to distinguish items in diagnostics. */
  id: string
  label: string
  /** Whether this is the active option, which drives the pill text and the checkmark. */
  active: boolean
  patch: AppSettingsPatch
}
