import { z } from 'zod'
import { ttsVoiceRefSchema } from './tts/voice-ref'
import { isSupportedShortcut } from './keyboard-shortcuts'

export const actions = ['input', 'translate', 'edit', 'ask'] as const
export type Action = typeof actions[number]
export type Task = Exclude<Action, 'input'>
const binding = z.object({
  key: z.string().max(100).refine(isSupportedShortcut).default(''),
  mode: z.enum(['toggle', 'hold']).default('toggle'),
})
export type Binding = z.infer<typeof binding>
const template = z.object({
  id: z.string().min(1).max(100), name: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(12000),
})
export type Template = z.infer<typeof template>
const model = z.string().max(512).default('')
const language = z.string().max(32).default('')
const output = z.enum(['insert', 'preview', 'copy'])
const task = z.object({
  model, templates: z.array(template).max(20).default([]), trash: z.array(template).max(20).default([]),
  active: z.string().max(100).default(''),
})
export const assistantSchema = z.object({
  version: z.literal(1).default(1),
  inputEnabled: z.boolean().default(false),
  assistantEnabled: z.boolean().default(false),
  bindings: z.object({
    input: binding.prefault({}), translate: binding.prefault({}), edit: binding.prefault({}), ask: binding.prefault({}),
  }).prefault({}),
  orb: z.object({
    enabled: z.boolean().default(false), cursor: z.boolean().default(true),
    size: z.number().min(32).max(96).default(48), opacity: z.number().min(30).max(100).default(100),
    shake: z.boolean().default(false), sensitivity: z.number().int().min(1).max(100).default(50),
    direct: z.boolean().default(false), clicks: z.number().int().min(0).max(6).default(0),
  }).prefault({}),
  input: z.object({
    asr: model, device: z.string().max(512).default(''), source: language.default('auto'),
    polish: z.boolean().default(false), model, output: output.default('insert'),
    polishPrompt: z.string().trim().max(12000).default(''), minLength: z.number().int().min(1).max(10000).default(1),
  }).prefault({}),
  translate: task.extend({
    llm: z.boolean().default(false), source: language.default('auto'), target: language,
  }).prefault({}),
  edit: task.extend({ preview: z.boolean().default(false) }).prefault({}),
  ask: task.extend({
    effort: z.string().max(32).default('auto'), fold: z.boolean().default(true),
    screen: z.boolean().default(false), web: z.boolean().default(false), speak: z.boolean().default(false),
    tts: model, voice: z.string().max(512).default(''), voiceRef: ttsVoiceRefSchema.optional(),
    history: z.boolean().default(false),
  }).prefault({}),
  allowOnlineSelection: z.boolean().default(false),
})
export type AssistantSettings = z.infer<typeof assistantSchema>
export const DEFAULT_ASSISTANT = assistantSchema.parse({})

export function voiceActionEnabled(config: AssistantSettings, action: Action): boolean {
  return action === 'input' ? config.inputEnabled : config.assistantEnabled
}
export { defaultTemplates } from './voice-templates'
