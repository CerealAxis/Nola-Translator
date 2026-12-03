import { useEffect, useState } from 'react'
import { PageHeader } from '@/components/primitives/PageHeader'
import { notifyError, notifyGatewayStartIssue } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { useRoute } from '@/routes'
import { actions, getBridge } from '@/store'

export function useWorkspaceOverlay(checkGateway = false) {
  const { t } = useI18n()
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const bridge = getBridge()
    if (!bridge) return
    let changed = false
    const unsubscribe = bridge.events.onOverlayVisibilityChanged(next => {
      changed = true
      setVisible(next)
    })
    void bridge.overlay.getVisibility().then(next => {
      if (!changed) setVisible(next)
    }).catch(() => undefined)
    return () => { changed = true; unsubscribe() }
  }, [])

  const toggle = async () => {
    setBusy(true)
    try {
      if (visible) {
        await getBridge()?.overlay.hide()
        setVisible(false)
        return
      }
      if (checkGateway && await notifyGatewayStartIssue(t)) return
      if (await actions.settings.showOverlay('workspace') !== false) {
        setVisible(true)
      } else if (!checkGateway) {
        notifyError(t('workspaceUi.overlayFailed'))
      } else if (!await notifyGatewayStartIssue(t)) {
        notifyError(t('errors.serviceConflict', { running: t('videoCaptions.title') }))
      }
    } catch (cause) {
      notifyError(t('workspaceUi.overlayFailed'), { cause })
    } finally {
      setBusy(false)
    }
  }

  return { visible, busy, toggle }
}

interface WorkspaceToolbarProps {
  title: string
  settingsPath: string
  settingsTourTarget?: string
  overlay: ReturnType<typeof useWorkspaceOverlay>
}

export function WorkspaceToolbar({ title, settingsPath, settingsTourTarget, overlay }: WorkspaceToolbarProps) {
  const { t } = useI18n()
  const { navigate } = useRoute()
  return (
    <PageHeader title={title} actions={<>
        <Button variant="secondary" data-onboarding={settingsTourTarget} onClick={() => navigate(settingsPath)}>{t('nav.settings')}</Button>
        <Button variant="secondary" aria-pressed={overlay.visible} aria-busy={overlay.busy} disabled={overlay.busy} onClick={() => void overlay.toggle()}>
          {t('workspaceUi.openOverlay')}
        </Button>
    </>} />
  )
}
