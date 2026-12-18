export const voicePages = {
  'voice-input': ['input', 'orb', 'gestures', 'polish'],
  'voice-assistant': ['translate', 'edit', 'ask'],
} as const

export type VoicePage = typeof voicePages[keyof typeof voicePages][number]

export function voicePath(group: keyof typeof voicePages, page: VoicePage) {
  return '#/' + group + '/' + page
}
