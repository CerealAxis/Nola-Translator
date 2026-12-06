import { useSubtitleSegments } from '../settings/word-rules/useSubtitleSegments'
/** The quick-speak workspace: driven by the session store. */

import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Card } from '@/components/ui/card'
import { Captions } from 'lucide-react'

import { useAvailableModels } from '@/available-models'
import type { SessionState } from '@/store'
import { actions, getBridge, sessionStore, stores, useStore } from '@/store'
import { unsupportedRecognitionLanguageOf } from '@/store/sessionStore'
import { CaptionStage } from '@/components/caption'
import { notifyError, notifyGatewayStartIssue, notifySuccess, notifyWarning, sessionConflictMessage } from '@/components/primitives/notify'
import { FeatureActivityNotice, requestFeatureStart } from '@/components/primitives/FeatureActivityNotice'
import { useI18n } from '@/i18n'
import { pathOf, recordPath, useRoute, WORKSPACE_START_PATH } from '@/routes'
import { NO_TRANSLATION_LANGUAGE } from '@/bridge'
import type { DiagnosticCopyContext } from '@/bridge'
import { audioDeviceNameOf } from '@/session-config'

import { SessionBar } from './SessionBar'
import { SessionSetupDialog } from './SessionSetupDialog'
import type { SetupDraft } from './SessionSetupDialog'
import { errorCopyOf } from './error-copy'
import { bindingIsLocal, normalizeModelBinding } from '../../../shared/model-gateway'
import { isSessionAlreadyRunningError } from '../../../shared/ipc-error'
import { SessionErrorDialog, StopSessionDialog } from './WorkspaceDialogs'
import { WorkspaceToolbar, useWorkspaceOverlay } from './WorkspaceToolbar'

export { errorCopyOf } from './error-copy'

export function WorkspacePage() {
  const { t, language } = useI18n()
  const { navigate, path } = useRoute()

  const session = useStore(sessionStore, (state) => state)
  const settings = useStore(stores.settings, (state) => state.settings)
  const devices = useStore(stores.models, (state) => state.devices)
  const catalog = useAvailableModels()

  // -- Session config: the draft exists only while the dialog is open ------
  const [draft, setDraft] = useState<SetupDraft | null>(null)
  const [pendingConfig, setPendingConfig] = useState<Parameters<typeof actions.session.startSession>[0] | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false)
  const targetLanguage = !['idle', 'error'].includes(session.status) && pendingConfig
    ? pendingConfig.targetLanguages[0] ?? NO_TRANSLATION_LANGUAGE
    : settings?.translation.targetLanguage ?? 'zh'
  const subtitle = useSubtitleSegments(session.segments, session.interim, settings?.recognition.sourceLanguage)
  const floating = useWorkspaceOverlay(true)

  const status = session.status
  const { errorCode, errorRequestId } = session
  const lastPlaybackNotice = useRef(errorRequestId)
  useEffect(() => {
    if (errorRequestId === lastPlaybackNotice.current || status !== 'running') return
    lastPlaybackNotice.current = errorRequestId
    if (!floating.visible && (errorCode === 'AUDIOPLAYBACKUNAVAILABLE' || errorCode === 'PLAYBACKUNCONFIRMED' || errorCode === 'SYNTHESISFAILED')) {
      notifyWarning(t(errorCopyOf(errorCode, 'stop').message))
    }
  }, [errorCode, errorRequestId, floating.visible, status, t])
  /**
   * `starting` is not active: the engine is still handshaking, so the guide
   * block stays and its CTA becomes pending. Switching to the transcript here
   * would make the button vanish on press, leaving an empty stage where "no
   * reaction" and "connecting" look identical.
   *
   * `stopping` is active: the transcript holds the last view, and stopping is
   * not interruptible.
   */
  const active = status === 'running' || status === 'paused' || status === 'stopping'

  // -- Open the session details dialog ------------------------------------
  const openSetup = useCallback(async () => {
    try {
      if (!await actions.settings.canStartDesktopCaptions()) {
        notifyWarning(t('errors.serviceConflict', { running: t('videoCaptions.title') }))
        return
      }
    } catch (error) {
      notifyError(t('errors.startFailedTitle'), {
        cause: error,
        description: t('errors.startFailedDescription'),
      })
      return
    }
    setDraft({ title: '', keepAudio: settings?.recording.keepAudio ?? true })
    setSetupOpen(true)
  }, [settings, t])

  const handledStart = useRef(false)
  useEffect(() => {
    if (path !== WORKSPACE_START_PATH || handledStart.current) return
    handledStart.current = true
    if (status === 'idle') void openSetup()
  }, [openSetup, path, status])

  // -- Start / pause / resume / end ----------------------------------------
  const configRef = useRef(pendingConfig)
  configRef.current = pendingConfig

  const start = useCallback(async (config = configRef.current) => {
    if (config === null) return
    const speechBinding = normalizeModelBinding('tts', config.speechModelId)
    const missingGatewayModel = config.recognitionBinding?.startsWith('resource:')
      && !catalog.asr.some(model => model.binding === config.recognitionBinding && model.origin === 'gateway')
      ? 'asr'
      : config.targetLanguages.length > 0 && config.translationBinding?.startsWith('resource:')
        && !catalog.mt.some(model => model.binding === config.translationBinding && model.origin === 'gateway')
        ? 'mt'
        : bindingIsLocal(speechBinding) && !catalog.tts.some(model => model.binding === speechBinding && model.origin === 'gateway')
          ? 'tts'
          : null
    if (missingGatewayModel) {
      const binding = missingGatewayModel === 'asr' ? config.recognitionBinding
        : missingGatewayModel === 'mt' ? config.translationBinding : speechBinding
      await notifyGatewayStartIssue(t, missingGatewayModel, binding)
      return
    }
    if (draft) {
      /*
       * The recording toggle is a global preference rather than part of this
       * session: it writes `settings.recording.keepAudio`, and the main process
       * uses that to decide whether to hand the engine a `recordingPath`. No path
       * means no audio file at all, so toggling it also changes the default for later
       * sessions.
       */
      try {
        await actions.settings.updateSettings({ recording: { keepAudio: draft.keepAudio } })
      } catch (error) {
        notifyError(t('workspaceUi.recordingPreferenceFailed'), { cause: error })
        return
      }
    }
    try {
      await requestFeatureStart(() => actions.session.startSession(config), 'interpretation')
      if (sessionStore.getState().status !== 'running') return
      const meetingId = sessionStore.getState().meetingId
      if (meetingId) {
        await actions.meetings.loadMeetings().catch(() => undefined)
        if (draft?.title.trim()) {
          await actions.meetings.renameMeeting(meetingId, draft.title.trim()).catch((error: unknown) => {
            notifyWarning(t('workspaceUi.titleFailed'), { cause: error })
          })
        }
      }
    } catch (error) {
      // SessionController is the final cross-client mutex. Turn its conflict into a
      // named toast instead of also opening the generic start-failure dialog.
      if (isSessionAlreadyRunningError(error)) {
        notifyWarning(sessionConflictMessage(t, error))
      } else if (unsupportedRecognitionLanguageOf(error)) {
        notifyError(t('errors.unsupportedRecognitionLanguage', { language: unsupportedRecognitionLanguageOf(error) ?? '' }))
      } else if (sessionStore.getState().errorCode === 'AUDIODEVICEUNAVAILABLE') {
        notifyError(t('overlay.audioDeviceOpenFailed', { device: audioDeviceNameOf(config.audioSource, devices, t('overlay.selectedAudioDevice')) }), { supportCode: 'AUD-002' })
      } else if (sessionStore.getState().status !== 'error') {
        /*
         * The store leaves the status at 'idle' for the failures it does not own,
         * a missing model or a session that has not wound down, so the error
         * dialog never opens and nothing else says the session did not start.
         */
        notifyError(t('errors.startFailedTitle'), {
          cause: error,
          description: t('errors.startFailedDescription'),
          action: { label: t('common.retry'), onPress: () => { void start() } },
        })
      }
    }
  }, [catalog, devices, draft, t])

  const submitSetup = useCallback((config: Parameters<typeof actions.session.startSession>[0]) => {
    setPendingConfig(config)
    setSetupOpen(false)
    configRef.current = config
    void start(config)
  }, [start])

  const stop = useCallback(async () => {
    // Read before stopping: a successful stop clears the id before the record route is opened.
    const meetingId = sessionStore.getState().meetingId
    setStopConfirmOpen(false)
    try {
      await actions.session.stopSession()
      if (meetingId) navigate(recordPath(meetingId))
    } catch {
      // SessionErrorDialog owns this failure and keeps the session available for another stop attempt.
    } finally {
      if (sessionStore.getState().sessionId === null) setPendingConfig(null)
    }
  }, [navigate])

  const copyDiagnostics = useCallback(async (context?: DiagnosticCopyContext) => {
    try {
      await getBridge()?.diagnostics.copy(context)
      notifySuccess(t('common.copied'))
    } catch (error) {
      notifyError(t('errors.copyDiagnosticsFailed'), { cause: error })
    }
  }, [t])

  const resetError = useCallback(() => {
    actions.session.resetSessionError()
  }, [])

  /*
   * The most recent meeting id this window held.
   *
   * When the engine dies mid-session, `abandonSessionOnEngineLoss` clears the
   * `meetingId` along with the session. The record is on disk and the main
   * process has already stamped its end time, so the user's next stop is that
   * record rather than an empty workspace. Keep the id before it is cleared.
   *
   * A ref, not state: it is read at the moment of a click and never needs to
   * re-render, which is also why `stop()` reads the id the same way.
   */
  const lastMeetingIdRef = useRef<string | null>(null)
  if (session.meetingId !== null) lastMeetingIdRef.current = session.meetingId

  const viewRecord = useCallback(() => {
    const meetingId = lastMeetingIdRef.current
    // Reset before navigating: without it, returning here from the record page
    // reopens the same dialog (`status` is still `error`) on a screen with no
    // session and no engine to report.
    actions.session.resetSessionError()
    if (meetingId) navigate(recordPath(meetingId))
  }, [navigate])

  const currentConfig = !['idle', 'error'].includes(status) ? pendingConfig : null
  const audioSource = currentConfig?.audioSource.kind === 'defaultOutput' ? 'defaultOutput' : currentConfig && 'deviceId' in currentConfig.audioSource ? currentConfig.audioSource.deviceId : settings?.realtime?.virtualInputDeviceId || settings?.recognition.audioSource || 'defaultOutput'
  const audioLabel = audioSource === 'defaultOutput' ? t('workspaceUi.systemAudio')
    : devices.find(device => device.deviceId === audioSource)?.name ?? (audioSource.startsWith('process:') ? t('session.applicationAudioUnavailable') : audioSource)
  const timer = <SessionBar status={status} pausePending={session.pausePending} elapsedMs={session.elapsedMs} audioLabel={audioLabel} playbackPhase={session.playbackPhase} waitingSpeechCount={session.waitingSpeechCount} playbackJob={session.playbackJob} onResolvePlayback={(jobId, action) => { void actions.session.resolvePlayback(jobId, action).catch(error => notifyError(t('session.playbackActionFailed'), { cause: error })) }} onPause={() => { void actions.session.pauseSession().catch(error => notifyError(t('session.pauseFailed'), { cause: error })) }} onResume={() => { void actions.session.resumeSession().catch(error => notifyError(t('session.pauseFailed'), { cause: error })) }} onStop={() => setStopConfirmOpen(true)} />

  return (
    <div
      data-slot="workspace"
      role="region"
      aria-label={t('home.quickStart')}
      className="nola-workspace"
    >
      <FeatureActivityNotice />
      <WorkspaceToolbar
        title={t('home.quickStart')}
        overlay={floating}
        settingsPath={pathOf('overlay')}
      />

      <Card className="nola-workspace-transcript">
        {active ? (
          <CaptionStage
            key={session.sessionId}
            segments={subtitle.segments}
            interim={subtitle.interim}
            sourceOnly={targetLanguage === NO_TRANSLATION_LANGUAGE}
            paused={status === 'paused'}
            showSpeaker
            emptyState={<Empty className="nola-workspace-empty"><EmptyHeader><EmptyTitle>{t('workspace.nothingYet')}</EmptyTitle></EmptyHeader></Empty>}
          />
        ) : <IdleGuide starting={status === 'starting'} engineStatus={session.engineStatus} onStart={openSetup} />}
      </Card>

      {active ? timer : null}

      <SessionSetupDialog
        isOpen={setupOpen && draft !== null}
        onOpenChange={setSetupOpen}
        draft={draft ?? EMPTY_DRAFT}
        onDraftChange={setDraft}
        devices={devices}
        language={language}
        onSubmit={submitSetup}
      />
      <StopSessionDialog isOpen={stopConfirmOpen} onOpenChange={setStopConfirmOpen} onEnd={() => void stop()} />

      {/* Session failure: copy comes from the errorCode table; the diagnostic reason remains visible alongside the translated action. */}
      <SessionErrorDialog state={session} onCopyDiagnostics={(context) => void copyDiagnostics(context)} onReset={resetError} onViewRecord={viewRecord} />
    </div>
  )
}

const EMPTY_DRAFT: SetupDraft = { title: '', keepAudio: true }

function IdleGuide({
  starting,
  engineStatus,
  onStart,
}: {
  starting: boolean
  engineStatus: SessionState['engineStatus']
  onStart: () => void
}) {
  const { t } = useI18n()
  const failureToastShown = useRef(false)
  useEffect(() => {
    if (engineStatus !== 'failed') {
      failureToastShown.current = false
      return
    }
    if (failureToastShown.current) return
    failureToastShown.current = true
    notifyError(t('errors.engineNotReady'), {
      supportCode: 'ENG-001',
      action: { label: t('errors.engineNotReadyAction'), onPress: onStart },
    })
  }, [engineStatus, onStart, t])
  return (
    <Empty className="nola-workspace-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Captions aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{t('workspaceUi.idleTitle')}</EmptyTitle>
        <EmptyDescription>{t('workspace.nothingYetHint')}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {engineStatus === 'recovering' ? (
          <p className="type-muted flex items-center gap-2 text-muted">
            <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
            {t('workspaceUi.engineRecovering')}
          </p>
        ) : null}
        <Button
          variant="default"
          size="default"
          onClick={onStart}
          aria-busy={starting}
          disabled={starting}
        >
          {starting ? <Spinner /> : null}{starting ? t('workspace.starting') : t('workspace.start')}
        </Button>
      </EmptyContent>
    </Empty>
  )
}

/** A ready-made line for a toast, from the same table. */
