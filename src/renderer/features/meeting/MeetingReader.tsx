import { useContext, useEffect, useRef, useState } from 'react'
import type { MeetingModeSnapshot } from '../../../shared/meeting-mode'
import { DEFAULT_MEETING_MODE } from '../../../shared/meeting-mode'
import { CaptionStage } from '@/components/caption'
import { useLiveSpeakers } from '@/components/caption/useLiveSpeakers'
import { notifyError } from '@/components/primitives/notify'
import { CaptionStatus } from '../workspace/LiveControls'
import { useI18n } from '@/i18n'
import { MEETING_READER_PATH, pathOf, useRoute } from '@/routes'
import { actions, getBridge, stores, useStore } from '@/store'
import { MeetingSubtitles } from '../settings/word-rules/useSubtitleSegments'
import { SessionBar } from '../workspace/SessionBar'
import { WorkspaceToolbar, useWorkspaceOverlay } from '../workspace/WorkspaceToolbar'
import { useMeetingCopy } from './meeting-copy'
import { Button } from '@/components/ui/button'
import { Bookmark } from 'lucide-react'

const IDLE: MeetingModeSnapshot = { state: 'idle', passthroughActive: false }

const STARTING: MeetingModeSnapshot = { ...IDLE, state: 'starting' }

export function MeetingReader({ starting = false }: { starting?: boolean }) {
  const { t } = useI18n()
  const copy = useMeetingCopy()
  const [flags, setFlags] = useState(new Set<string>())
  const { navigate } = useRoute()
  const current = useStore(stores.session, state => state.meeting?.surface === 'game' ? undefined : state.meeting)
  const snapshot = starting ? STARTING : current ?? IDLE
  const mode = useStore(stores.settings, state => state.settings?.meetingMode) ?? DEFAULT_MEETING_MODE
  const showCaptions = snapshot.captionsEnabled !== false
  const subtitles = useContext(MeetingSubtitles)
  const { segments, speakers, onAssign } = useLiveSpeakers(snapshot.meetingId, snapshot.recordId, starting ? [] : subtitles ?? snapshot.segments ?? [])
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
    }).catch(console.error)
    return () => { active = false }
  }, [snapshot.recordId])
  const overlay = useWorkspaceOverlay()
  const [pausePending, setPausePending] = useState(false)
  const status = snapshot.state === 'running' ? snapshot.paused ? 'paused' : 'running'
    : snapshot.state === 'starting' || snapshot.state === 'stopping' ? snapshot.state : 'idle'
  const live = status !== 'idle' || snapshot.state === 'unknown'
  const wasLive = useRef(false)
  useEffect(() => {
    if (wasLive.current && !live && window.location.hash === MEETING_READER_PATH) {
      void actions.meetings.loadMeetings().catch(console.error)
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
      <div className="nola-workspace-transcript">
        {showCaptions ? <CaptionStage
          key={snapshot.meetingId}
          recordId={snapshot.recordId}
          segments={segments}
          speakers={speakers}
          onAssign={onAssign}
          live={live}
          paused={snapshot.paused}
          showSpeaker={mode.showSpeaker}
          sides={[copy('mine'), copy('other')]}
          rowTools={row => {
            const flagged = flags.has(row.segmentId)
            const echo = echoes.has(row.segmentId)
            return <>
              {echo && <span className="type-muted">{copy('suspect')}</span>}
              {snapshot.recordId && row.isFinal && <Button variant="bare" size="icon-xs" className="record-flag ms-auto"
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
          emptyState={<CaptionStatus status={status} />}
        /> : <CaptionStatus status={status} />}
      </div>
      {live && status !== 'starting' ? <SessionBar
        tools={<WorkspaceToolbar settingsPath={pathOf('meeting')} overlay={showCaptions ? overlay : undefined} />}
        status={status}
        pausePending={pausePending}
        onPause={() => void setPaused(true)}
        onResume={() => void setPaused(false)}
        onStop={() => void getBridge()?.meetingMode?.stop().catch(cause => notifyError(t('meeting.stopFailed'), { cause }))}
      /> : !live && <footer className="nola-workspace-session-bar justify-end">
        <WorkspaceToolbar settingsPath={pathOf('meeting')} />
      </footer>}
    </section>
  )
}
