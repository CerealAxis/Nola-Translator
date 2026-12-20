export const SKIP_ONBOARDING_DOWNLOADS_KEY = 'nola.dev.skipOnboardingDownloads'

export const ONBOARDING_FEATURES = [
  'voice-input', 'voice-assistant', 'assistant', 'realtime-video', 'bidirectional', 'screen',
  'video', 'recording', 'document', 'manga', 'game', 'game-offline',
] as const
export type OnboardingFeature = typeof ONBOARDING_FEATURES[number]

export function featureNeeds({ selectedFeatures: features, transcribeOnly, prepareLlm, dubVideo }: OnboardingPreferences) {
  const has = (id: OnboardingFeature) => features.includes(id)
  const conversation = has('bidirectional') || has('game')
  const optionalTranslation = has('recording') && features.every(id => ['voice-input', 'recording', 'assistant'].includes(id))
  const optionalLlm = !has('assistant') && !has('voice-assistant') && (has('voice-input') || has('recording'))
  const optionalDubbing = has('video') && !conversation
  return {
    conversation, optionalTranslation, optionalLlm, optionalDubbing,
    asr: conversation || has('voice-input') || has('voice-assistant') || has('realtime-video') || has('video') || has('recording'),
    mt: optionalTranslation ? !transcribeOnly : features.some(id => id !== 'assistant' && id !== 'voice-input'),
    llm: has('assistant') || has('voice-assistant') || (optionalLlm && !!prepareLlm),
    speech: conversation || (optionalDubbing && dubVideo !== false),
    screenOcr: has('screen') || has('game'),
  }
}

export type OnboardingStep = 'welcome' | 'features' | 'languages' | 'mode' | 'environment'
export const MODES = ['local', 'hybrid'] as const
export type SetupMode = typeof MODES[number]
export type Tier = 'lite' | 'full'
export const MODEL_SLOTS = [
  'asr', 'mt', 'tts', 's2s', 'llm', 'ocr', 'textDetection', 'comicDetection', 'fontRecognition',
] as const
export type ModelSlot = typeof MODEL_SLOTS[number]
export type ModelSelections = Partial<Record<ModelSlot, string[]>>

export interface OnboardingPreferences {
  selectedFeatures: OnboardingFeature[]
  selectedLanguages: string[]
  targetLanguages: string[]
  transcribeOnly?: boolean
  prepareLlm?: boolean
  dubVideo?: boolean
}
