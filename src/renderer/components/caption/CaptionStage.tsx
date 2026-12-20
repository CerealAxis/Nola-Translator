import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, Pencil, UserRound } from 'lucide-react'
import { usePrefersReducedMotion } from '@/theme/motion-preferences'

import type { CaptionSegment, Translation } from '@/bridge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { CaptionTime, SpeakerPicker, SpeakerTag, type SpeakerAssignment, type SpeakerOption } from './CaptionTags'
import { Button } from '@/components/ui/button'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { getBridge } from '@/store'
import { useMeetingCopy } from '@/features/meeting/meeting-copy'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Message, MessageContent, MessageHeader } from '@/components/ui/message'
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem,
  MessageScrollerProvider, MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { useI18n } from '@/i18n'
import { translationErrorSummary } from '@/translation-status'
import type { SubtitleCopyMetadata } from '../../../shared/subtitle-word-rules'

import { CaptionLine } from './CaptionLine'
import { splitTranslationText, type TranslationTextParts } from './translationText'
import { useSubtitleCopy } from './useSubtitleCopy'

type CaptionMessage = CaptionSegment & SubtitleCopyMetadata & { direction?: 'uplink' | 'downlink' }
const RecordCorrection = lazy(() => import('@/features/records/RecordCorrection').then(module => ({ default: module.RecordCorrection })))

export interface CaptionStageProps {
  recordId?: string
  targetLanguage?: string
  onSeek?: (row: CaptionSegment) => void
  rowTools?: (row: CaptionMessage) => ReactNode
  untimed?: boolean
  speakers: ReadonlyMap<string, SpeakerOption>
  onAssign: (edit: SpeakerAssignment) => void
  sides?: [string, string]
  segments: readonly CaptionMessage[]
  interim?: CaptionMessage | null
  sourceOnly?: boolean
  live?: boolean
  followOutput?: boolean
  activeSegmentId?: string
  paused?: boolean
  emptyState?: ReactNode
  showSpeaker?: boolean
}

function usableTranslation(segment: CaptionSegment): (Translation & SubtitleCopyMetadata) | undefined {
  return segment.translations.find(item => item.state !== 'failed' && item.text)
}

export function translationOf(segment: CaptionSegment): string {
  return usableTranslation(segment)?.text ?? ''
}

export function translationPartsOf(segment: CaptionSegment): TranslationTextParts | null {
  const entry = usableTranslation(segment)
  return entry?.text ? splitTranslationText(entry.text, entry.stableText) : null
}

export function translationTextOf(segment: CaptionSegment, translate: (segment: CaptionSegment) => string): string {
  return translationOf(segment) || translate(segment)
}

function captionTime(startedAtMs: number): string {
  const seconds = Math.max(0, Math.floor(startedAtMs / 1000))
  const pair = (number: number) => String(number).padStart(2, '0')
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return hours ? `${hours}:${pair(minutes)}:${pair(seconds % 60)}` : `${pair(minutes)}:${pair(seconds % 60)}`
}

export function CaptionSpeakerAvatar({ number, label, hidden = false }: { number?: number; label?: string; hidden?: boolean }) {
  return <Avatar
    className="nola-caption-message-avatar"
    role={hidden ? undefined : 'img'}
    aria-label={label}
    aria-hidden={hidden}
    data-speaker-tone={number ? (number - 1) % 5 + 1 : undefined}
  >
    <AvatarFallback className="nola-caption-message-avatar-fallback" aria-hidden="true">
      {number ?? <UserRound />}
    </AvatarFallback>
  </Avatar>
}

export function CaptionStage({
  onSeek, rowTools, sides, recordId, targetLanguage, untimed, speakers, onAssign,
  segments, interim, sourceOnly = false, live = true, followOutput = live, activeSegmentId, paused = false, emptyState, showSpeaker = true,
}: CaptionStageProps) {
  const { t } = useI18n()
  const copy = useMeetingCopy()
  const reduceMotion = usePrefersReducedMotion()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [selecting, setSelecting] = useState(false)
  const [selectedId, setSelectedId] = useState<string>()
  const [edit, setEdit] = useState<{ id: string; target: string; row: CaptionSegment; rows: CaptionSegment[]; term: string }>()

  async function correct(segment: CaptionMessage) {
    if (!recordId) return
    const term = document.getSelection()?.toString().trim() ?? ''
    try {
      const rows = await getBridge()?.meetings.read(recordId)
      const row = rows?.find(item => item.segmentId === segment.segmentId)
      if (!rows || !row) throw new Error('MEETING_LINE_UNAVAILABLE')
      setEdit({ id: recordId, term, row, rows, target: targetLanguage || usableTranslation(segment)?.targetLanguage || '' })
    } catch (cause) { notifyError(t('errors.meetingsLoadFailed'), { cause }) }
  }

  useEffect(() => {
    const updateSelection = () => {
      const selection = document.getSelection()
      const inside = !!selection && !selection.isCollapsed && !!scrollRef.current?.contains(selection.anchorNode)
      setSelecting(inside)
      const line = (node: Node | null) => node?.parentElement?.closest('[data-segment-id]')
      const anchor = inside ? line(selection.anchorNode) : null
      setSelectedId(inside && anchor && anchor === line(selection.focusNode) ? anchor.getAttribute('data-segment-id') ?? undefined : undefined)
    }
    document.addEventListener('selectionchange', updateSelection)
    return () => document.removeEventListener('selectionchange', updateSelection)
  }, [])

  const entries = [...segments]
  if (interim) {
    const index = entries.findIndex(segment => segment.segmentId === interim.segmentId)
    if (index < 0) entries.push(interim)
    else if (entries[index].revision < interim.revision) entries[index] = interim
  }

  useSubtitleCopy(scrollRef, entries.some(segment => !!segment.subtitleSourceCopy || !!usableTranslation(segment)?.subtitleCopy))

  const rows = entries.map(segment => {
    const translation = sourceOnly ? '' : translationTextOf(segment, row => translationErrorSummary(t, row))
    return { segment, translation, source: segment.sourceText }
  }).filter(row => row.source || row.translation)
  const bilingual = !sourceOnly && (live || rows.some(row => row.translation))

  return (
    <div className="nola-caption-stage">
      {paused && rows.length > 0 ? <div className="nola-workspace-paused" role="status">
        <Badge variant="warning">{t('workspace.paused')}</Badge>
      </div> : null}
      {rows.length ? (
        <MessageScrollerProvider autoScroll={followOutput && !paused && !selecting} defaultScrollPosition={followOutput ? 'end' : 'start'}>
          <MessageScroller>
            <MessageScrollerViewport ref={scrollRef} className="nola-caption-scroll" aria-label={t('meeting.conversation')}>
              <MessageScrollerContent className="nola-caption-messages" role="list" aria-live="off">
                {rows.map(({ segment, translation, source }) => {
                  const self = segment.direction === 'uplink'
                  const side = segment.direction && sides ? sides[self ? 0 : 1] : self ? t('meeting.me') : ''
                  const target = usableTranslation(segment)
                  const parts = translationPartsOf(segment)
                  return (
                    <MessageScrollerItem
                      key={segment.segmentId}
                      messageId={segment.segmentId}
                      role="listitem"
                      className={live ? 'nola-caption-enter' : undefined}
                    >
                      <Message>
                        <Bubble variant="outline" className="w-full">
                          <BubbleContent data-segment-id={segment.segmentId} data-current={segment.segmentId === activeSegmentId ? 'true' : undefined}>
                            <MessageHeader className="flex flex-wrap items-center gap-1">
                              {showSpeaker ? <SpeakerPicker row={segment} speakers={speakers} onAssign={onAssign} /> : side && <SpeakerTag name={side} />}
                              {!untimed && <CaptionTime ms={segment.startedAtMs} time={captionTime(segment.startedAtMs)}
                                onSeek={onSeek && segment.captureTimed ? () => onSeek(segment) : undefined} />}
                              {rowTools?.(segment)}
                              {live && recordId && segment.isFinal && selectedId === segment.segmentId &&
                                <Button variant="secondary" size="icon-xs" aria-label={copy('correct')} tooltip={copy('correct')}
                                  onMouseDown={event => event.preventDefault()} onClick={() => void correct(segment)}><Pencil /></Button>}
                            </MessageHeader>
                            <MessageContent data-bilingual={bilingual}
                              onClick={onSeek && segment.captureTimed ? () => {
                                if (!document.getSelection()?.toString()) onSeek(segment)
                              } : undefined}
                              className={onSeek && segment.captureTimed ? 'cursor-pointer' : undefined}>
                              {source ? <CaptionLine
                                appearance="message"
                                kind="source"
                                text={source}
                                interim={live && !segment.isFinal}
                                copySpans={segment.subtitleSourceCopy}
                                data-testid={`caption-source-${segment.segmentId}`}
                              /> : null}
                              {translation ? <CaptionLine
                                appearance="message"
                                kind="translation"
                                text={translation}
                                tail={parts?.tail}
                                interim={live && target?.state === 'pending' && parts?.confirmed === undefined}
                                copySpans={target?.subtitleCopy}
                                data-testid={`caption-target-${segment.segmentId}`}
                              /> : null}
                            </MessageContent>
                          </BubbleContent>
                        </Bubble>
                      </Message>
                    </MessageScrollerItem>
                  )
                })}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            {live ? <MessageScrollerButton behavior={reduceMotion ? 'instant' : 'smooth'} onClick={() => scrollRef.current?.focus({ preventScroll: true })}>
              <ArrowDown data-icon="inline-start" aria-hidden="true" />{t('meeting.latest')}
            </MessageScrollerButton> : null}
          </MessageScroller>
        </MessageScrollerProvider>
      ) : emptyState}
      {edit && recordId === edit.id && <Suspense fallback={null}>
        <RecordCorrection {...edit} speaker={false} close={() => setEdit(undefined)} onSave={async change => {
          const api = getBridge()?.meetings
          if (!api?.edit) throw new Error('MEETING_UNAVAILABLE')
          await api.edit(edit.id, change)
          notifySuccess(copy('recordUpdated'))
        }} />
      </Suspense>}
    </div>
  )
}
