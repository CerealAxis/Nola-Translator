import { useState } from 'react'
import { meetingCable } from '../shared/virtual-audio'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { actions, getBridge } from '@/store'

export function useVirtualCableInstaller() {
  const { t } = useI18n()
  const installCable = getBridge()?.app.installVirtualCable
  const [installing, setInstalling] = useState(false)

  async function install(signal?: AbortSignal) {
    if (!installCable || installing || signal?.aborted) return
    setInstalling(true)
    try {
      if (meetingCable(await actions.models.probeAudioDevices())) return
      if (signal?.aborted || await installCable() === 'cancelled') return
      for (let attempt = 0; attempt < 5 && !signal?.aborted; attempt++) {
        if (meetingCable(await actions.models.probeAudioDevices())) {
          if (!signal?.aborted) notifySuccess(t('session.virtualCableReady'))
          return
        }
        if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 1000))
      }
      if (!signal?.aborted) notifyError(t('session.virtualCableNotDetected'))
    } catch (cause) {
      if (!signal?.aborted) notifyError(t('session.virtualCableSetupFailed'), { cause })
    } finally {
      setInstalling(false)
    }
  }

  return { canInstall: Boolean(installCable), installing, install }
}
