import { TtsCompatibilityError } from '../../shared/tts/errors'
import { normalizeTtsLanguage, ttsLanguageCompatibility } from '../../shared/tts/compatibility'
import { ttsPreviewLanguage } from '../../shared/tts/preview-language'
import type { TtsVoiceRef } from '../../shared/tts/voice-ref'
import type { TtsUsage } from '../../shared/tts/voice-library-api'
import type { ResolvedTtsRequest, TtsSynthesisRequest } from '../../shared/tts/synthesis'
import { resolveTtsRequest, type TtsResolutionContext } from './tts-request-resolver'

export class TtsResolution {
  constructor(protected readonly context: TtsResolutionContext | ((binding: string) => Promise<TtsResolutionContext>)) {}

  async resolve(request: TtsSynthesisRequest, usage: TtsUsage = 'synthesis') {
    return this.resolveForUsage(request, typeof this.context === 'function' ? await this.context(request.modelBinding) : this.context, usage)
  }

  private async resolveForUsage(request: TtsSynthesisRequest, context: TtsResolutionContext, usage: TtsUsage): Promise<ResolvedTtsRequest> {
    if (usage === 'realtime' && request.voiceRef.kind === 'engine-default') {
      const caps = await context.capabilities(request.modelBinding)
      // Prefer a language-specific voice over generic presets such as mimo_default.
      const supportsTarget = (voice: typeof caps.presetVoices[number]) =>
        (!voice.modelIds || voice.modelIds.includes(caps.modelId))
        && ttsLanguageCompatibility(caps, request.targetLanguage, voice) === 'compatible'
      const voice = caps.presetVoices.find(item => item.languages?.length && supportsTarget(item))
        ?? caps.presetVoices.find(supportsTarget)
      const auto = { ...context, defaultVoiceRef: undefined, capabilities: async () => ({ ...caps, defaultPresetVoiceId: undefined }) }
      if (context.defaultVoiceRef?.kind === 'profile') {
        try {
          return await this.resolveForUsage({ ...request, voiceRef: context.defaultVoiceRef }, auto, usage)
        } catch (error) {
          if (!(error instanceof TtsCompatibilityError)) throw error
        }
      }
      return resolveTtsRequest(voice ? { ...request, voiceRef: { kind: 'preset', modelBinding: request.modelBinding, voiceId: voice.id } }
        : request, auto)
    }
    const resolved = await resolveTtsRequest(request, context)
    if (usage === 'realtime' && resolved.conditioning.kind === 'design')
      throw new TtsCompatibilityError('VOICE_PREPARATION_REQUIRED', { reason: 'realtime-design-sample-required' })
    return resolved
  }

  async compatibility(modelBinding: string, targetLanguage: string | null, refs: TtsVoiceRef[], usage: TtsUsage = 'synthesis') {
    const context = typeof this.context === 'function' ? await this.context(modelBinding) : this.context
    const capabilities = await context.capabilities(modelBinding)
    const batchContext = { ...context, capabilities: async () => capabilities }
    return Promise.all(refs.map(async ref => {
      let language = targetLanguage
      if (language === null) {
        const profile = ref.kind === 'profile' ? await context.profile(ref.profileId, ref.revision) : undefined
        try { language = normalizeTtsLanguage(ttsPreviewLanguage(undefined, profile, capabilities, ref)) }
        catch { return { ref, compatible: false, code: 'LANGUAGE_UNVERIFIED' } }
      }
      try {
        await this.resolveForUsage({ schemaVersion: 1, requestId: crypto.randomUUID(), modelBinding, voiceRef: ref, text: 'preview', targetLanguage: language }, batchContext, usage)
        return { ref, compatible: true }
      } catch (error) {
        if (!(error instanceof TtsCompatibilityError)) throw error
        return { ref, compatible: false, code: error.code, details: error.details }
      }
    }))
  }

  async inventory(binding: string) {
    const context = typeof this.context === 'function' ? await this.context(binding) : this.context
    return (await context.capabilities(binding)).presetVoices
  }
}
