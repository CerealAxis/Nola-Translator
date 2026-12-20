/**
 * Developer-only triggers for every shared visual primitive, plus a gallery of the dialogs the
 * app really ships. Most use fabricated data; the update notice fetches the latest real release.
 *
 * Every dialog here is handed made-up ids, so confirming one lands on its failure state instead of
 * writing to a real record. Export clears the meetings error, and the
 * update notice trigger fetches release metadata from GitHub.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Progress } from '@base-ui/react/progress'

import { TabsRoot, TabsList, TabsTrigger } from '@/components/ui'
import { History, ArrowRight, Check, CircleAlert, CircleCheck, Info, LoaderCircle, Trash2, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import { StatusPill } from '@/components/primitives'
import type { StatusPillTone } from '@/components/primitives'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert'
import { EmptyState } from '@/components/ui/empty'
import { AlertDialogContent, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { closeToast, showToast, updateToast } from '@/components/ui/toast'
import type { ToastPayload, ToastType } from '@/components/ui/toast'
import { useI18n } from '@/i18n'
import type { TranslationKey } from '@/i18n'
import { actions, getBridge, stores, useStore } from '@/store'
import type { SessionState } from '@/store'
import type { AppUpdateCheckResult, MainErrorNotification } from '@/bridge'
import { ModelConfigurationDialog } from '../../models/ModelConfigurationDialog'
import { DetailDrawer } from '../../models/HubSearchTab'
import { TranslationCompatibilityDialog } from '../../models/TranslationCompatibilityDialog'
import { ExportDialog } from '../../records/ExportDialog'
import { RecordDeleteDialog } from '../../records/RecordDeleteDialog'
import { RenameDialog } from '../../records/RenameDialog'
import { SessionSetupDialog } from '../../workspace/SessionSetupDialog'
import type { SetupDraft } from '../../workspace/SessionSetupDialog'
import { SessionErrorDialog, StopSessionDialog } from '../../workspace/WorkspaceDialogs'
import { DEFAULT_COMPUTE_SETTINGS } from '../../../../shared/compute'
import { ThirdPartyNotices } from '../ThirdPartyNotices'
import { AppUpdateDialog } from '../AppUpdateNotice'
import { StartupFailureDialog } from '../StartupFailureDialog'
import { DataMigrationDialog } from '../DataMigrationDialog'
import { DownloadSourceDialog } from '../../models/DownloadSourceDialog'
import { SKIP_ONBOARDING_DOWNLOADS_KEY } from '../../onboarding/onboarding.store'
import {
  DEMO_ASR_RECORD,
  DEMO_BULK_COUNT,
  DEMO_DRAFT,
  DEMO_ERROR_SESSION,
  DEMO_HUB_DESCRIPTION,
  DEMO_HUB_HIT,
  DEMO_MEETING_ID,
  DEMO_MT_RECORD,
  DEMO_TITLE,
} from '../developer-demo-data'
import { SettingsRow } from '../SettingsRow'
import { SettingGroup, SettingSwitch } from '../SettingsPage'

/** Delay between the two states of the in-place toast rewrite. */
const TOAST_UPDATE_MS = 1200

const TOAST_FLOOD = 6

/** Types rotated by the flood trigger, so one press shows every semantic tone. */
const FLOOD_TYPES: ReadonlyArray<ToastType> = [
  'info',
  'success',
  'warning',
  'error',
  'loading',
  'info',
]

/** Soft danger styling for secondary actions in the component gallery. */

const PILL_TONES: ReadonlyArray<{ tone: StatusPillTone; label: TranslationKey }> = [
  { tone: 'neutral', label: 'titleBar.engineIdle' },
  { tone: 'accent', label: 'titleBar.language' },
  { tone: 'success', label: 'titleBar.engineReady' },
  { tone: 'warning', label: 'titleBar.engineStarting' },
  { tone: 'danger', label: 'titleBar.engineFailed' },
]

type AlertStatus = 'default' | 'accent' | 'success' | 'warning' | 'danger'

const ALERT_STATUSES: readonly AlertStatus[] = ['default', 'accent', 'success', 'warning', 'danger']

const ALERT_ICON: Record<AlertStatus, LucideIcon> = {
  default: Info,
  accent: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
}

export function DeveloperTab() {
  const { t } = useI18n()
  const reduceMotion = useStore(stores.settings, (state) => state.settings?.appearance?.reduceMotion ?? false)
  const [motionPreview, setMotionPreview] = useState(false)
  const [skipDownloads, setSkipDownloads] = useState(() => sessionStorage.getItem(SKIP_ONBOARDING_DOWNLOADS_KEY) === 'true')

  return (
    <div className="settings-panel">
      <p className="type-muted text-muted">{t('dev.intro')}</p>

      <SettingGroup legend={t('onboarding.title')}>
        <SettingsRow label={t('dev.skipOnboardingDownloads')} desc={t('dev.skipOnboardingDownloadsDesc')}>
          <SettingSwitch isSelected={skipDownloads} ariaLabel={t('dev.skipOnboardingDownloads')} onChange={next => {
            if (next) sessionStorage.setItem(SKIP_ONBOARDING_DOWNLOADS_KEY, 'true')
            else sessionStorage.removeItem(SKIP_ONBOARDING_DOWNLOADS_KEY)
            setSkipDownloads(next)
          }} />
        </SettingsRow>
      </SettingGroup>
      <ButtonGroup />
      <ToastGroup />
      <OverlayToastPreviewGroup />
      <DialogGroup />
      <DialogGalleryGroup />
      <StatusGroup />
      <TokenGroup />
      <MotionGroup reduceMotion={reduceMotion} preview={motionPreview} onPreviewChange={setMotionPreview} />
    </div>
  )
}

/** Static samples show the button vocabulary currently used by the desktop UI. */
function ButtonGroup() {
  const { t } = useI18n()

  return (
    <SettingGroup legend={t('dev.sectionButtons')}>
      <SettingsRow label={t('dev.buttonVariants')} desc={t('dev.buttonVariantsDesc')} descriptionTooltip>
        <div className="dev-strip">
          <Button variant="default">{t('dev.buttonPrimary')}</Button>
          <Button variant="secondary">{t('dev.buttonSecondary')}</Button>
          <Button variant="danger">{t('dev.buttonDanger')}</Button>
        </div>
      </SettingsRow>

      <SettingsRow label={t('dev.buttonSizes')} desc={t('dev.buttonSizesDesc')} descriptionTooltip>
        <div className="dev-strip">
          <Button variant="default" size="sm">{t('dev.buttonSmall')}</Button>
          <Button variant="default">{t('dev.buttonDefault')}</Button>
        </div>
      </SettingsRow>

      <SettingsRow label={t('dev.buttonStates')} desc={t('dev.buttonStatesDesc')} descriptionTooltip>
        <div className="dev-strip">
          <Button variant="secondary" disabled>{t('dev.buttonDisabled')}</Button>
          <Button variant="default" disabled aria-busy="true">
            <Spinner data-icon="inline-start" />
            {t('dev.buttonPending')}
          </Button>
          <Button variant="default" aria-pressed="true"><Check data-icon="inline-start" aria-hidden="true" />{t('dev.buttonCurrent')}</Button>
        </div>
      </SettingsRow>

      <SettingsRow label={t('dev.buttonIconOnly')} desc={t('dev.buttonIconOnlyDesc')} descriptionTooltip>
        <div className="dev-strip">
          <Button variant="secondary" size="icon" aria-label={t('dev.buttonIconOnly')}><ArrowRight aria-hidden="true" /></Button>
          <Button variant="danger" size="icon" aria-label={t('dev.buttonDelete')}><Trash2 aria-hidden="true" /></Button>
        </div>
      </SettingsRow>

      <SettingsRow label={t('dev.buttonSegmented')} desc={t('dev.buttonSegmentedDesc')} descriptionTooltip>
        <TabsRoot value="selected">
          <TabsList className="nola-segmented" aria-label={t('dev.buttonSegmented')}>
            <TabsTrigger value="selected">{t('dev.buttonSelected')}</TabsTrigger>
            <TabsTrigger value="unselected">{t('dev.buttonUnselected')}</TabsTrigger>
          </TabsList>
        </TabsRoot>
      </SettingsRow>

    </SettingGroup>
  )
}

/** A row whose control is a single trigger button, which is every toast row. */
function ToastTrigger({ label, desc, run }: { label: string; desc: string; run: () => void }) {
  const { t } = useI18n()
  return (
    <SettingsRow label={label} desc={desc} descriptionTooltip>
      <Button variant="secondary" size="sm" onClick={run}>
        {t('dev.run')}
      </Button>
    </SettingsRow>
  )
}

function ToastGroup() {
  const { t } = useI18n()
  const updateTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const raised = useRef<Set<string>>(new Set())
  const [downloadTarget, setDownloadTarget] = useState<{ resourceId: string; name: string } | null>(null)

  /**
   * Every toast this tab raises is remembered, so the clear row can take the whole queue down
   * in one go: the toast manager is shared with the rest of the app and only hands out the id
   * of a toast it has just created.
   */
  const raise = useCallback((payload: ToastPayload): string => {
    const id = showToast(payload)
    raised.current.add(id)
    return id
  }, [])

  // A rewrite scheduled after the tab closes would fire into an unmounted tree.
  useEffect(() => () => {
    if (updateTimer.current !== null) clearTimeout(updateTimer.current)
  }, [])

  const rewrite = useCallback(() => {
    const id = raise({ type: 'info', description: t('dev.toastSampleBody') })
    if (updateTimer.current !== null) clearTimeout(updateTimer.current)
    updateTimer.current = setTimeout(() => {
      updateTimer.current = null
      updateToast(id, { type: 'success', description: t('dev.toastActionDone') })
    }, TOAST_UPDATE_MS)
  }, [raise, t])

  const flood = useCallback(() => {
    for (let index = 0; index < TOAST_FLOOD; index += 1) {
      raise({ type: FLOOD_TYPES[index % FLOOD_TYPES.length], description: t('dev.toastSampleBody') })
    }
  }, [raise, t])

  const clear = useCallback(() => {
    for (const id of raised.current) closeToast(id)
    raised.current.clear()
  }, [])

  return (
    <SettingGroup legend={t('dev.sectionToast')}>
      <ToastTrigger
        label={t('dev.toastDefault')}
        desc={t('dev.toastDefaultDesc')}
        run={() => { raise({ type: 'info', description: t('dev.toastSampleBody') }) }}
      />
      <ToastTrigger
        label={t('dev.toastSuccess')}
        desc={t('dev.toastSuccessDesc')}
        run={() => { raise({ type: 'success', description: t('dev.toastSampleBody') }) }}
      />
      <ToastTrigger
        label={t('dev.toastWarning')}
        desc={t('dev.toastWarningDesc')}
        run={() => { raise({ type: 'warning', description: t('dev.toastSampleBody') }) }}
      />
      <ToastTrigger
        label={t('dev.toastDanger')}
        desc={t('dev.toastDangerDesc')}
        run={() => { raise({ type: 'error', description: t('dev.toastSampleBody') }) }}
      />
      <ToastTrigger
        label={t('dev.toastDownloadRetry')}
        desc={t('dev.toastDownloadRetryDesc')}
        run={() => { raise({
          type: 'error',
          title: t('models.downloadFailed'),
          description: t('models.downloadFailedDescription'),
          actionProps: {
            children: t('common.retry'),
            onClick: () => setDownloadTarget({ resourceId: 'sensevoice-small', name: 'SenseVoiceSmall' }),
          },
        }) }}
      />
      <ToastTrigger
        label={t('dev.toastLoading')}
        desc={t('dev.toastLoadingDesc')}
        run={() => {
          // The promise demo rides on this row rather than getting its own: its loading card is
          // the same render, and it exists to check the loading -> success hand-off. The promise
          // is already resolved, so the success card appears one frame later.
          const id = raise({ type: 'loading', description: t('dev.toastSampleBody') })
          void Promise.resolve().then(() => {
            updateToast(id, { type: 'success', description: t('dev.toastLoadingDone') })
          })
        }}
      />
      <ToastTrigger
        label={t('dev.toastAction')}
        desc={t('dev.toastActionDesc')}
        run={() => {
          raise({
            type: 'error',
            title: t('dev.toastSampleTitle'),
            description: t('dev.toastSampleBody'),
            actionProps: {
              children: t('dev.toastActionLabel'),
              onClick: () => { raise({ type: 'success', description: t('dev.toastActionDone') }) },
            },
          })
        }}
      />
      <ToastTrigger
        label={t('dev.toastUpdate')}
        desc={t('dev.toastUpdateDesc')}
        run={rewrite}
      />
      <ToastTrigger
        label={t('dev.toastFlood')}
        desc={t('dev.toastFloodDesc')}
        run={flood}
      />
      <ToastTrigger
        label={t('dev.toastClear')}
        desc={t('dev.toastClearDesc')}
        run={clear}
      />
      <DownloadSourceDialog
        record={downloadTarget}
        onClose={() => setDownloadTarget(null)}
        onSelect={() => setDownloadTarget(null)}
      />
    </SettingGroup>
  )
}

function OverlayToastPreviewGroup() {
  const { t } = useI18n()
  const preview = (notification: MainErrorNotification): void => getBridge()?.app.previewOverlayToast?.(notification)
  const simpleTypes: { type: NonNullable<MainErrorNotification['type']>; label: string }[] = [
    { type: 'info', label: t('dev.toastDefault') },
    { type: 'success', label: t('dev.toastSuccess') },
    { type: 'warning', label: t('dev.toastWarning') },
    { type: 'error', label: t('dev.toastDanger') },
  ]

  return (
    <SettingGroup legend={t('dev.sectionOverlayToast')}>
      <SettingsRow label={t('dev.toastWindowSimple')} desc={t('dev.toastWindowSimpleDesc')} descriptionTooltip>
        <div className="dev-strip">
          {simpleTypes.map(({ type, label }) => <Button key={type} variant="secondary" size="sm" onClick={() => {
            preview({ type, message: t('dev.toastWindowSample') })
          }}>{label}</Button>)}
        </div>
      </SettingsRow>
      <ToastTrigger
        label={t('dev.toastWindowComplex')}
        desc={t('dev.toastWindowComplexDesc')}
        run={() => preview({
          type: 'error',
          message: t('gateway.notStarted'),
          description: t('gateway.notStartedHint'),
          actionLabel: t('gateway.title'),
          actionPage: '#/model-gateway',
        })}
      />
    </SettingGroup>
  )
}

/**
 * One trigger button plus the dialog it opens.
 *
 * The body renders unconditionally inside the closed dialog: the dialog only mounts its popup
 * while it is open, so keeping the markup in a shared shape keeps the four rows identical apart
 * from the tone and the footer.
 */
function DialogTrigger({ label, desc, tone, pending, open, onOpenChange, title, body, confirm, footer }: {
  label: string
  desc: string
  tone: 'default' | 'danger'
  pending: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  body: string
  confirm: string
  footer?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <>
      <SettingsRow label={label} desc={desc} descriptionTooltip>
        <Button variant="secondary" size="sm" onClick={() => onOpenChange(true)}>
          {t('dev.run')}
        </Button>
      </SettingsRow>

      <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="fixed inset-0 z-overlay bg-nola-ui-backdrop" />
          <AlertDialogContent className="max-w-md">
            <DialogHeader>
              <AlertDialogTitle className="text-foreground">{title}</AlertDialogTitle>
            </DialogHeader>
            <div className="flex flex-col gap-3">
              <p className="type-body text-muted">{body}</p>
            </div>
            <DialogFooter>
              <AlertDialog.Close render={<Button variant="secondary" size="sm" />}>
                {t('common.cancel')}
              </AlertDialog.Close>
              {footer}
              <Button
                variant={tone === 'danger' ? 'danger' : 'default'}
                size="sm"
                disabled={pending}
                onClick={() => onOpenChange(false)}
              >
                {pending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
                {confirm}
              </Button>
            </DialogFooter>
          </AlertDialogContent>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  )
}

function DialogGroup() {
  const { t } = useI18n()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [destructiveOpen, setDestructiveOpen] = useState(false)
  const [pendingOpen, setPendingOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)

  // The pending dialog stays open for the length of the fake work so the confirm button's spinner
  // is actually on screen long enough to see.
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (pendingTimer.current !== null) clearTimeout(pendingTimer.current)
  }, [])

  const startPending = useCallback(() => {
    setPendingOpen(true)
    setPending(true)
    if (pendingTimer.current !== null) clearTimeout(pendingTimer.current)
    pendingTimer.current = setTimeout(() => {
      pendingTimer.current = null
      setPending(false)
      setPendingOpen(false)
    }, TOAST_UPDATE_MS)
  }, [])

  return (
    <>
      <SettingGroup legend={t('dev.sectionDialog')}>
        <DialogTrigger
          label={t('dev.dialogConfirm')}
          desc={t('dev.dialogConfirmDesc')}
          tone="default"
          pending={false}
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={t('dev.dialogConfirmTitle')}
          body={t('dev.dialogConfirmBody')}
          confirm={t('common.confirm')}
        />
        <DialogTrigger
          label={t('dev.dialogDestructive')}
          desc={t('dev.dialogDestructiveDesc')}
          tone="danger"
          pending={false}
          open={destructiveOpen}
          onOpenChange={setDestructiveOpen}
          title={t('dev.dialogDestructiveTitle')}
          body={t('dev.dialogDestructiveBody')}
          confirm={t('common.confirm')}
        />
        <DialogTrigger
          label={t('dev.dialogPending')}
          desc={t('dev.dialogPendingDesc')}
          tone="default"
          pending={pending}
          open={pendingOpen}
          onOpenChange={(open) => {
            setPendingOpen(open)
            if (!open) {
              if (pendingTimer.current !== null) clearTimeout(pendingTimer.current)
              pendingTimer.current = null
              setPending(false)
            }
          }}
          title={t('dev.dialogPendingTitle')}
          body={pending ? t('dev.dialogPendingWorking') : t('dev.dialogPendingBody')}
          confirm={pending ? t('dev.dialogPendingDone') : t('common.confirm')}
          footer={(
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                showToast({ type: 'success', description: t('dev.dialogPendingDone') })
              }}
            >
              {t('dev.run')}
            </Button>
          )}
        />
        <SettingsRow label={t('dev.dialogModal')} desc={t('dev.dialogModalDesc')} descriptionTooltip>
          <Button variant="secondary" size="sm" onClick={() => setModalOpen(true)}>
            {t('dev.run')}
          </Button>
        </SettingsRow>
      </SettingGroup>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-foreground">{t('dev.dialogModalTitle')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <p className="type-body text-muted">{t('dev.dialogModalBody')}</p>
          </div>
          <DialogFooter>
            <Button variant="secondary" size="sm" onClick={() => setModalOpen(false)}>
              {t('dev.dialogModalClose')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Every dialog the gallery can open, one trigger row each. */
type GalleryDialog =
  | 'sessionSetup'
  | 'rename'
  | 'export'
  | 'modelConfig'
  | 'compat'
  | 'stopSession'
  | 'sessionError'
  | 'bulkDelete'
  | 'appUpdate'
  | 'modelDetail'
  | 'startupFailure'
  | 'dataMigration'

const ALL_CLOSED: Record<GalleryDialog, boolean> = {
  sessionSetup: false,
  rename: false,
  export: false,
  modelConfig: false,
  compat: false,
  stopSession: false,
  sessionError: false,
  bulkDelete: false,
  appUpdate: false,
  modelDetail: false,
  startupFailure: false,
  dataMigration: false,
}

/** The gallery has no page behind it, so an action that would belong to a page is deliberately inert. */
const inert = (): void => {}

function GalleryRow({ label, desc, children }: { label: string; desc: string; children: ReactNode }) {
  return (
    <SettingsRow label={label} desc={desc} descriptionTooltip>
      {children}
    </SettingsRow>
  )
}

function RunButton({ onClick, isPending = false }: { onClick: () => void; isPending?: boolean }) {
  const { t } = useI18n()
  return (
    <Button variant="secondary" size="sm" onClick={onClick} disabled={isPending}>
      {isPending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
      {t('dev.run')}
    </Button>
  )
}

/**
 * The dialogs the app really ships, mostly driven by fabricated data.
 *
 * They stay mounted while closed so the first open costs the same as a page mount. The two that
 * open on mount instead (the model configuration dialog, and the session error dialog whose open
 * state comes from its status) render only while a run wants them; the error dialog holds its state
 * here because every one of its dismissals routes through `onReset`, which is the only handle this
 * gallery has on it.
 */
function DialogGalleryGroup() {
  const { t, language } = useI18n()
  const [open, setOpen] = useState<Record<GalleryDialog, boolean>>(ALL_CLOSED)
  const [draft, setDraft] = useState<SetupDraft>(DEMO_DRAFT)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [errorSession, setErrorSession] = useState<SessionState | null>(null)
  const [appUpdateResult, setAppUpdateResult] = useState<AppUpdateCheckResult | null>(null)
  const [appUpdateChecking, setAppUpdateChecking] = useState(false)
  const [appUpdateOpening, setAppUpdateOpening] = useState(false)

  const show = (key: GalleryDialog): void => setOpen(previous => ({ ...previous, [key]: true }))
  const track = (key: GalleryDialog): ((next: boolean) => void) =>
    next => setOpen(previous => ({ ...previous, [key]: next }))
  const hide = (key: GalleryDialog): void => setOpen(previous => ({ ...previous, [key]: false }))

  const showLatestRelease = async (): Promise<void> => {
    setAppUpdateChecking(true)
    try {
      const result = await actions.settings.fetchLatestRelease(true)
      if (!result?.latestVersion || !result.releaseName) {
        showToast({ type: 'error', description: t('appUpdate.checkFailed') })
        return
      }
      setAppUpdateResult(result)
      show('appUpdate')
    } catch {
      showToast({ type: 'error', description: t('appUpdate.checkFailed') })
    } finally {
      setAppUpdateChecking(false)
    }
  }

  const openLatestRelease = async (url: string): Promise<void> => {
    setAppUpdateOpening(true)
    try {
      await actions.settings.openAppReleasePage(url)
      hide('appUpdate')
    } catch {
      showToast({ type: 'error', description: t('appUpdate.openFailed') })
    } finally {
      setAppUpdateOpening(false)
    }
  }

  return (
    <>
      <SettingGroup legend={t('dev.sectionAppDialogs')}>
        <GalleryRow label={t('dev.dialogSessionSetup')} desc={t('dev.dialogSessionSetupDesc')}>
          <RunButton onClick={() => show('sessionSetup')} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogRename')} desc={t('dev.dialogRenameDesc')}>
          <RunButton onClick={() => setRenameId(DEMO_MEETING_ID)} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogExport')} desc={t('dev.dialogExportDesc')}>
          <RunButton onClick={() => show('export')} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogModelConfig')} desc={t('dev.dialogModelConfigDesc')}>
          <RunButton onClick={() => show('modelConfig')} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogCompat')} desc={t('dev.dialogCompatDesc')}>
          <RunButton onClick={() => show('compat')} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogNotices')} desc={t('dev.dialogNoticesDesc')}>
          <ThirdPartyNotices />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogStopSession')} desc={t('dev.dialogStopSessionDesc')}>
          <RunButton onClick={() => show('stopSession')} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogSessionError')} desc={t('dev.dialogSessionErrorDesc')}>
          <RunButton onClick={() => setErrorSession(DEMO_ERROR_SESSION)} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogBulkDelete')} desc={t('dev.dialogBulkDeleteDesc')}>
          <RunButton onClick={() => show('bulkDelete')} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogAppUpdate')} desc={t('dev.dialogAppUpdateDesc')}>
          <RunButton onClick={() => { void showLatestRelease() }} isPending={appUpdateChecking} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogModelDetail')} desc={t('dev.dialogModelDetailDesc')}>
          <RunButton onClick={() => show('modelDetail')} />
        </GalleryRow>
        <GalleryRow label={t('dev.dialogStartupFailure')} desc={t('dev.dialogStartupFailureDesc')}>
          <RunButton onClick={() => show('startupFailure')} />
        </GalleryRow>
        <GalleryRow label={t('startup.migratingData')} desc={t('startup.migrationPreview')}>
          <RunButton onClick={() => show('dataMigration')} />
        </GalleryRow>
      </SettingGroup>

      <SessionSetupDialog
        isOpen={open.sessionSetup}
        onOpenChange={track('sessionSetup')}
        draft={draft}
        onDraftChange={setDraft}
        devices={[]}
        language={language}
        onSubmit={inert}
      />
      <RenameDialog meetingId={renameId} initialTitle={DEMO_TITLE} onClose={() => setRenameId(null)} />
      <ExportDialog meetingId={DEMO_MEETING_ID} isOpen={open.export} onOpenChange={track('export')} />
      {open.modelConfig ? (
        <ModelConfigurationDialog record={DEMO_ASR_RECORD} onClose={() => hide('modelConfig')} />
      ) : null}
      <TranslationCompatibilityDialog
        isOpen={open.compat}
        onClose={() => hide('compat')}
        source="zh"
        target="en"
        translation={DEMO_MT_RECORD}
        resources={[DEMO_ASR_RECORD, DEMO_MT_RECORD]}
        compute={DEFAULT_COMPUTE_SETTINGS}
        onChangeModel={inert}
      />
      <StopSessionDialog
        isOpen={open.stopSession}
        onOpenChange={track('stopSession')}
        onEnd={inert}
      />
      {errorSession ? (
        <SessionErrorDialog
          state={errorSession}
          onCopyDiagnostics={inert}
          onReset={() => setErrorSession(null)}
          onViewRecord={inert}
        />
      ) : null}
      <RecordDeleteDialog
        isOpen={open.bulkDelete}
        onOpenChange={track('bulkDelete')}
        bulk
        selectedCount={DEMO_BULK_COUNT}
        isPending={false}
        onConfirm={inert}
      />
      {appUpdateResult ? (
        <AppUpdateDialog
          result={appUpdateResult}
          isOpen={open.appUpdate}
          onOpenChange={track('appUpdate')}
          onOpenRelease={url => { void openLatestRelease(url) }}
          isOpening={appUpdateOpening}
        />
      ) : null}
      {/* The gallery key is the only open state here, so the drawer cannot drift out of sync with its row. */}
      <DetailDrawer
        hit={open.modelDetail ? DEMO_HUB_HIT : null}
        description={DEMO_HUB_DESCRIPTION}
        onClose={() => hide('modelDetail')}
        onInstall={inert}
      />
      <StartupFailureDialog isOpen={open.startupFailure} onOpenChange={track('startupFailure')} timedOut />
      <DataMigrationDialog isOpen={open.dataMigration} onOpenChange={track('dataMigration')} percent={42} />
    </>
  )
}

/** A row whose control is a previews strip rather than a button. */
function StatusRow({ label, desc, children }: { label: string; desc: string; children: ReactNode }) {
  return (
    <SettingsRow label={label} desc={desc} descriptionTooltip>
      {children}
    </SettingsRow>
  )
}

function StatusGroup() {
  const { t } = useI18n()

  return (
    <SettingGroup legend={t('dev.sectionStatus')}>
      <StatusRow label={t('dev.statusPill')} desc={t('dev.statusPillDesc')}>
        <div className="dev-strip">
          {PILL_TONES.map((item) => (
            <StatusPill key={item.tone} label={t(item.label)} tone={item.tone} />
          ))}
        </div>
      </StatusRow>

      <StatusRow label={t('dev.statusAlert')} desc={t('dev.statusAlertDesc')}>
        <div className="dev-stack">
          {ALERT_STATUSES.map((status) => {
            const Icon = ALERT_ICON[status]
            return (
              <Alert key={status} variant={status}>
                <Icon aria-hidden="true" />
                <AlertTitle>{t('dev.statusAlertTitle')}</AlertTitle>
                <AlertDescription>{t('dev.statusAlertBody')}</AlertDescription>
              </Alert>
            )
          })}
        </div>
      </StatusRow>

      <StatusRow label={t('dev.statusEmpty')} desc={t('dev.statusEmptyDesc')}>
        <EmptyState icon={History} label={t('dev.statusEmptyTitle')} />
      </StatusRow>

      <StatusRow label={t('dev.statusSkeleton')} desc={t('dev.statusSkeletonDesc')}>
        <div className="dev-stack">
          <div className="dev-skeleton-line animate-pulse bg-surface-tertiary/70 motion-reduce:animate-none" aria-hidden="true" />
          <div className="dev-skeleton-line animate-pulse bg-surface-tertiary/70 motion-reduce:animate-none" aria-hidden="true" />
          <div className="dev-skeleton-line dev-skeleton-line--short animate-pulse bg-surface-tertiary/70 motion-reduce:animate-none" aria-hidden="true" />
        </div>
      </StatusRow>

      <StatusRow label={t('dev.statusProgress')} desc={t('dev.statusProgressDesc')}>
        <div className="dev-stack">
          <div className="dev-progress">
            <span className="type-muted text-muted">{t('dev.statusProgressPending')}</span>
            <Progress.Root value={0.35} min={0} max={1} className="w-full" aria-label={t('dev.statusProgressPending')}>
              <Progress.Track className="relative h-2 w-full overflow-hidden rounded-sm bg-surface-secondary">
                <Progress.Indicator className="h-full rounded-sm bg-primary" />
              </Progress.Track>
            </Progress.Root>
          </div>
          <div className="dev-progress">
            <span className="type-muted text-muted">{t('dev.statusProgressDone')}</span>
            <Progress.Root value={0.85} min={0} max={1} className="w-full" aria-label={t('dev.statusProgressDone')}>
              <Progress.Track className="relative h-2 w-full overflow-hidden rounded-sm bg-surface-secondary">
                <Progress.Indicator className="h-full rounded-sm bg-primary" />
              </Progress.Track>
            </Progress.Root>
          </div>
        </div>
      </StatusRow>
    </SettingGroup>
  )
}

const COLOR_TOKENS = [
  '--background',
  '--surface',
  '--surface-secondary',
  '--surface-tertiary',
  '--overlay',
  '--foreground',
  '--muted',
  '--border',
  '--separator',
  '--accent',
  '--accent-soft',
  '--success',
  '--warning',
  '--danger',
  '--backdrop',
] as const

const RADIUS_TOKENS = ['--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--radius-2xl', '--radius-full'] as const

const SPACE_TOKENS = ['--space-1', '--space-2', '--space-3', '--space-4', '--space-5', '--space-6', '--space-7', '--space-8'] as const

const FONT_TOKENS = [
  '--text-h1',
  '--text-h2',
  '--text-h3',
  '--text-h4',
  '--text-body',
  '--text-small',
  '--text-muted',
  '--text-code',
] as const

/**
 * Reads a custom property off the live document.
 *
 * The gallery has to report the value the app is actually rendering — a token whose light value
 * drifted from its dark value, or one that a later rule overrode, would look correct in the source
 * file and wrong on screen. Reading after paint is also why this is stateful rather than a constant.
 */
function useTokenValues(tokens: readonly string[]): Record<string, string> {
  const [values, setValues] = useState<Record<string, string>>({})

  useEffect(() => {
    const root = document.documentElement
    const refresh = () => {
      const style = getComputedStyle(root)
      setValues(Object.fromEntries(tokens.map(token => [token, style.getPropertyValue(token).trim()])))
    }
    refresh()
    const observer = new MutationObserver(refresh)
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => observer.disconnect()
  }, [tokens])

  return values
}

function TokenCaption({ token, value }: { token: string; value: string | undefined }) {
  return (
    <span className="dev-token__caption">
      <code className="type-code text-foreground">{token}</code>
      <code className="type-code text-muted">{value || '-'}</code>
    </span>
  )
}

/**
 * Token rows carry no trigger button: the gallery itself is the result, and the value beside each
 * swatch is read off the live document, so a token that a later rule overrides shows its real
 * computed value rather than the one written in the source file.
 */
function TokenRow({ label, children }: { label: string; children: ReactNode }) {
  return <SettingsRow label={label}>{children}</SettingsRow>
}

function TokenGroup() {
  const { t } = useI18n()
  const colors = useTokenValues(COLOR_TOKENS)
  const radii = useTokenValues(RADIUS_TOKENS)
  const spaces = useTokenValues(SPACE_TOKENS)
  const fonts = useTokenValues(FONT_TOKENS)

  return (
    <SettingGroup legend={t('dev.sectionToken')}>
      <TokenRow label={t('dev.tokenColor')}>
        <div className="dev-gallery">
          {COLOR_TOKENS.map((token) => (
            <div key={token} className="dev-token">
              <span className="dev-token__chip" style={{ background: `var(${token})` }} aria-hidden="true" />
              <TokenCaption token={token} value={colors[token]} />
            </div>
          ))}
        </div>
      </TokenRow>

      <TokenRow label={t('dev.tokenRadius')}>
        <div className="dev-gallery">
          {RADIUS_TOKENS.map((token) => (
            <div key={token} className="dev-token">
              <span className="dev-token__radius" style={{ borderRadius: `var(${token})` }} aria-hidden="true" />
              <TokenCaption token={token} value={radii[token]} />
            </div>
          ))}
        </div>
      </TokenRow>

      <TokenRow label={t('dev.tokenSpace')}>
        <div className="dev-gallery">
          {SPACE_TOKENS.map((token) => (
            <div key={token} className="dev-token">
              <span className="dev-token__space" style={{ width: `var(${token})` }} aria-hidden="true" />
              <TokenCaption token={token} value={spaces[token]} />
            </div>
          ))}
        </div>
      </TokenRow>

      <TokenRow label={t('dev.tokenFont')}>
        <div className="dev-gallery">
          {FONT_TOKENS.map((token) => (
            <div key={token} className="dev-token">
              <span className={`dev-token__sample type-${token.slice('--text-'.length)}`} aria-hidden="true">
                {t('dev.toastSampleTitle')}
              </span>
              <TokenCaption token={token} value={fonts[token]} />
            </div>
          ))}
        </div>
      </TokenRow>
    </SettingGroup>
  )
}

function MotionGroup({ reduceMotion, preview, onPreviewChange }: {
  reduceMotion: boolean
  preview: boolean
  onPreviewChange: (next: boolean) => void
}) {
  const { t } = useI18n()

  return (
    <SettingGroup legend={t('dev.sectionMotion')}>
      {/* Read-only: the persisted flag is shown, but the switch next to it only drives the local
          demo. Writing here would let a diagnostic preview change a setting the user owns. */}
      <SettingsRow label={t('dev.motionReduced')} desc={t('dev.motionReducedDesc')} descriptionTooltip>
        <StatusPill
          label={reduceMotion ? t('status.ok') : t('status.running')}
          tone={reduceMotion ? 'warning' : 'success'}
        />
      </SettingsRow>

      <SettingsRow label={t('dev.motionPreview')} desc={t('dev.motionPreviewDesc')} descriptionTooltip>
        <div className="dev-strip">
          <span className="dev-motion-box" data-running={preview ? 'true' : 'false'} aria-hidden="true" />
          <span className="dev-motion-track" aria-hidden="true">
            <span className="dev-motion-dot" data-running={preview ? 'true' : 'false'} />
          </span>
          <SettingSwitch isSelected={preview} ariaLabel={t('dev.motionPreview')} onChange={onPreviewChange} />
        </div>
      </SettingsRow>
    </SettingGroup>
  )
}
