import { useEffect } from 'react'
import type { AudioDevice } from '@/bridge'
import { useI18n, type TranslationKey } from '@/i18n'
import { probeAudioDevices } from '@/store/modelStore'
import { isVbCableEndpoint, vbCablePair } from '../shared/virtual-audio'

export function useAudioSourceOptions(devices: readonly AudioDevice[], selected: string, enabled = true) {
  const { t } = useI18n()
  useEffect(() => {
    if (!enabled) return
    const refresh = () => { void probeAudioDevices().catch(() => undefined) }
    refresh()
    const timer = window.setInterval(refresh, 15_000)
    window.addEventListener('focus', refresh)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [enabled])

  const processGroup = t('session.processSelection')
  const options = devices.map(device => {
    const microphone = device.kind === 'microphone'
    const group = device.kind === 'processAudio' ? processGroup
      : isVbCableEndpoint(device.name) ? t('session.virtualCable')
      : t(microphone ? 'session.microphones' : 'session.playbackDevices')
    return { value: device.deviceId, label: device.name, group }
  })
  if (selected.startsWith('process:') && !options.some(option => option.value === selected)) {
    return [...options, { value: selected, label: t('session.applicationAudioUnavailable'), group: processGroup, isDisabled: true }]
  }
  return options
}

export function speechOutputOptions(
  devices: readonly MediaDeviceInfo[],
  selected: string,
  t: (key: TranslationKey) => string,
  defaultDisabled = false,
  inputCable?: string,
) {
  const deviceLabel = t('session.speechOutputDevice')
  const endpoints = devices.filter(device => device.kind === 'audiooutput' && device.deviceId &&
    device.deviceId !== 'default' && (device.deviceId !== 'communications' || device.deviceId === selected))
  return [
    { value: 'default', label: t('session.speechDefaultDevice'), isDisabled: defaultDisabled },
    ...endpoints.map((device, index) => ({
      value: device.deviceId,
      label: device.label || `${deviceLabel} ${index + 1}`,
      group: t(isVbCableEndpoint(device.label) ? 'session.virtualCable' : 'session.playbackDevices'),
      isDisabled: !!inputCable && (!device.label || vbCablePair(device.label, 'Input') === inputCable),
    })),
    ...(selected !== 'default' && !endpoints.some(device => device.deviceId === selected)
      ? [{ value: selected, label: t('overlay.selectedAudioDevice'), isDisabled: true }]
      : []),
  ]
}
