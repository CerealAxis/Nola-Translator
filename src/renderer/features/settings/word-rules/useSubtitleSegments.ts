import type { CaptionSegment } from '../../../../shared/contracts'
import { projectSubtitleSegments } from '../../../../shared/subtitle-word-rules'
import { useWordRules } from './useWordRules'
import { formatChineseCaption } from '@/chinese-script'
import { createContext, useMemo } from 'react'
import type { MeetingModeSnapshot } from '../../../../shared/meeting-mode'
import { sceneWordRules } from '../../../../shared/word-rules'
import { useActiveRules } from '../text-processing/text-processing-preview'

type MeetingSegment = NonNullable<MeetingModeSnapshot['segments']>[number]
const noMeeting: MeetingSegment[] = []
export const WorkspaceSubtitles = createContext<{ segments: CaptionSegment[]; interim: CaptionSegment | null } | null>(null)
export const MeetingSubtitles = createContext<MeetingSegment[] | null>(null)

export function useLiveSubtitles(segments: readonly CaptionSegment[], interim: CaptionSegment | null,
  sourceLanguage = '*', meeting: readonly MeetingSegment[] = noMeeting) {
  const { document } = useWordRules()
  const realtimeRules = useActiveRules('quick-interpret')
  const meetingRules = useActiveRules('meeting')
  const workspace = useMemo(() => {
    const projected = projectSubtitleSegments(sceneWordRules(document, realtimeRules),
      (interim ? [...segments, interim] : segments).map(segment => ({
        ...segment, sourceText: formatChineseCaption(segment.sourceText, segment.sourceLanguage ?? sourceLanguage),
      })), sourceLanguage)
    return { segments: projected.slice(0, segments.length), interim: interim ? projected.at(-1)! : null }
  }, [document, realtimeRules, segments, interim, sourceLanguage])
  const conference = useMemo(() => projectSubtitleSegments(sceneWordRules(document, meetingRules),
    meeting.map(segment => ({ ...segment, sourceText: formatChineseCaption(segment.sourceText, segment.sourceLanguage ?? '*') })),
    '*', 'meeting'), [document, meetingRules, meeting])
  return { workspace, conference }
}
