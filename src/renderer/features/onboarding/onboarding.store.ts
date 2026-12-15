export const ONBOARDING_FEATURES = ['realtime-video', 'bidirectional', 'game', 'screen', 'manga', 'assistant'] as const
export type OnboardingFeature = typeof ONBOARDING_FEATURES[number]
export type OnboardingStep = 'welcome' | 'features' | 'languages' | 'environment'
export const MODEL_SLOTS = [
  'asr', 'mt', 'tts', 's2s', 'llm', 'ocr', 'textDetection', 'comicDetection', 'fontRecognition',
] as const
export type ModelSlot = typeof MODEL_SLOTS[number]
export type ModelSelections = Partial<Record<ModelSlot, string[]>>

export interface OnboardingPreferences {
  selectedFeatures: OnboardingFeature[]
  selectedLanguages: string[]
  targetLanguage?: string
  gameHookOnly?: boolean
  matchComicFonts?: boolean
  models: ModelSelections
}

export function setupPreferenceKey({ selectedFeatures, selectedLanguages, targetLanguage, gameHookOnly, matchComicFonts }: OnboardingPreferences): string {
  return JSON.stringify([[...selectedFeatures].sort(), [...selectedLanguages].sort(), targetLanguage, !!gameHookOnly, !!matchComicFonts])
}
