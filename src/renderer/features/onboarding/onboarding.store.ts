import { z } from 'zod'
import { LANGUAGE_CODES } from '../../../shared/languages'
import type { SetupConfiguration } from './setup-plan'

export const ONBOARDING_FEATURES = ['realtime-video', 'bidirectional', 'game', 'screen', 'manga', 'assistant'] as const
export type OnboardingFeature = typeof ONBOARDING_FEATURES[number]
export type OnboardingStep = 'welcome' | 'features' | 'languages' | 'environment'
export const MODEL_SLOTS = [
  'asr', 'mt', 'tts', 's2s', 'llm', 'ocr', 'textDetection', 'comicDetection', 'fontRecognition',
] as const
export type ModelSlot = typeof MODEL_SLOTS[number]
export type ModelSelections = Partial<Record<ModelSlot, string[]>>

const recordSchema = z.object({
  version: z.literal(1),
  status: z.enum(['completed', 'dismissed']),
  preferences: z.object({
    selectedFeatures: z.array(z.enum(ONBOARDING_FEATURES)),
    selectedLanguages: z.array(z.string().refine(code => LANGUAGE_CODES.includes(code))),
    targetLanguage: z.string().refine(code => LANGUAGE_CODES.includes(code)).optional(),
    gameHookOnly: z.boolean().optional(),
    matchComicFonts: z.boolean().optional(),
    models: z.partialRecord(z.enum(MODEL_SLOTS), z.array(z.string())).default({}),
    setupMode: z.enum(['automatic', 'manual']).nullable(),
  }),
  completedAt: z.iso.datetime(),
})

export type OnboardingRecord = z.infer<typeof recordSchema> & { configuration?: SetupConfiguration }
export type OnboardingPreferences = OnboardingRecord['preferences']
const RECORD_KEY = 'nola-onboarding-record'

export function setupPreferenceKey({ selectedFeatures, selectedLanguages, targetLanguage, gameHookOnly, matchComicFonts }: OnboardingPreferences): string {
  return JSON.stringify([[...selectedFeatures].sort(), [...selectedLanguages].sort(), targetLanguage, !!gameHookOnly, !!matchComicFonts])
}

export function readOnboardingPreferences(): OnboardingPreferences {
  try {
    const record = recordSchema.safeParse(JSON.parse(localStorage.getItem(RECORD_KEY) ?? 'null'))
    if (record.success) {
      const preferences = record.data.preferences
      const mt = preferences.models.mt
      if (mt?.includes('hy-mt2-1.8b-q4-k-m')) {
        preferences.models.mt = [...new Set(mt.map(id => id === 'hy-mt2-1.8b-q4-k-m' ? 'hy-mt3-1.8b-q4-k-m' : id))]
      }
      delete preferences.models.s2s
      return preferences
    }
  } catch {
    // Onboarding also works when the browser cannot read local preferences.
  }
  return { selectedFeatures: [], selectedLanguages: [], models: {}, setupMode: null }
}

export function writeOnboardingRecord(status: OnboardingRecord['status'], preferences: OnboardingPreferences, configuration?: SetupConfiguration) {
  const record: OnboardingRecord = { version: 1, status, preferences, configuration, completedAt: new Date().toISOString() }
  localStorage.setItem(RECORD_KEY, JSON.stringify(record))
}
