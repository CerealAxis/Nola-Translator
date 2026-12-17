import { useMemo } from 'react'
import type { CaptionSegment } from '@/bridge'
import { notifyError } from '@/components/primitives/notify'
import { useMeetingCopy } from '@/features/meeting/meeting-copy'
import { getBridge, stores, useStore } from '@/store'
import { useSpeakerList, type SpeakerAssignment } from './CaptionTags'

export function useLiveSpeakers(sessionId: string | null | undefined, recordId: string | null | undefined,
  rows: readonly CaptionSegment[], draft?: CaptionSegment | null) {
  const copy = useMeetingCopy()
  // 推理和翻译会重复推送同一句。按会话保留人工选择，双语分栏也共用这一份。
  const edits = useStore(stores.session, state => state.speakerEdits?.sessionId === sessionId ? state.speakerEdits?.rows : undefined)
  const segments = useMemo(() => edits ? rows.map(row => {
    const edit = edits.get(row.segmentId)
    return edit ? { ...row, ...edit } : row
  }) : rows, [rows, edits])
  const interim = useMemo(() => draft && edits?.has(draft.segmentId)
    ? { ...draft, ...edits.get(draft.segmentId) } : draft, [draft, edits])
  const { speakers } = useSpeakerList(useMemo(() => interim ? [...segments, interim] : segments, [segments, interim]))

  async function onAssign(edit: SpeakerAssignment) {
    try {
      if (recordId) {
        const api = getBridge()?.meetings
        if (!api?.edit) throw new Error('MEETING_UNAVAILABLE')
        await api.edit(recordId, edit)
      }
      if (!sessionId) return
      stores.session.setState(state => {
        if (state.sessionId !== sessionId && state.meeting?.meetingId !== sessionId) return state
        const rows = new Map(state.speakerEdits?.sessionId === sessionId ? state.speakerEdits.rows : [])
        rows.set(edit.ids[0], { speakerId: edit.speaker, speakerNumber: edit.number, speakerName: edit.name })
        return { speakerEdits: { sessionId, rows } }
      })
    } catch (cause) { notifyError(copy('reviewError'), { cause }) }
  }

  return { speakers, onAssign, segments, interim }
}
