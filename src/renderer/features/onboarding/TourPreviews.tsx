import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AssistantRuntimeProvider, ThreadPrimitive, useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react'
import { Check, Clapperboard, FileAudio, FolderOpen, MousePointer2 } from 'lucide-react'
import { Composer, ComposerBar, ComposerSend, ComposerToolbar } from '@/components/assistant-ui/native/composer'
import { CaptionStage } from '@/components/caption/CaptionStage'
import { useSpeakerList } from '@/components/caption/CaptionTags'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { Progress } from '@/components/ui/progress'
import { useI18n } from '@/i18n'
import captionBackdrop from '@/assets/home-poster.png'
import { normalizeLanguage } from '../../../shared/languages'
import type { ComicPage, ComicRegion } from '../../../shared/comic'
import { screenConfigSchema } from '../../../shared/screen-translation'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { defaultVideoOptions } from '../../../shared/video-translation'
import { ComicBubbleCanvas } from '../comic/ComicBubbleCanvas'
import { DocumentReader } from '../document/DocumentReader'
import { GameOfflineRow, GameOfflineTable } from '../game/GameOfflineEditor'
import { DemoScene, dialogueArea } from '../game/demo/DemoScene'
import { sampleLanguages, sampleLine, type SampleLanguage } from '../game/demo/session'
import { offlineText } from '../game/offline-text'
import { FaceConversationView, type FaceConversationSide } from '../meeting/FaceConversationView'
import type { TrackLine } from '../overlay/CaptionTrack'
import { OverlayCaptionTracks } from '../overlay/OverlayCaptionTracks'
import { OverlayCaptionWindow } from '../overlay/OverlayCaptionWindow'
import { RecordingSource } from '../records/RecordingSource'
import { HarborScene } from '../screen/HarborScene'
import { ScreenOverlay, ScreenRegionHighlights } from '../screen/ScreenWindowRoot'
import { VideoCaptionFrame } from '../video/VideoCaptionFrame'
import { VideoCanvas } from '../video/VideoCanvas'
import { NativeThreadMessages } from '../workbench/NativeAgentSurface'
import { liveTranscript, recordingFollowup, revisedGameTranslation, transcript, workbenchExample } from './tour-examples'
import comicSample from './comic-sample.webp'
import videoSample from './video-sample.mp4'
import '../document/document.css'
import '../video/video.css'

export type TourPhase = 0 | 1 | 2
type PreviewProps = { phase: TourPhase; elapsed: number }
const noop = () => {}
const convertMessage = (message: ThreadMessageLike) => message
const dialogueSelection = [dialogueArea]
const wordSegmenter = typeof Intl.Segmenter === 'undefined' ? null : new Intl.Segmenter(undefined, { granularity: 'word' })

function revealedText(text: string, progress: number) {
  if (progress >= 1) return text
  if (progress <= 0) return ''
  const words = wordSegmenter ? Array.from(wordSegmenter.segment(text), part => part.segment) : Array.from(text)
  return words.slice(0, Math.ceil(words.length * progress)).join('').trimEnd()
}

function progressAt(elapsed: number, start: number, duration: number) {
  return Math.max(0, Math.min(1, (elapsed - start) / duration))
}

function useSpeech() {
  const { language } = useI18n()
  const source = language === 'en' ? 'zh-CN' : 'en'
  return { from: normalizeLanguage(source), to: normalizeLanguage(language), originals: transcript[source], translations: transcript[language] }
}

export function WorkbenchPreview({ phase, elapsed }: PreviewProps) {
  const { language, t } = useI18n()
  const sample = workbenchExample[language]
  const plan = phase === 1 ? revealedText(sample.plan, progressAt(elapsed, 180, 3650)) : sample.plan
  const answerProgress = phase === 2 ? progressAt(elapsed, 380, 5700) : 0
  const answer = revealedText(sample.reply, answerProgress)
  const streaming = phase === 1 && (elapsed < 4470 || elapsed === Infinity) || answerProgress > 0 && answerProgress < 1
  const messages: ThreadMessageLike[] = phase === 0 ? [] : [
    { id: 'example-prompt', role: 'user', content: sample.prompt },
    { id: 'example-reply', role: 'assistant', content: [
      ...(plan ? [{ type: 'reasoning' as const, text: plan }] : []),
      ...(answer ? [{ type: 'text' as const, text: answer }] : []),
    ],
      status: streaming ? { type: 'running' } : { type: 'complete', reason: 'stop' } },
  ]
  const runtime = useExternalStoreRuntime({ messages, convertMessage, onNew: async () => {}, isRunning: streaming })
  return <AssistantRuntimeProvider runtime={runtime}>
    <ThreadPrimitive.Root className="native-agent-app nola-tour__thread" data-phase={phase}>
      {phase > 0 && <ThreadPrimitive.Viewport className="nola-tour__thread-messages" data-tour-enter autoScroll={false}
        scrollToBottomOnInitialize={false} scrollToBottomOnRunStart={false} scrollToBottomOnThreadSwitch={false}>
        <NativeThreadMessages />
      </ThreadPrimitive.Viewport>}
      {phase === 0 && <Composer className="max-w-none"><ComposerBar>
        <textarea data-slot="composer-input" className="aui-composer-input w-full resize-none bg-transparent px-3 py-2 type-body outline-none"
          aria-label={t('workbench.sendMessage')} value={revealedText(sample.prompt, progressAt(elapsed, 80, 1900))} rows={2} readOnly />
        <ComposerToolbar className="justify-end">
          <ComposerSend aria-label={t('workbench.sendMessage')} className="aui-composer-send" streaming={false} idle={false} />
        </ComposerToolbar>
      </ComposerBar></Composer>}
    </ThreadPrimitive.Root>
  </AssistantRuntimeProvider>
}

const demoCaptionWindow = { ...DEFAULT_SETTINGS.overlay, layout: 'sentence' } as const
function captionLines(texts: readonly string[], phase: TourPhase, progress: number, translated = false): TrackLine[] {
  return texts.slice(0, phase + 1).map((text, index) => {
    const visible = index === phase ? progress : 1
    return { key: String(index), text: revealedText(text, visible),
      stableText: translated ? revealedText(text, visible >= 1 ? 1 : visible - .05) : undefined }
  })
}

export function RealtimePreview({ phase, elapsed }: PreviewProps) {
  const { language } = useI18n()
  const originals = liveTranscript[language === 'en' ? 'zh-CN' : 'en']
  const translations = liveTranscript[language]
  const progress = progressAt(elapsed, 160, 2700)
  return <div className="nola-tour__subtitle-backdrop" style={{ backgroundImage: 'url(' + captionBackdrop + ')' }}>
    <OverlayCaptionWindow embedded config={demoCaptionWindow} opacity={demoCaptionWindow.backgroundOpacity} locked>
      <OverlayCaptionTracks layout={demoCaptionWindow.layout}
        source={{ lines: captionLines(originals, phase, progress), maxLines: 6 }}
        translation={{ lines: captionLines(translations, phase, progress, true), maxLines: 6 }} />
    </OverlayCaptionWindow>
  </div>
}

export function MeetingPreview({ phase, elapsed }: PreviewProps) {
  const { t } = useI18n()
  const { from, to, originals, translations } = useSpeech()
  const incoming = phase === 1 ? revealedText(originals[0], progressAt(elapsed, 320, 2100)) : originals[0]
  const outgoing = phase === 2 ? revealedText(translations[1], progressAt(elapsed, 2820, 1550)) : ''
  const rows: React.ComponentProps<typeof FaceConversationView>['rows'] = phase === 0 ? [] : [
    { direction: 'downlink', source: incoming, target: phase === 2 ? revealedText(translations[0], progressAt(elapsed, 330, 1220)) : '' },
    ...(outgoing ? [{ direction: 'uplink' as const, source: outgoing, target: revealedText(originals[1], progressAt(elapsed, 4600, 1200)) }] : []),
  ]
  const active: FaceConversationSide | undefined = phase === 1 && elapsed >= 320 && elapsed < 2450 ? 'downlink'
    : phase === 2 && elapsed >= 2820 && elapsed < 4350 ? 'uplink' : undefined
  const listening: FaceConversationSide | undefined = phase !== 2 ? undefined
    : elapsed >= 1330 && elapsed < 2630 ? 'uplink' : elapsed >= 5370 && elapsed < 6280 ? 'downlink' : undefined
  return <div className="nola-tour__meeting" data-phase={phase}>
    <div className="nola-tour__meeting-session">
      <FaceConversationView preview localLanguage={to} remoteLanguage={from} rows={rows} active={active} listening={listening}
        busy={phase === 1 && elapsed >= 2450 && elapsed !== Infinity} speak={noop} release={noop} />
      <div className="nola-tour__meeting-language" aria-hidden={phase !== 0}>
        <LanguageDirectionSelect source={to} target={from} sourceCodes={[to]} targetCodes={[from]}
          sourceLabel={t('meeting.localLanguage')} targetLabel={t('meeting.remoteLanguage')}
          onSourceChange={noop} onTargetChange={noop} />
      </div>
    </div>
  </div>
}

const screenRegion = { id: '3cf52ff4-2934-4418-8b13-154494942ee7', x: 129 / 460, y: 62 / 208, width: 139 / 460, height: 46 / 208 }
const sign = { x: 135 / 460, y: 68 / 208, width: 127 / 460, height: 35 / 208 }
// A single-colour cleanup patch replaces the source lettering on the illustrated sign.
const signBackground = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4/uY8AAWQArP/szaSAAAAAElFTkSuQmCC'

export function ScreenPreview({ phase, elapsed }: PreviewProps) {
  const { language, t } = useI18n()
  const snapshot = useMemo<React.ComponentProps<typeof ScreenOverlay>['snapshot']>(() => ({
    status: phase === 2 ? 'running' : 'ready',
    config: screenConfigSchema.parse({ captureMode: 'regions', regions: [screenRegion], targetLanguage: normalizeLanguage(language) }),
    sessionId: '', epoch: 0, frames: phase, ocrMs: 0, translationMs: 0, shortcutError: false,
    blocks: phase === 2 ? [{ ...sign, id: 'harbor-sign', regionId: screenRegion.id, lineHeight: 15 / 208,
      revision: 1, angle: 0, status: 'ready', text: 'TIDEGLASS FERRY TERMINAL',
      patches: [{ ...sign, image: signBackground }], ink: '#294e57',
      translation: t('screen.sceneHarbor') + '\n' + t('screen.sceneTerminal') }] : [],
  }), [language, phase, t])
  const showingSelection = phase === 1 || phase === 2 && elapsed < 420
  return <div className="nola-tour__screen" data-phase={phase}>
    <HarborScene sourceOnly />
    {showingSelection && <div className="nola-tour__capture-region" data-complete={phase === 2 || undefined}>
      <ScreenRegionHighlights regions={[screenRegion]} />
      {phase === 1 && <><span className="nola-tour__scan" style={{ left: '28%', top: '30%', width: '30%', height: '22%' }} />
        <MousePointer2 className="nola-tour__capture-pointer" /></>}
    </div>}
    <ScreenOverlay embedded snapshot={snapshot} />
  </div>
}

export function VideoPreview({ phase, elapsed }: PreviewProps) {
  const { t } = useI18n()
  const speech = useSpeech()
  const video = useRef<HTMLVideoElement>(null)
  const [height, setHeight] = useState(0)
  const [time, setTime] = useState(0)
  const reduced = elapsed === Infinity
  const playing = phase === 2 && elapsed >= 360 && !reduced
  const adding = phase === 1 && elapsed < 1050
  const finishing = phase === 1 && elapsed >= 3460
  const processing = t(phase === 1 && elapsed < 2250 ? 'videoTranslation.asr' : 'videoTranslation.mt')
  useLayoutEffect(() => {
    const node = video.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const node = video.current
    if (!node) return
    if (playing) {
      node.currentTime = 0
      void node.play().catch(() => {})
    } else {
      node.pause()
      setTime(0)
    }
    return () => node.pause()
  }, [playing])
  const index = reduced ? 0 : !playing || time < .2 ? -1 : Math.min(2, Math.floor(time / 2))
  return <div className="nola-tour__video" data-phase={phase}>
    <VideoCanvas dragging={adding} loaded={phase === 2 || phase === 1 && !adding}>
      {adding && <div className="nola-tour__drag-file type-body">
        <Clapperboard size={18} />Harbor.mp4<MousePointer2 className="nola-tour__drag-pointer" />
      </div>}
      {phase === 1 && !adding && <div className="nola-tour__file-progress" data-tour-enter data-finishing={finishing || undefined}>
        <ContentProgress label={processing} />
        <Progress value={Math.round(progressAt(elapsed, 1050, 2390) * 100)} aria-label={processing} />
      </div>}
      <video ref={video} src={videoSample} muted playsInline preload="auto" aria-label="Harbor.mp4"
        onTimeUpdate={event => setTime(event.currentTarget.currentTime)} />
      {phase === 2 && <>
        {elapsed >= 320 && elapsed < 2520 && <div className="nola-tour__video-ready type-small" data-tour-enter><Check size={16} />{t('videoTranslation.done')}</div>}
        {height > 0 && index >= 0 && <VideoCaptionFrame key={index} frame={{ width: '100%', height, inset: 0 }}
          options={{ ...defaultVideoOptions, opacity: 68 }}
          cue={{ source: speech.originals[index], target: speech.translations[index] }} />}
        {!reduced && <Progress className="nola-tour__video-playhead" value={Math.min(100, time / 6 * 100)} aria-label={t('onboarding.progress')} />}
      </>}
    </VideoCanvas>
  </div>
}

export function RecordingPreview({ phase, elapsed }: PreviewProps) {
  const { t, language } = useI18n()
  const lines = [...liveTranscript[language], ...recordingFollowup[language]]
  const segments = lines.slice(0, 1 + Math.floor(elapsed / 1950)).map((line, index) => ({
    segmentId: String(index + 1), revision: 1, startedAtMs: index * 6100,
    sourceLanguage: normalizeLanguage(language), sourceText: line, isFinal: true, translations: [],
    speakerId: index % 2 ? 'speaker-b' : 'speaker-a', speakerNumber: index % 2 ? 2 : 1,
  }))
  const { speakers } = useSpeakerList(segments)
  const dropping = phase === 0 && elapsed >= 280 && elapsed < 1680
  const processing = t('onboarding.tour.recording.action')
  return <div className="nola-tour__recording" data-phase={phase}>
    {phase !== 2 ? <RecordingSource name={phase === 1 || phase === 0 && elapsed >= 1680 ? 'Meeting.wav' : undefined}
      progress={phase === 1 && <div className="nola-tour__file-progress nola-tour__record-progress" data-tour-enter>
        <ContentProgress label={processing} />
        <span className="type-small"><FileAudio size={16} />Meeting.wav</span>
        <Progress value={Math.round(progressAt(elapsed, 130, 3000) * 100)} aria-label={processing} />
      </div>} dragging={dropping} onSelect={noop}>
      {dropping && <div className="nola-tour__drag-file type-body"><FileAudio size={18} />Meeting.wav<MousePointer2 className="nola-tour__drag-pointer" /></div>}
    </RecordingSource> : <Card className="nola-tour__record" data-tour-enter>
      <CaptionStage live={false} followOutput={elapsed !== Infinity} segments={segments} sourceOnly speakers={speakers} onAssign={noop} />
    </Card>}
  </div>
}

export function DocumentPreview({ phase, elapsed }: PreviewProps) {
  const example = useSpeech()
  const text = revealedText(example.translations.join('\n\n'), progressAt(elapsed, 140, 3100))
  return <DocumentReader hideToolbar format="txt" chunks={[example.originals.join('\n\n')]}
    exportFormat="TXT" translations={phase === 2 && text ? { 0: text } : {}}
    page={0} busy={phase === 1 || phase === 2 && !text} canExport={false} onPageChange={noop} onEdit={noop} onExport={noop} />
}


const comicBubble: ComicRegion = {
  id: '4f8199be-b52d-49c2-b8ae-1f4cc7f66a78', x: 100, y: 122, width: 260, height: 78,
  sourceText: '金曜にね！', targetText: null, confidence: .99, locked: false, ignored: false, qa: [],
  style: { fontSize: 35, direction: 'horizontal', color: '#222222', align: 'center', blockAlign: 'center' },
}

export function ComicPreview({ phase, elapsed }: PreviewProps) {
  const { language, t } = useI18n()
  const sourceLanguage = language === 'ja' ? 'en' : 'ja'
  const sourceText = sourceLanguage === 'en' ? 'See you Friday!' : comicBubble.sourceText
  const page: ComicPage = { id: 'comic-sample', chapterId: 'sample', name: '01.webp', width: 900, height: 600,
    regions: [{ ...comicBubble, sourceText, targetText: phase === 2 && elapsed >= 220
      ? revealedText(t('onboarding.friday'), progressAt(elapsed, 220, 1150)) || sourceText : sourceText }],
    status: phase === 0 ? 'imported' : phase === 1 ? 'recognized' : 'translated', hasClean: false, hasRendered: false }
  return <div className="nola-tour__comic" data-phase={phase}>
    <ComicBubbleCanvas projectId="onboarding" page={page} imageSrc={comicSample} editable language={phase === 2 ? normalizeLanguage(language) : sourceLanguage}
      selected={phase === 1 ? [comicBubble.id] : []} onSelect={noop} onRegion={noop} onMask={noop} />
  </div>
}

function useGameSample() {
  const { language } = useI18n()
  const local = normalizeLanguage(language) as SampleLanguage
  const to = sampleLanguages.includes(local) ? local : 'en'
  const from = to === 'ja' ? 'en' : 'ja'
  return { to, lines: Array.from({ length: 3 }, (_, index) => sampleLine(index, from, to)) }
}

export function GamePreview({ phase, elapsed }: PreviewProps) {
  const { to, lines } = useGameSample()
  const dialogue = phase === 2 && elapsed >= 2700 ? lines[1] : lines[0]
  const translation = revealedText(dialogue.translation, progressAt(elapsed, phase === 2 && elapsed >= 2700 ? 2700 : 330, 1250))
  return <div className="nola-tour__game" data-phase={phase}>
    <DemoScene simplified source={phase === 0 ? 'ocr' : 'hook'} savedRegions={dialogueSelection}
      active={phase > 0} paused line={phase === 0 ? { original: '', translation: '' } : { ...dialogue, translation }}
      dialogue={dialogue} showOriginal={false} showTranslation={phase === 1} embedded={phase === 2} embeddedLine={translation}
      targetLanguage={to} fontSize={18} captureRequest={null} onAdvance={noop} onCapture={noop} />
  </div>
}

export function OfflineGamePreview({ phase, elapsed }: PreviewProps) {
  const { language, t } = useI18n()
  const { to, lines } = useGameSample()
  const revised = { ...lines[1], translation: revisedGameTranslation[to] }
  const l = offlineText(language)
  if (phase === 0) return <div className="video-canvas nola-tour__offline-import" data-loaded="false"
    data-dragging={elapsed >= 1050 && elapsed < 1750} data-tour-enter>
    <EmptyState icon={FolderOpen} label={l('drop')}>
      <Button variant="secondary"><FolderOpen data-icon="inline-start" />{l('folder')}</Button>
    </EmptyState>
    {elapsed >= 620 && elapsed !== Infinity && <div className="nola-tour__drag-file type-body">
      <FolderOpen size={18} />Lantern Letters
      {elapsed < 1750 ? <MousePointer2 className="nola-tour__drag-pointer" /> : <Check size={16} className="text-primary" />}
    </div>}
  </div>
  if (phase === 2) return <div className="nola-tour__game" data-tour-enter>
    <DemoScene simplified source="hook" gameName={'Lantern Letters · ' + t('onboarding.patched')}
      active paused line={revised} dialogue={revised} showOriginal={false} showTranslation={false} embedded
      embeddedLine={revised.translation}
      targetLanguage={to} fontSize={18} captureRequest={null} onAdvance={noop} onCapture={noop} />
  </div>
  const saved = elapsed >= 3200
  const editing = elapsed >= 1050 && !saved
  const draft = elapsed < 1900 ? lines[1].translation : revised.translation
  return <Card className="nola-tour__offline" data-tour-enter data-saving={editing && elapsed >= 2750 || undefined}>
    <div className="game-offline-rows"><GameOfflineTable total={lines.length} rowCount={lines.length}>
      {lines.map(({ original, translation }, index) => <GameOfflineRow key={original} index={index} rowIndex={index + 2}
        source={original} value={index === 1 && saved ? revised.translation : translation} locked
        draft={index === 1 && editing ? draft : undefined}
        onEdit={noop} onDraft={noop} onSave={noop} onCancel={noop} onTranslate={noop} />)}
    </GameOfflineTable></div>
  </Card>
}
