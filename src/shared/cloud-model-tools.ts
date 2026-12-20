import { z } from 'zod'
import { ttsVoiceRefSchema } from './tts/voice-ref'

const sourceId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
export const cloudModelListRequestSchema = z.object({
  sourceId,
  service: z.string().max(64),
  endpoint: z.string().max(2048),
  protocol: z.enum(['chat-completions', 'chat-responses', 'anthropic', 'google-native', 'azure-openai', 'ollama']),
  key: z.string().max(4096),
}).strict()

export type CloudModelListRequest = z.input<typeof cloudModelListRequestSchema>
export interface RemoteChatModel {
  id: string
  name?: string
  contextWindow?: number
  maxOutputTokens?: number
}

export const cloudModelProbeRequestSchema = z.object({
  capability: z.enum(['LLM', 'ASR', 'MT', 'TTS', 'S2S', 'OCR']),
  binding: z.string().min(1).max(512),
  image: z.string().startsWith('data:image/png;base64,').max(128 * 1024).optional(),
  audio: z.string().startsWith('data:audio/wav;base64,').max(1024 * 1024).optional(),
  text: z.string().trim().min(1).max(1000).optional(),
  voice: z.string().trim().max(256).optional(),
  voiceRef: ttsVoiceRefSchema.optional(), targetLanguage: z.string().min(1).max(32).optional(),
}).strict()
export type CloudModelProbeRequest = z.input<typeof cloudModelProbeRequestSchema>
