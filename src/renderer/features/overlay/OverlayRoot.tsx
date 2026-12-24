import { useWordRules } from '../settings/word-rules/useWordRules'
import { sceneWordRules } from '../../../shared/word-rules'
import { useActiveRules } from '../settings/text-processing/text-processing-preview'
import { useDisplayLanguage } from '../workspace/display-language'
import { maskSubtitleTracks } from '../../../shared/subtitle-word-rules'
/**
 * Root of the caption window. `main.tsx` renders it for `?overlay=1`, outside
 * `AppShell`: this window is glass over someone else's screen, not a page of
 * the app.
 *
 * This file supplies semantics and state (`data-scheme`, `data-locked`,
 * `data-hover`, `data-transparent`); all geometry is in `caption-card.css`.
 *
 * Four rules that cannot be traded away:
 * 1. **Colour does not follow the app theme.** This window sits over video and
 *    meeting software, so it has to prove its own contrast. Switching the
 *    workspace to dark must not move it.
 * 2. **Scroll containers are always native `overflow-y: auto`.** A scroll
 *    container with `mask-image` becomes the containing block for
 *    `position: fixed` descendants, which displaces the popovers and menus.
 *    The fade scrims are absolutely positioned siblings instead of a mask.
 * 3. **Hover is tested with raw pointer coordinates**, not enter/leave: an
 *    unlocked card is a drag region, and its rounded corners let the pointer
 *    land on the wrapper, so both drop the synthetic events.
 * 4. **Captions are one continuous text stream, not a node per sentence.** The
 *    engine revises the same sentence repeatedly, so per-sentence nodes make the
 *    caption repeat itself, and enough of them overflow a fixed-height track.
 *    `CaptionTrack` owns collapsing and scrollback.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'

import { DEFAULT_SETTINGS, NO_TRANSLATION_LANGUAGE } from '@/bridge'
import { DEFAULT_MEETING_MODE } from '../../../shared/meeting-mode'
import { formatChineseCaption } from '@/chinese-script'
import { actions, getBridge, sessionStore, stores, useStore } from '@/store'
import { useI18n } from '@/i18n'
import { notifyError } from '@/components/primitives/notify'

import type { TrackLine } from './CaptionTrack'
import { OverlayControls } from './OverlayControls'
import { allocateCaptionLines } from './lineBudget'
import { OverlayCaptionTracks } from './OverlayCaptionTracks'
import { OverlayCaptionWindow } from './OverlayCaptionWindow'

export function OverlayRoot() {
  const { document: words } = useWordRules()
  const menuOpen = useStore(stores.settings, state => state.overlayMenuOpen)
  const { t } = useI18n()
  const overlay = useStore(stores.settings, (state) => state.settings?.overlay)
  const defaultSourceOnly = useStore(stores.settings, state => state.settings?.translation.targetLanguage === NO_TRANSLATION_LANGUAGE)
  const defaultSourceLanguage = useStore(stores.settings, state => state.settings?.recognition.sourceLanguage ?? DEFAULT_SETTINGS.recognition.sourceLanguage)
  const quick = useStore(sessionStore, (state) => state)
  const activeConfig = quick.status === 'running' || quick.status === 'paused' ? quick.liveConfig : undefined
  const sourceLanguage = activeConfig?.sourceLanguage ?? defaultSourceLanguage
  const sourceOnly = activeConfig ? !activeConfig.targetLanguages.length : defaultSourceOnly
  const meetingSettings = useStore(stores.settings, state => state.settings?.meetingMode) ?? DEFAULT_MEETING_MODE
  const meeting = quick.meeting
  const meetingActive = !!meeting && ['running', 'starting', 'stopping', 'unknown'].includes(meeting.state)
  const gameVoice = meetingActive && meeting.surface === 'game'
  const subtitleScenario = gameVoice ? 'game' : meetingActive ? 'meeting' : 'realtime'
  const wordRules = sceneWordRules(words, useActiveRules(gameVoice ? 'game:voice' : meetingActive ? 'meeting' : 'quick-interpret'))
  const captionsEnabled = meetingActive ? meeting.captionsEnabled !== false
    : !['running', 'paused', 'starting', 'stopping'].includes(quick.status) || quick.captionsEnabled !== false
  const captionScope = meeting?.captionScope ?? (gameVoice ? 'both' : meetingSettings.captionScope)
  const meetingRows = meeting?.segments?.filter(segment => captionScope === 'both' || segment.direction === captionScope) ?? []
  const session = meetingActive ? { ...quick, status: 'running' as const, sessionId: meeting.meetingId ?? null, segments: meetingRows, interim: null } : quick
  const labelOf = (segment: typeof meetingRows[number]) => {
    const speakers = [...new Set(meetingRows.filter(item => item.direction === segment.direction).map(item => item.speakerId).filter(Boolean))]
    return `${t(segment.direction === 'uplink' ? 'meeting.me' : 'meeting.remote')}${meetingSettings.showSpeaker && segment.speakerId ? ` · ${t('meeting.speaker', { number: segment.speakerNumber ?? speakers.indexOf(segment.speakerId) + 1 })}` : ''}`
  }
  const speakerOf = (segment: typeof meetingRows[number]) => {
    if (!gameVoice) return {}
    const speakerNumber = segment.direction === 'downlink' ? segment.speakerNumber : undefined
    return {
      speakerNumber,
      speakerLabel: speakerNumber ? t('meeting.speaker', { number: speakerNumber })
        : t(segment.direction === 'uplink' ? 'meeting.me' : 'meeting.unknownSpeaker'),
    }
  }
  const [hovered, setHovered] = useState(false)
  /*
   * Session state rather than a setting: locking exists to make this window behave like a burned-in
   * caption, and a lock the user has to clear by hand after every restart would outlive its reason.
   * The main process holds its own copy for the window flags, so the two are reconciled through
   * the bridge instead of through the settings file.
   */
  const [locked, setLocked] = useState(false)
  const [captionTextSelected, setCaptionTextSelected] = useState(false)
  const closeRequest = useRef(false)

  /*
   * 「−」 minimizes to the taskbar; 「✕」 hides this window and leaves the session running.
   *
   * Real minimizing has a hard prerequisite: the caption window must be
   * `skipTaskbar: false`, or a minimized window has no taskbar entry to bring
   * it back.
   *
   */
  const closeOverlay = async (): Promise<void> => {
    if (closeRequest.current) return
    closeRequest.current = true
    try {
      const bridge = getBridge()
      if (!bridge) throw new Error('Overlay bridge unavailable')
      await bridge.overlay.close()
    } catch (error) {
      console.error('[overlay] close failed', error)
      notifyError(t('overlay.closeFailed'), { cause: error })
    } finally {
      closeRequest.current = false
    }
  }

  const appearance = overlay ?? DEFAULT_SETTINGS.overlay
  const config = sourceOnly && !meetingActive ? { ...appearance, showSource: true, showTranslation: false } : appearance
  const opacity = clamp(config.backgroundOpacity, 0, 1)

  /*
   * Appearance is a request to the main window, not a local navigation: this
   * window owns no settings page, so the main window's route listener receives
   * the push and changes its own hash.
   *
   * This window has no settings-error notice of its own, so a failed request
   * has to say so here.
   */
  const openAppearanceSettings = (): void => {
    void window.nolaTranslator?.openAppearance('appearance').catch((error: unknown) => {
      notifyError(t('overlay.appearanceFailed'), { cause: error })
    })
  }

  useEffect(() => {
    const bridge = getBridge()
    if (!bridge) return
    return bridge.events.onOverlayLockChanged(setLocked)
  }, [])

  /*
   * The main process answers with the lock actually in force, so the button cannot settle on a
   * state the window flags disagree with; the same value also arrives on the broadcast.
   */
  const toggleLock = (): void => {
    const bridge = getBridge()
    if (!bridge) return
    void bridge.overlay.setLocked(!locked).then(setLocked, (error: unknown) => {
      console.warn('[overlay] lock failed', error)
      notifyError(t('overlay.lockFailed'), { cause: error })
    })
  }

  const active = session.status === 'running' || session.status === 'paused' || session.status === 'starting'
  const [displayLanguage] = useDisplayLanguage(meetingActive ? null : session.sessionId)
  const hasCaption = session.segments.length > 0 || session.interim !== null

  /* Source and translation tracks advance independently and retain per-segment revisions. */
  const current = session.interim ?? session.segments[session.segments.length - 1] ?? null
  const orderedSegments = [
    ...session.segments,
    ...(session.interim ? [session.interim] : []),
  ]
    .sort((left, right) => left.startedAtMs - right.startedAtMs)
  const sourceTrackLines = orderedSegments.flatMap((segment): TrackLine[] =>
    segment.sourceText ? [{ key: segment.segmentId, ...speakerOf(segment as typeof meetingRows[number]), text: `${meetingActive && !gameVoice ? `${labelOf(segment as typeof meetingRows[number])} · ` : ''}${formatChineseCaption(segment.sourceText, segment.sourceLanguage ?? sourceLanguage)}` }] : [])
  const translatedTrackLines = orderedSegments.map((segment): TrackLine => {
    const entry = segment.translations.find((item) => item.state !== 'failed' && item.text && (!displayLanguage || item.targetLanguage === displayLanguage))
    if (entry?.text) return { key: segment.segmentId, ...speakerOf(segment as typeof meetingRows[number]), text: `${meetingActive && !gameVoice ? `${labelOf(segment as typeof meetingRows[number])} · ` : ''}${entry.text}`, stableText: meetingActive ? undefined : entry.stableText }
    return { key: segment.segmentId, text: '' }
  })
  const originalOnly = !displayLanguage && !!current && current.translations.length === 0
  const effectiveTranslationTrackLines = originalOnly && !config.showSource ? sourceTrackLines : translatedTrackLines

  /*
   * Hover from raw coordinates rather than onMouseEnter/onMouseLeave: an
   * unlocked card is a `-webkit-app-region: drag`, and its rounded corners let
   * the pointer land on the wrapper, so both drop the synthetic events.
   */
  const cardRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!locked) {
      window.getSelection()?.removeAllRanges()
      setCaptionTextSelected(false)
      return
    }
    const updateSelection = (): void => {
      const card = cardRef.current
      const selection = window.getSelection()
      if (!card || !selection || selection.isCollapsed || selection.rangeCount === 0) {
        setCaptionTextSelected(false)
        return
      }
      setCaptionTextSelected(card.contains(selection.getRangeAt(0).commonAncestorContainer))
    }
    document.addEventListener('selectionchange', updateSelection)
    return () => document.removeEventListener('selectionchange', updateSelection)
  }, [locked])

  useEffect(() => {
    const card = cardRef.current
    if (!card) return
    const inside = (event: MouseEvent): boolean => {
      const rect = card.getBoundingClientRect()
      return (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      )
    }
    const onMove = (event: MouseEvent): void => setHovered(inside(event))
    const onLeave = (): void => setHovered(false)
    window.addEventListener('mousemove', onMove)
    document.addEventListener('mouseleave', onLeave)
    return () => {
      window.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseleave', onLeave)
    }
  }, [])

  /*
   * How many lines each track may show depends on the measured stage height.
   */
  const stageRef = useRef<HTMLDivElement>(null)
  const [stageBox, setStageBox] = useState({ height: 0, gap: 0 })
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const measure = () => {
      const style = window.getComputedStyle(stage)
      const padding = Number.parseFloat(style.paddingTop || '0') + Number.parseFloat(style.paddingBottom || '0')
      const height = Math.max(0, stage.clientHeight - padding)
      /*
       * The real gap, read from computed style instead of hardcoding `6`: the
       * value lives on `.nola-caption-stage` in `caption-card.css`, and an even
       * split is `share = (height - gap * (tracks - 1)) / tracks`, so a stale gap
       * miscounts a line and pushes a track out of view without any error.
       * Unparseable `rowGap` (`normal`, empty) falls back to 0 rather than NaN.
       */
      const gap = Number.parseFloat(style.rowGap || '0') || 0
      setStageBox(previous => previous.height === height && previous.gap === gap ? previous : { height, gap })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [hasCaption, config.showSource, config.showTranslation, config.fontSize, config.translationFontSize, config.lineHeight, config.translationLineHeight])

  /*
   * Bilingual splits the stage in half; monolingual gives the one track all of
   * it.
   *
   * `visible` is the setting, not whether text happens to exist right now. That
   * is what reserves the translation half up front: with translation on, the
   * track claims its half before the first word arrives. Splitting on the text
   * instead would make both tracks jump on every segment, and the source track
   * would grow abruptly when a translation times out or fails.
   */
  const [sourceLines, translationLines] = allocateCaptionLines(
    stageBox.height,
    [
      { visible: config.showSource, fontSize: config.fontSize, lineHeight: config.lineHeight },
      { visible: config.showTranslation, fontSize: config.translationFontSize, lineHeight: config.translationLineHeight },
    ],
    stageBox.gap,
  )

  /*
   * This window renders no settings-error notice, so a write that the main
   * process refused has to be reported here or the control silently reverts.
   */
  const patchOverlay = useCallback((patch: Partial<typeof DEFAULT_SETTINGS.overlay>) => {
    void actions.settings.updateSettings({ overlay: patch }).catch((error: unknown) => {
      notifyError(t('errors.settingsSaveFailed'), { cause: error })
    })
  }, [t])

  return (
    <OverlayCaptionWindow
      config={config}
      opacity={opacity}
      locked={locked}
      hovered={hovered || menuOpen}
      textSelected={captionTextSelected}
      cardRef={cardRef}
      stageRef={stageRef}
      onPointerDownCapture={() => {
        const selection = window.getSelection()
        const card = cardRef.current
        if (selection && !selection.isCollapsed && selection.rangeCount > 0
          && card?.contains(selection.getRangeAt(0).commonAncestorContainer)) {
          selection.removeAllRanges()
        }
      }}
      onPosition={() => patchOverlay({ mode: config.mode === 'top' ? 'bottom' : 'top' })}
      onLock={toggleLock}
      onPin={() => patchOverlay({ alwaysOnTop: !config.alwaysOnTop })}
      onAppearance={openAppearanceSettings}
      onMinimize={() => {
        const bridge = getBridge()
        if (!bridge) return
        void bridge.overlay.minimize().catch((error: unknown) => {
          notifyError(t('overlay.minimizeFailed'), { cause: error })
        })
      }}
      onClose={() => void closeOverlay()}
      controls={!meetingActive ? <OverlayControls active={active} locked={locked} /> : !locked ? <div className="nola-caption-controls"><Button variant="secondary" size="sm" onClick={() => void getBridge()?.meetingMode?.setPaused(!meeting?.paused).catch(error => notifyError(t(meeting?.paused ? 'notice.resume' : 'notice.pause'), { cause: error }))}>{t(meeting?.paused ? 'workspace.resume' : 'workspace.pause')}</Button></div> : null}
    >
      {!captionsEnabled ? null : hasCaption ? (
        <OverlayCaptionTracks
          key={`${session.sessionId ?? 'idle'}-${config.layout}`}
          layout={config.layout}
          source={config.showSource ? {
            lines: maskSubtitleTracks(wordRules, sourceTrackLines, sourceLanguage, subtitleScenario),
            maxLines: sourceLines,
          } : undefined}
          translation={config.showTranslation ? {
            lines: maskSubtitleTracks(wordRules, effectiveTranslationTrackLines, '*', subtitleScenario),
            maxLines: translationLines,
          } : undefined}
        />
      ) : (
        /* The idle state is two real tracks, not an absolutely positioned
         * layer, so it occupies the same place captions do and the display
         * settings split the stage the same way. Typography comes entirely
         * from `data-kind` plus the `--overlay-*` variables, so a font size
         * chosen in appearance settings applies here too.
         *
         * The second line sits in the translation track, so it is English — Chinese
         * prompt copy there reads as a translation failure. No `aria-live`:
         * the live region belongs to the real tracks, and this is not a
         * caption event. */
        <>
          {config.showSource ? (
            <div className="nola-caption-track pointer-events-none" data-kind="source" data-layout={config.layout}>
              <div className="nola-caption-track-flow">
                <p className="nola-caption-entry">{t('overlay.notStarted')}</p>
              </div>
            </div>
          ) : null}

          {config.showTranslation ? (
            <div className="nola-caption-translations">
              <div className="nola-caption-track pointer-events-none" data-kind="translation" data-layout={config.layout}>
                <div className="nola-caption-track-flow">
                  <p className="nola-caption-entry">{t('overlay.notStartedHint')}</p>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </OverlayCaptionWindow>
  )
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return max
  return Math.min(max, Math.max(min, value))
}

/**
 * Fixed palette plus opacity -> `rgba()`.
 *
 * `rgba()` rather than `color-mix`: they look the same, but jsdom reserialises
 * `color-mix` as an `rgb()` that drops the percentage, so a test cannot assert
 * the opacity. No blending is needed here anyway — only an alpha channel is
 * missing from a colour that is already fixed.
 */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace('#', '')
  const r = Number.parseInt(value.slice(0, 2), 16)
  const g = Number.parseInt(value.slice(2, 4), 16)
  const b = Number.parseInt(value.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1)})`
}
