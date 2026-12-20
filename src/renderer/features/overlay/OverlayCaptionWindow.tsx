import type { PointerEventHandler, ReactNode, Ref } from 'react'
import { Lock, Minus, Monitor, Pin, PinOff, SlidersHorizontal, Unlock, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import type { OverlaySettings } from '../../../shared/settings'
import { captionSurfaceStyle } from './OverlayCaptionTracks'

export const CAPTION_SCHEMES = {
  dark: { bg: '#0d0e10', source: '#f7f7f7', target: '#d7dee8', border: 'rgba(255,255,255,0.10)', chrome: '#d7dee8' },
  light: { bg: '#f7f7f7', source: '#1a1c22', target: '#4a5160', border: 'rgba(0,0,0,0.08)', chrome: '#4a5160' },
} as const

export type CaptionScheme = keyof typeof CAPTION_SCHEMES

export function OverlayCaptionWindow({
  config, opacity, locked, hovered = false, textSelected = false, embedded = false,
  cardRef, stageRef, onPointerDownCapture, onPosition, onLock, onPin, onAppearance, onMinimize, onClose,
  children, controls,
}: {
  config: OverlaySettings
  opacity: number
  locked: boolean
  hovered?: boolean
  textSelected?: boolean
  embedded?: boolean
  cardRef?: Ref<HTMLElement>
  stageRef?: Ref<HTMLDivElement>
  onPointerDownCapture?: PointerEventHandler<HTMLElement>
  onPosition?: () => void
  onLock?: () => void
  onPin?: () => void
  onAppearance?: () => void
  onMinimize?: () => void
  onClose?: () => void
  children: ReactNode
  controls?: ReactNode
}) {
  const { t } = useI18n()
  const scheme = config.colorScheme === 'light' ? 'light' : 'dark'
  const { chrome } = CAPTION_SCHEMES[scheme]
  const Root = embedded ? 'div' : 'main'

  return (
    <Root data-slot="overlay-root" className="nola-overlay-window">
      <section
        ref={cardRef}
        data-slot="caption-surface"
        data-scheme={scheme}
        data-locked={locked ? 'true' : 'false'}
        data-hover={hovered ? 'true' : 'false'}
        data-text-selected={locked && textSelected ? 'true' : 'false'}
        data-layout={config.layout}
        data-bilingual={config.showSource && config.showTranslation ? 'true' : 'false'}
        data-transparent={opacity <= 0 ? 'true' : 'false'}
        className="nola-caption-card"
        style={captionSurfaceStyle(config, opacity)}
        onPointerDownCapture={onPointerDownCapture}
      >
        <div ref={stageRef} className="nola-caption-stage">{children}</div>

        {/* Fade scrims: siblings of the stage, not a mask on the scroll container. */}
        <div className="nola-caption-scrim" data-edge="top" aria-hidden="true" />
        <div className="nola-caption-scrim" data-edge="bottom" aria-hidden="true" />

        {/*
         * Position · lock · pin │ appearance · minimize · close. The divider
         * splits changing how the window sits from changing whether it is
         * there at all.
         */}
        {!embedded && <div role="group" className="nola-caption-actions" aria-label={t('overlay.title')}>
          <GhostButton
            label={t('overlay.position')}
            active={config.mode === 'top'}
            onClick={onPosition}
            color={chrome}
          >
            <Monitor aria-hidden="true" />
          </GhostButton>
          <GhostButton
            label={locked ? t('overlay.unlock') : t('overlay.lock')}
            active={locked}
            onClick={onLock}
            color={chrome}
          >
            {locked ? <Lock aria-hidden="true" /> : <Unlock aria-hidden="true" />}
          </GhostButton>
          <GhostButton
            label={config.alwaysOnTop ? t('overlay.unpin') : t('overlay.pin')}
            active={config.alwaysOnTop}
            onClick={onPin}
            color={chrome}
          >
            {config.alwaysOnTop ? <Pin aria-hidden="true" /> : <PinOff aria-hidden="true" />}
          </GhostButton>

          <span className="nola-caption-divider" aria-hidden="true" />

          <GhostButton
            label={t('overlay.style')}
            onClick={onAppearance}
            color={chrome}
          >
            <SlidersHorizontal aria-hidden="true" />
          </GhostButton>
          <GhostButton
            label={t('overlay.minimize')}
            onClick={onMinimize}
            color={chrome}
          >
            <Minus aria-hidden="true" />
          </GhostButton>
          <GhostButton label={t('overlay.close')} onClick={onClose} color={chrome}>
            <X aria-hidden="true" />
          </GhostButton>
        </div>}

        {controls}
      </section>
    </Root>
  )
}

function GhostButton({
  label,
  onClick,
  color,
  children,
  active,
}: {
  label: string
  onClick?: () => void
  color: string
  /** No children makes this a text-only action. */
  children?: ReactNode
  /** An active action lights up in the accent colour; see `[data-active]` in `caption-card.css`. */
  active?: boolean
}) {
  /*
   * No inline colour when active: an inline style outranks any stylesheet rule
   * and would override the accent colour from `[data-active]`.
   */
  return (
    <Button
      variant="secondary"
      size={children ? 'icon' : 'sm'}
      onClick={onClick}
      tooltip={label} aria-label={label}
      aria-pressed={active}
      data-active={active ? 'true' : 'false'}
      className="nola-caption-action"
      style={active ? undefined : { color }}
    >
      {children ?? label}
    </Button>
  )
}
