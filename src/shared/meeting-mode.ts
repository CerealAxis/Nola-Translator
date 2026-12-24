import { z } from 'zod'
import { LANGUAGE_CODES } from './languages'
import { isSupportedShortcut } from './keyboard-shortcuts'
import type { EngineErrorCode } from './contracts'
import type { CaptionSegment } from './contracts'
import { ttsVoiceRefSchema } from './tts/voice-ref'

const deviceId = z.string().max(512)
const language = z.string().refine(code => LANGUAGE_CODES.includes(code))

export const meetingModeSettingsSchema = z.object({
  offline: z.boolean().optional(),
  speechEnabled: z.boolean().optional(),
  captionsEnabled: z.boolean().optional(),
  extraTargets: z.array(language).max(2).optional(),
  saveTranscript: z.boolean().optional(),
  voiceRef: ttsVoiceRefSchema.optional(),
  uplinkVoiceRef: ttsVoiceRefSchema.optional(),
  downlinkVoiceRef: ttsVoiceRefSchema.optional(),
  uplinkEnabled: z.boolean().default(true),
  downlinkEnabled: z.boolean().default(true),
  applicationId: deviceId.default(''),
  captionScope: z.enum(['uplink', 'downlink', 'both']).default('downlink'),
  showSpeaker: z.boolean().default(true),
  microphoneId: deviceId,
  uplinkOutputId: deviceId,
  headphonesId: deviceId,
  uplinkSourceLanguage: z.union([z.literal('auto'), language]).optional(),
  downlinkSourceLanguage: z.union([z.literal('auto'), language]).optional(),
  localLanguage: language,
  remoteLanguage: language,
  pipeline: z.enum(['auto', 'cascade', 's2s']).default('auto'),
  passthroughKey: z.string().max(100).refine(isSupportedShortcut),
})
export type MeetingModeSettings = z.infer<typeof meetingModeSettingsSchema>
export const DEFAULT_MEETING_MODE: MeetingModeSettings = {
  uplinkEnabled: true, downlinkEnabled: true, applicationId: '', captionScope: 'downlink', showSpeaker: true,
  microphoneId: '', uplinkOutputId: '', headphonesId: '',
  localLanguage: 'zh', remoteLanguage: 'en', pipeline: 'auto', passthroughKey: 'F9',
}

export type MeetingSurface = 'meeting' | 'game'
export const gameSettingsKey = 'nola:game-voice-settings:v1'

export function meetingAudioIssue(mode: MeetingModeSettings, surface: MeetingSurface = 'meeting') {
  const speech = surface === 'game' || mode.speechEnabled !== false
  if (!mode.uplinkEnabled && !mode.downlinkEnabled) return 'meeting.directionRequired' as const
  if (surface === 'meeting' && mode.offline) {
    if (!mode.microphoneId) return 'meeting.microphoneRequired' as const
    if (speech && !mode.headphonesId) return 'meeting.outputRequired' as const
    return
  }
  if (mode.uplinkEnabled && !mode.microphoneId) return 'meeting.microphoneRequired' as const
  if (speech && mode.uplinkEnabled && !mode.uplinkOutputId) return 'meeting.cableRequired' as const
  if (mode.downlinkEnabled && !mode.applicationId) return 'meeting.applicationRequired' as const
  if (speech && surface === 'meeting' && mode.downlinkEnabled && !mode.headphonesId) return 'meeting.outputRequired' as const
}

export interface MeetingRouteTelemetry {
  inputPeak: number
  inputAgeMs: number | null
  sourceText?: string
  translatedText?: string
  playback: 'idle' | 'playing' | 'finished'
}

export interface MeetingModeSnapshot {
  uplinkClockMs?: number
  downlinkClockMs?: number
  recordId?: string
  captionsEnabled?: boolean
  captionScope?: MeetingModeSettings['captionScope']
  surface?: MeetingSurface
  paused?: boolean
  meetingId?: string
  segments?: readonly (CaptionSegment & { direction: 'uplink' | 'downlink' })[]
  state: 'idle' | 'starting' | 'running' | 'stopping' | 'failed' | 'unknown'
  passthroughActive: boolean
  telemetry?: { uplink?: MeetingRouteTelemetry; downlink?: MeetingRouteTelemetry }
  error?: { key: string; code?: EngineErrorCode | 'realtimeGlossarySyncFailed'; direction?: 'uplink' | 'downlink'; correlationId?: string }
  taskFailure?: MeetingModeSnapshot['error']
}

export interface MeetingModeApi {
  snapshot(): Promise<MeetingModeSnapshot>
  start(settings: MeetingModeSettings, surface?: MeetingSurface): Promise<MeetingModeSnapshot>
  update(settings: MeetingModeSettings, surface: MeetingSurface, meetingId: string): Promise<MeetingModeSnapshot>
  stop(meetingId?: string): Promise<MeetingModeSnapshot>
  setPaused(paused: boolean, meetingId?: string): Promise<MeetingModeSnapshot>
  onChanged(callback: (snapshot: MeetingModeSnapshot) => void): () => void
}
