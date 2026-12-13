import { useState } from 'react'
import { meetingCable } from '../shared/virtual-audio'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { actions, getBridge } from '@/store'

export function useVirtualCableInstaller() {
  const { t } = useI18n()
  const target = window.nolaTranslator?.runtimeTarget
  const mac = target?.startsWith('darwin')
  const linux = target === 'linux-x64'
  const cableName = mac ? 'BlackHole 2ch' : linux ? 'Nola Virtual Microphone' : 'VB-CABLE'
  const installLabel = linux ? t('session.createVirtualMicrophone') : t('session.virtualCableInstall').replace('VB-CABLE', cableName)
  const guide = mac ? 'https://existential.audio/blackhole/' : linux
    ? 'https://docs.pipewire.org/page_pulse_module_virtual_source.html' : 'https://vb-audio.com/Cable/'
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
      if (!signal?.aborted) notifyError(linux ? t('session.virtualMicrophoneFailed') : t('session.virtualCableSetupFailed').replace('VB-CABLE', cableName), { cause })
    } finally {
      setInstalling(false)
    }
  }

  return { installLabel, cableName, guide, canInstall: Boolean(installCable), installing, install }
}
