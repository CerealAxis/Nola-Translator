import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, UserRound } from 'lucide-react'
import { useReducedMotion } from 'motion/react'

import type { CaptionSegment, Translation } from '@/bridge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Message, MessageContent, MessageHeader } from '@/components/ui/message'
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem,
  MessageScrollerProvider, MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { useI18n } from '@/i18n'
import { stores, useStore } from '@/store'
import { translationErrorSummary } from '@/translation-status'
import type { SubtitleCopyMetadata } from '../../../shared/subtitle-word-rules'

import { CaptionLine } from './CaptionLine'
import { splitTranslationText, type TranslationTextParts } from './translationText'
import { useSubtitleCopy } from './useSubtitleCopy'

type CaptionMessage = CaptionSegment & SubtitleCopyMetadata & { direction?: 'uplink' | 'downlink' }

export interface CaptionStageProps {
  segments: readonly CaptionMessage[]
  interim?: CaptionMessage | null
  sourceOnly?: boolean
  live?: boolean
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

function speakerKeyOf(segment: CaptionMessage): string | undefined {
  return segment.speakerId ? `${segment.direction ?? ''}:${segment.speakerId}` : undefined
}

export function CaptionStage({
  segments, interim, sourceOnly = false, live = true, activeSegmentId, paused = false, emptyState, showSpeaker = false,
}: CaptionStageProps) {
  const { t } = useI18n()
  const reduceSystemMotion = useReducedMotion()
  const reduceAppMotion = useStore(stores.settings, state => state.settings?.appearance.reduceMotion ?? false)
  const reduceMotion = reduceSystemMotion || reduceAppMotion
  const scrollRef = useRef<HTMLDivElement>(null)
  const [selecting, setSelecting] = useState(false)

  useEffect(() => {
    const updateSelection = () => {
      const selection = document.getSelection()
      setSelecting(!!selection && !selection.isCollapsed && !!scrollRef.current?.contains(selection.anchorNode))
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

  const speakers = new Map<string, number>()
  const knownNumbers = new Set<number>()
  if (showSpeaker) for (const segment of entries) {
    if (!segment.speakerNumber) continue
    knownNumbers.add(segment.speakerNumber)
    const key = speakerKeyOf(segment)
    if (key) speakers.set(key, segment.speakerNumber)
  }
  let nextLegacyNumber = 1
  const rows = entries.map(segment => {
    const speakerKey = speakerKeyOf(segment)
    let speakerNumber = showSpeaker ? segment.speakerNumber : undefined
    if (showSpeaker && speakerKey && !speakerNumber) {
      if (!speakers.has(speakerKey)) {
        while (knownNumbers.has(nextLegacyNumber)) nextLegacyNumber += 1
        speakers.set(speakerKey, nextLegacyNumber++)
      }
      speakerNumber = speakers.get(speakerKey)
    }
    const translation = sourceOnly ? '' : translationTextOf(segment, row => translationErrorSummary(t, row))
    return { segment, speakerNumber, translation, source: segment.sourceText }
  }).filter(row => row.source || row.translation)
  const bilingual = !sourceOnly && (live || rows.some(row => row.translation))

  return (
    <div className="nola-caption-stage">
      {paused ? <div className="nola-workspace-paused" role="status">
        <Badge variant="warning">{t('workspace.paused')}</Badge>
      </div> : null}
      {rows.length ? (
        <MessageScrollerProvider autoScroll={live && !paused && !selecting} defaultScrollPosition={live ? 'end' : 'start'}>
          <MessageScroller>
            {bilingual ? <div className="nola-caption-headings nola-scrollbar type-muted" aria-hidden="true">
              <div><span>{t('records.detailSource')}</span><span>{t('records.detailTranslation')}</span></div>
            </div> : null}
            <MessageScrollerViewport ref={scrollRef} className="nola-caption-scroll" aria-label={t('meeting.conversation')}>
              <MessageScrollerContent className="nola-caption-messages" role="list" aria-live="off">
                {rows.map(({ segment, speakerNumber, translation, source }) => {
                  const self = segment.direction === 'uplink'
                  const speaker = speakerNumber ? t('meeting.speaker', { number: speakerNumber }) : undefined
                  const label = speaker
                    ? self ? `${t('meeting.me')} · ${speaker}` : speaker
                    : t('meeting.unknownSpeaker')
                  const tone = speakerNumber ? (speakerNumber - 1) % 5 + 1 : undefined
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
                            <MessageHeader>
                              <Avatar
                                className="nola-caption-message-avatar"
                                role={showSpeaker ? 'img' : undefined}
                                aria-label={showSpeaker ? label : undefined}
                                aria-hidden={!showSpeaker}
                                data-speaker-tone={tone}
                              >
                                <AvatarFallback className="nola-caption-message-avatar-fallback" aria-hidden="true">
                                  {speakerNumber ?? <UserRound />}
                                </AvatarFallback>
                              </Avatar>
                              <time className="nola-caption-message-time" dateTime={`PT${Math.max(0, Math.floor(segment.startedAtMs / 1000))}S`}>
                                {captionTime(segment.startedAtMs)}
                              </time>
                            </MessageHeader>
                            <MessageContent data-bilingual={bilingual}>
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
    </div>
  )
}
