export const ONBOARDING_FEATURES = ['realtime-video', 'bidirectional', 'game', 'screen', 'manga', 'assistant'] as const
export type OnboardingFeature = typeof ONBOARDING_FEATURES[number]
export type OnboardingStep = 'welcome' | 'features' | 'languages' | 'mode' | 'environment'
export const MODES = ['local', 'online', 'hybrid'] as const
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
}
