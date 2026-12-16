import type { PrewarmConfig } from './contracts'
import { NO_TRANSLATION_LANGUAGE, type AppSettings } from './settings'
import { followGatewayBinding } from './model-policy'
import { fallbackTranslationFieldsOf, recognitionFieldsOf, supportsIntermediateTranslation, translationOptionsOf } from './cloud-config'

/**
 * The prewarm payload, read from settings rather than taken from the caller. `compute` is the
 * whole point: the engine's loaded-runtime cache is keyed on it, and `SessionController.start`
 * overwrites a session's `compute` from the same settings, so both sides of a prewarm-then-start
 * sequence read one source. The credential is left out — a cloud provider keeps no local weights,
 * so there is nothing to load and no key to hand over.
 */
export function prewarmConfigFrom(settings: AppSettings): PrewarmConfig {
  const translation = settings.translation
  return {
    recognitionBinding: followGatewayBinding(settings, 'asr'), translationBinding: followGatewayBinding(settings, 'mt'),
    compute: { ...settings.compute },
    ...recognitionFieldsOf(settings.recognition),
    recognitionModelId: settings.recognition.modelId,
    sourceLanguage: settings.recognition.sourceLanguage,
    targetLanguages: translation.targetLanguage === NO_TRANSLATION_LANGUAGE ? [] : [translation.targetLanguage],
    allowIntermediateTranslation: supportsIntermediateTranslation(translation.provider) && translation.translateIntermediate,
    intermediateTranslationIntervalMs: translation.intermediateTranslationIntervalMs,
    translationProvider: translation.provider,
    translationModelId: translation.localModelId,
    translationOptions: translationOptionsOf(translation, settings.modelWorkspace),
    ...fallbackTranslationFieldsOf(translation),
  }
}
