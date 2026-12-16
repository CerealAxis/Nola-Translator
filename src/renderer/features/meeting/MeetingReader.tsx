import { useEffect, useRef, useState } from 'react'
import type { MeetingModeSnapshot } from '../../../shared/meeting-mode'
import { DEFAULT_MEETING_MODE } from '../../../shared/meeting-mode'
import { CaptionStage } from '@/components/caption'
import { notifyError } from '@/components/primitives/notify'
import { Card } from '@/components/ui/card'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useI18n } from '@/i18n'
import { MEETING_READER_PATH, pathOf, useRoute } from '@/routes'
import { actions, getBridge, stores, useStore } from '@/store'
import { useSubtitleSegments } from '../settings/word-rules/useSubtitleSegments'
import { SessionBar } from '../workspace/SessionBar'
import { WorkspaceToolbar, useWorkspaceOverlay } from '../workspace/WorkspaceToolbar'
import { useMeetingCopy } from './meeting-copy'
import { Button } from '@/components/ui/button'
import { Bookmark } from 'lucide-react'

const IDLE: MeetingModeSnapshot = { state: 'idle', passthroughActive: false }

export function MeetingReader() {
  const { t } = useI18n()
  const copy = useMeetingCopy()
  const [flags, setFlags] = useState(new Set<string>())
  const { navigate } = useRoute()
  const snapshot = useStore(stores.session, state => state.meeting?.surface === 'game' ? undefined : state.meeting) ?? IDLE
  const mode = useStore(stores.settings, state => state.settings?.meetingMode) ?? DEFAULT_MEETING_MODE
  const { segments } = useSubtitleSegments(snapshot.segments ?? [], null, '*', 'meeting')
  const sent = { uplink: new Map<string, number>(), downlink: new Map<string, number>() }
  const echoes = new Set<string>()
  for (const row of segments) {
    if (!row.direction || !row.isFinal) continue
    const opposite = sent[row.direction === 'uplink' ? 'downlink' : 'uplink']
    const last = opposite.get(row.sourceText.trim())
    if (last !== undefined && row.startedAtMs >= last && row.startedAtMs - last < 3000) echoes.add(row.segmentId)
    for (const item of row.translations) {
      if (item.state === 'complete' && item.text?.trim()) sent[row.direction].set(item.text.trim(), row.startedAtMs)
    }
  }
  useEffect(() => {
    setFlags(new Set())
    if (!snapshot.recordId) return
    let active = true
    void getBridge()?.meetings.read(snapshot.recordId).then(rows => {
      if (active) setFlags(new Set(rows.filter(row => row.review).map(row => row.segmentId)))
    }).catch(cause => { if (active) notifyError(t('errors.meetingsLoadFailed'), { cause }) })
    return () => { active = false }
  }, [snapshot.recordId, t])
  const overlay = useWorkspaceOverlay()
  const [pausePending, setPausePending] = useState(false)
  const status = snapshot.state === 'running' ? snapshot.paused ? 'paused' : 'running'
    : snapshot.state === 'starting' || snapshot.state === 'stopping' ? snapshot.state : 'idle'
  const live = status !== 'idle' || snapshot.state === 'unknown'
  const wasLive = useRef(false)
  useEffect(() => {
    if (wasLive.current && !live && window.location.hash === MEETING_READER_PATH) {
      void actions.meetings.loadMeetings().catch(cause => notifyError(t('errors.meetingsLoadFailed'), { cause }))
      navigate(pathOf('meeting'))
    }
    wasLive.current = live
  }, [live, navigate])
  const setPaused = async (paused: boolean) => {
    setPausePending(true)
    try {
      await getBridge()?.meetingMode?.setPaused(paused)
    } catch (cause) {
      notifyError(t(paused ? 'notice.pause' : 'notice.resume'), { cause })
    } finally {
      setPausePending(false)
    }
  }

  return (
    <section className="nola-workspace" aria-label={t('meeting.conversation')}>
      <WorkspaceToolbar meeting
        title={t('meeting.conversation')}
        settingsPath={pathOf('meeting')}
        overlay={overlay}
      />
      <Card className="nola-workspace-transcript">
        <CaptionStage
          key={snapshot.meetingId}
          recordId={snapshot.recordId}
          segments={segments}
          live={live}
          paused={snapshot.paused}
          showSpeaker={mode.showSpeaker}
          sides={[copy('mine'), copy('other')]}
          rowTools={(row, time, speaker) => {
            const flagged = flags.has(row.segmentId)
            const echo = echoes.has(row.segmentId)
            return <>
              <span className="type-muted truncate" title={speaker}>{speaker}</span>
              <time className="nola-caption-message-time">{time}</time>
              {echo && <span className="type-muted">{copy('suspect')}</span>}
              {snapshot.recordId && row.isFinal && <Button variant="bare" size="icon-xs"
                aria-pressed={flagged} aria-label={copy(flagged ? 'unflag' : 'flag')} tooltip={copy(flagged ? 'unflag' : 'flag')}
                onClick={() => void getBridge()?.meetings.edit?.(snapshot.recordId!, { kind: 'flag', ids: [row.segmentId], value: !flagged })
                  .then(() => setFlags(previous => {
                    const next = new Set(previous)
                    if (flagged) next.delete(row.segmentId)
                    else next.add(row.segmentId)
                    return next
                  })).catch(cause => notifyError(copy('reviewError'), { cause }))}><Bookmark fill={flagged ? 'currentColor' : 'none'} /></Button>}
            </>
          }}
          emptyState={<Empty className="nola-workspace-empty"><EmptyHeader><EmptyTitle>{t('meeting.waitingSpeech')}</EmptyTitle></EmptyHeader></Empty>}
        />
      </Card>
      {live ? <SessionBar
        status={status}
        pausePending={pausePending}
        onPause={() => void setPaused(true)}
        onResume={() => void setPaused(false)}
        onStop={() => void getBridge()?.meetingMode?.stop().catch(cause => notifyError(t('meeting.stopFailed'), { cause }))}
      /> : null}
    </section>
  )
}
