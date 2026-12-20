import { useWordRules } from '../settings/word-rules/useWordRules'
import { sceneWordRules } from '../../../shared/word-rules'
import { useActiveRules } from '../settings/text-processing/text-processing-preview'
import { maskSubtitleTracks } from '../../../shared/subtitle-word-rules'
import { useEffect, useState, type CSSProperties } from 'react'
import { useI18n } from '@/i18n'
import { stores, useStore } from '@/store'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import type { GameSnapshot, GameTranslationBridge } from '../../../shared/game-translation'
import { CaptionTrack, type TrackLine } from '../overlay/CaptionTrack'

export function GameOverlay({ api, sessionId }: { api: Pick<GameTranslationBridge, 'snapshot' | 'onChanged'>; sessionId: string }) {
  const { t } = useI18n()
  const { document: words } = useWordRules()
  const [snapshot, setSnapshot] = useState<GameSnapshot>()
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const config = settings.overlay
  const scene = snapshot?.hookQueued !== undefined ? 'game:translation' : 'game:' + snapshot?.activeGameId
  const wordRules = sceneWordRules(words, useActiveRules(scene))
  useEffect(() => {
    let live = true, changed = false
    const accept = (value: GameSnapshot) => { if (live) setSnapshot(value.sessionId === sessionId && value.status === 'running' && (value.source === 'hook' || value.source === 'clipboard') ? value : undefined) }
    const unsubscribe = api.onChanged(value => { changed = true; accept(value) })
    void api.snapshot().then(value => { if (!changed) accept(value) }).catch(() => { if (live) setSnapshot(undefined) })
    return () => { live = false; unsubscribe() }
  }, [api, sessionId])
  const line = snapshot?.lines.at(-1)
  if (!line) return null
  const source = (config.showSource || line.status === 'error') ? line.text : ''
  const target = config.showTranslation && line.status === 'ready' ? line.translation : undefined
  if (!source && !target) return null
  return <main className="game-overlay" data-slot="game-overlay" aria-label={t('suite.gameTitle')}>
    <GameOverlayCaption config={config}
      source={source ? maskSubtitleTracks(wordRules, [{ key: line.id, text: source }], '*', 'game', snapshot?.activeGameId ?? undefined) : []}
      target={target ? maskSubtitleTracks(wordRules, [{ key: line.id, text: target }], '*', 'game', snapshot?.activeGameId ?? undefined) : []} />
  </main>
}

export function GameOverlayCaption({ config, source, target }: {
  config: typeof DEFAULT_SETTINGS.overlay
  source: readonly TrackLine[]
  target: readonly TrackLine[]
}) {
  const style = {
    '--overlay-background-color': config.backgroundColor,
    '--overlay-background-alpha': `${Math.round(config.backgroundOpacity * 100)}%`,
    '--overlay-source-color': config.sourceColor,
    '--overlay-translation-color': config.translationColor,
    '--overlay-font-size': `${config.fontSize}px`, '--overlay-font-weight': config.fontWeight, '--overlay-line-height': config.lineHeight,
    '--overlay-translation-font-size': `${config.translationFontSize}px`, '--overlay-translation-font-weight': config.translationFontWeight, '--overlay-translation-line-height': config.translationLineHeight,
  } as CSSProperties
  return <div className="game-overlay__caption" style={style}>
    {!!source.length && <CaptionTrack key={`source:${source[0].key}`} kind="source" lines={source} maxLines={3} layout="sentence" />}
    {!!target.length && <CaptionTrack key={`translation:${target[0].key}`} kind="translation" lines={target} maxLines={3} layout="sentence" />}
  </div>
}
