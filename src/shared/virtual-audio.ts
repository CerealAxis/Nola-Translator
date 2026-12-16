import type { AudioDevice } from './contracts'

export function isVbCableEndpoint(name: string): boolean {
  return /^(BlackHole 2ch|Nola Virtual (Output|Microphone))$/i.test(name.trim().replaceAll('_', ' '))
    || /\bVB[- ]?Audio\b/i.test(name) && /\bCABLE\b/i.test(name)
}

/** VB-CABLE names its playback end Input and its recording end Output. */
export function vbCablePair(name: string, end: 'Input' | 'Output'): string | undefined {
  if (/^BlackHole 2ch$/i.test(name.trim())) return 'blackhole'
  if (name.replaceAll('_', ' ') === (end === 'Input' ? 'Nola Virtual Output' : 'Nola Virtual Microphone')) return 'nola'
  if (!isVbCableEndpoint(name)) return
  const match = /\bCABLE(?:[- ]([A-D]))?\s+(Input|Output)\b/i.exec(name)
  if (match?.[2]?.toLowerCase() === end.toLowerCase()) return match[1]?.toUpperCase() ?? 'standard'
}

export function meetingCables(devices: readonly AudioDevice[]) {
  const pairs: { playback: AudioDevice; microphone: AudioDevice }[] = []
  for (const pair of ['standard', 'A', 'B', 'nola', 'blackhole']) {
    const playback = devices.find(device => device.kind === 'systemOutput' && vbCablePair(device.name, 'Input') === pair)
    const microphone = devices.find(device => device.kind === 'microphone' && vbCablePair(device.name, 'Output') === pair)
    if (playback && microphone) pairs.push({ playback, microphone })
  }
  return pairs
}

export function meetingCable(devices: readonly AudioDevice[]) {
  return meetingCables(devices).at(0)
}
