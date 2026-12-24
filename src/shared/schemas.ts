import { ttsVoiceRefSchema } from './tts/voice-ref'
import { z } from 'zod'
import { DIRECT_TRANSLATORS } from './live-translation'
import { INDEX_NAILONG_MODEL_IDS, INDEX_TRANSLATE_MODEL_IDS, INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS } from './index-translate'
import { HYMT3_MODEL_IDS } from './hymt3'
import { HYMT2_ADDITIONAL_MODEL_IDS } from './hymt2'
import { QWEN35_MODEL_IDS } from './qwen35'
import { computeSettingsSchema } from './compute'
import { reasoningLevelPattern } from './model-workspace'
import { REALTIME_S2S_MODELS, RECOGNITION_MODEL_IDS } from './settings'

const recognitionOptionsSchema = z.object({
  endpoint: z.string().max(2048).optional(),
  workspaceId: z.string().max(128).optional(),
  region: z.string().max(128).optional(),
  model: z.string().max(256).optional(),
}).strip()

const audioSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('defaultOutput') }).strip(),
  z.object({ kind: z.literal('systemOutput'), deviceId: z.string().min(1).max(512) }).strip(),
  z.object({ kind: z.literal('microphone'), deviceId: z.string().min(1).max(512) }).strip(),
  z.object({ kind: z.literal('virtualInput'), deviceId: z.string().min(1).max(512) }).strip(),
  z.object({ kind: z.literal('processAudio'), deviceId: z.string().regex(/^process:[A-Za-z0-9_-]{32}$/) }).strip(),
  z.object({ kind: z.literal('browserTab'), streamId: z.string().min(1).max(128) }).strip(),
])

const hubModelId = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value.startsWith('hub:'), '只有 hub: 前缀的自装模型 id 才被接受')

const recognitionModelIdSchema = z.union([
  z.enum(RECOGNITION_MODEL_IDS),
  hubModelId,
])

const translationModelIdSchema = z.union([
  z.enum(['hy-mt2-1.8b-q4-k-m', 'hy-mt2-1.8b-q3-k-m', 'hy-mt2-1.8b-iq2-m', 'hy-mt2-7b-q4-k-m', ...HYMT2_ADDITIONAL_MODEL_IDS, ...HYMT3_MODEL_IDS, ...QWEN35_MODEL_IDS, ...INDEX_TRANSLATE_MODEL_IDS, ...INDEX_TRANSLATE_TRANSFORMERS_MODEL_IDS, ...INDEX_NAILONG_MODEL_IDS]),
  hubModelId,
])

const translationOptionsSchema = z.object({
  endpoint: z.string().max(2048).optional(),
  email: z.string().max(320).optional(),
  region: z.string().max(128).optional(),
  model: z.string().max(256).optional(),
  apiFormat: z.enum(['chat-completions', 'chat-responses', 'anthropic', 'ollama', 'google-native', 'azure-openai']).optional(),
  apiVersion: z.string().max(32).optional(),
  apiService: z.string().max(64).optional(),
  reasoningEffort: z.string().trim().regex(reasoningLevelPattern).optional(),
  contextWindow: z.number().int().min(256).max(10_000_000).optional(),
  maxOutputTokens: z.number().int().min(1).max(10_000_000).optional(),
}).strip().optional()

export const sessionConfigSchema = z
  .object({
    captionsEnabled: z.boolean().optional(),
    outputMode: z.enum(['source', 'translation', 'speech']).optional(),
    s2sModel: z.enum([...REALTIME_S2S_MODELS, ...DIRECT_TRANSLATORS]).nullable().optional(),
    speechTargetLanguage: z.string().min(1).max(32).optional(),
    speechOutputDeviceId: z.string().max(512).optional(),
    speechVoice: z.string().max(256).optional(),
    speechVoiceRef: ttsVoiceRefSchema.optional(),
    speechModelId: z.string().max(256).optional(),
    audioSource: audioSourceSchema,
    compute: computeSettingsSchema.optional(),
    recognitionMode: z.enum(['realtime', 'accurate']),
    recognitionProvider: z.enum(['local', 'aliyun', 'minimax', 'deepseek']).optional(),
    recognitionOptions: recognitionOptionsSchema.optional(),
    max_segment_ms: z.number().int().min(3000).max(30000).optional(),
    silence_end_ms: z.number().int().min(300).max(2000).optional(),
    recognitionModelId: recognitionModelIdSchema.optional(),
    sourceLanguage: z.string().min(1).max(32),
    targetLanguages: z.array(z.string().min(1).max(32)).max(8),
    allowIntermediateTranslation: z.boolean().optional(),
    intermediateTranslationIntervalMs: z.number().int().min(0).max(2000).optional(),
    translationProvider: z.enum(['local', 'cloud', 'microsoft', 'mymemory', 'google', 'index-translate', 'recognition']).optional(),
    translationModelId: translationModelIdSchema.optional(),
    translationOptions: translationOptionsSchema,
    fallbackTranslationProvider: z.enum(['local', 'cloud', 'microsoft', 'mymemory', 'google', 'index-translate']).optional(),
    fallbackTranslationOptions: translationOptionsSchema,
    recognitionBinding: z.string().max(512).optional(),
    translationBinding: z.string().max(512).optional(),
    browserTimeline: z.object({ epoch: z.number().int().nonnegative(), videoTimeMs: z.number().nonnegative().finite(), playbackRate: z.number().positive().max(16) }).strip().optional(),
  })
  .strip()
