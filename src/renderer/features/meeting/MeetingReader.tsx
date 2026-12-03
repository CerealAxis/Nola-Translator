import { useState } from 'react'
import type { MeetingModeSnapshot } from '../../../shared/meeting-mode'
import { DEFAULT_MEETING_MODE } from '../../../shared/meeting-mode'
import { CaptionStage } from '@/components/caption'
import { notifyError } from '@/components/primitives/notify'
import { Card } from '@/components/ui/card'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useI18n } from '@/i18n'
import { pathOf } from '@/routes'
import { getBridge, stores, useStore } from '@/store'
import { useSubtitleSegments } from '../settings/word-rules/useSubtitleSegments'
import { SessionBar } from '../workspace/SessionBar'
import { WorkspaceToolbar, useWorkspaceOverlay } from '../workspace/WorkspaceToolbar'
import { useMeetingErrorNotice } from './useMeetingErrorNotice'

const IDLE: MeetingModeSnapshot = { state: 'idle', passthroughActive: false }

export function MeetingReader() {
  const { t } = useI18n()
  const snapshot = useStore(stores.session, state => state.meeting) ?? IDLE
  useMeetingErrorNotice(snapshot.error)
  const mode = useStore(stores.settings, state => state.settings?.meetingMode) ?? DEFAULT_MEETING_MODE
  const { segments } = useSubtitleSegments(snapshot.segments ?? [], null, '*', 'meeting')
  const overlay = useWorkspaceOverlay()
  const [pausePending, setPausePending] = useState(false)
  const status = snapshot.state === 'running' ? snapshot.paused ? 'paused' : 'running'
    : snapshot.state === 'starting' || snapshot.state === 'stopping' ? snapshot.state : 'idle'
  const setPaused = async (paused: boolean) => {
    setPausePending(true)
    try {
      await getBridge()?.meetingMode?.setPaused(paused)
    } catch (cause) {
      notifyError(t('meeting.pauseFailed'), { cause })
    } finally {
      setPausePending(false)
    }
  }

  return (
    <section className="nola-workspace" aria-label={t('meeting.conversation')}>
      <WorkspaceToolbar
        title={t('meeting.conversation')}
        settingsPath={pathOf('meeting')}
        overlay={overlay}
      />
      <Card className="nola-workspace-transcript">
        <CaptionStage
          key={snapshot.meetingId}
          segments={segments}
          live={status !== 'idle' || snapshot.state === 'unknown'}
          paused={snapshot.paused}
          showSpeaker={mode.showSpeaker}
          emptyState={<Empty className="nola-workspace-empty"><EmptyHeader><EmptyTitle>{t('meeting.waitingSpeech')}</EmptyTitle></EmptyHeader></Empty>}
        />
      </Card>
      {status !== 'idle' || snapshot.state === 'unknown' ? <SessionBar
        status={status}
        pausePending={pausePending}
        onPause={() => void setPaused(true)}
        onResume={() => void setPaused(false)}
        onStop={() => void getBridge()?.meetingMode?.stop().catch(cause => notifyError(t('meeting.stopFailed'), { cause }))}
      /> : null}
    </section>
  )
}
