import { sourcePresets } from './model-workspace'
import { defaultRealtimeS2s, REALTIME_S2S_MODELS, type AppSettings, type CredentialProvider, type RealtimeS2sModel } from './settings'

export function quickTargets(settings: AppSettings, primary: string, s2s: boolean, available: readonly string[]) {
  const extras = settings.realtime?.extraTargets ?? []
  const targets = s2s || primary === 'none' ? [primary]
    : [...new Set([primary, ...extras.filter(code => code !== settings.recognition.sourceLanguage && available.includes(code))])]
  const speech = settings.realtime?.speechTargetLanguage
  return { targets, speechLanguage: speech && targets.includes(speech) ? speech : primary }
}

export const OPENAI_TRANSLATE = 'gpt-realtime-translate'
export const GEMINI_TRANSLATE = 'gemini-4-live-translate'
export const DOUBAO_TRANSLATE = sourcePresets['doubao-s2s'].model
export const AZURE_TRANSLATE = 'azure-live-interpreter'
export const DIRECT_TRANSLATORS = [OPENAI_TRANSLATE, GEMINI_TRANSLATE, DOUBAO_TRANSLATE, AZURE_TRANSLATE] as const
export type DirectTranslator = typeof DIRECT_TRANSLATORS[number]
export type DesktopS2sModel = RealtimeS2sModel | DirectTranslator

export const LIVE_SERVICES = {
  'openai-realtime': { name: 'OpenAI Realtime', icon: 'OpenAI', model: OPENAI_TRANSLATE,
    endpoint: 'wss://api.openai.com/v1/realtime/translations' },
  'gemini-live': { name: 'Google Gemini Live', icon: 'Gemini', model: GEMINI_TRANSLATE,
    endpoint: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent' },
} as const

export function liveService(service: string) {
  if (service === 'openai-realtime' || service === 'gemini-live') return LIVE_SERVICES[service]
}

export function directServiceModel(service: string) {
  if (service === 'azure-s2s') return AZURE_TRANSLATE
  if (service === 'doubao-s2s') return DOUBAO_TRANSLATE
  return liveService(service)?.model
}

export function validAzureSpeechEndpoint(endpoint: string) {
  return /^wss:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:cognitiveservices\.azure\.com|stt\.speech\.microsoft\.com)(?::443)?\/stt\/speech\/universal\/v2\/?(?:\?setfeature=llm)?$/.test(endpoint.trim())
}

export function defaultDesktopS2s(settings: AppSettings): DesktopS2sModel | null {
  const desktop = settings.realtime?.desktopS2sModel
  return desktop === undefined ? defaultRealtimeS2s(settings) : desktop
}

export function meetingS2sModel(settings: AppSettings, pipeline: 'auto' | 'cascade' | 's2s') {
  if (pipeline === 'cascade') return undefined
  const model = defaultDesktopS2s(settings)
  return model ?? (pipeline === 's2s' ? settings.realtime?.s2sModel ?? REALTIME_S2S_MODELS[0] : undefined)
}

export function desktopS2sChoices(settings: AppSettings, credentials: Readonly<Record<CredentialProvider, boolean>>) {
  return [...REALTIME_S2S_MODELS, ...DIRECT_TRANSLATORS].filter(model => {
    const slot = directSpeechSlot(model, settings)
    if (isDirectTranslator(model)) return !!slot && credentials[slot]
    if (!credentials['aliyun-asr'] || !settings.recognition.aliyunWorkspaceId?.trim()) return false
    const source = settings.modelWorkspace?.connections.find(item => item.capability === 'S2S' && item.service === 'aliyun')
    return source ? source.models.some(item => item.enabled) : settings.realtime?.s2sModel !== null
  })
}

export function isDirectTranslator(model?: string | null): model is DirectTranslator {
  return DIRECT_TRANSLATORS.some(id => id === model)
}

export function directSpeechSlot(model?: string | null, settings?: AppSettings): CredentialProvider | undefined {
  if (!isDirectTranslator(model)) return
  const connection = settings?.modelWorkspace?.connections.find(item =>
    item.capability === 'S2S' && directServiceModel(item.service) === model)
  const preset = model === AZURE_TRANSLATE ? sourcePresets['azure-s2s'] : model === DOUBAO_TRANSLATE ? sourcePresets['doubao-s2s'] : undefined
  if (connection && !connection.models.some(item => item.enabled && item.id === (preset?.model ?? model))) return
  if (model === OPENAI_TRANSLATE) return 'live-s2s:openai'
  if (model === GEMINI_TRANSLATE) return 'live-s2s:gemini'
  if (!connection || (model === AZURE_TRANSLATE && !validAzureSpeechEndpoint(connection.endpoint))) return
  return `cloud-model:${connection.id}`
}

const commonTargets = 'en zh ja ko de fr es pt it ru hi id vi'.split(' ')
const doubaoTargets = 'zh en es pt de fr id ja ru it ko ar ms th vi tl'.split(' ')
export function directSources(model: DirectTranslator) {
  return model === DOUBAO_TRANSLATE ? ['auto', ...doubaoTargets] : ['auto']
}

export function directSource(model: DirectTranslator, preferred: string) {
  return directSources(model).includes(preferred) ? preferred : 'auto'
}

export function directTargets(model: DirectTranslator, source?: string) {
  if (model === DOUBAO_TRANSLATE) {
    if (!source) return doubaoTargets
    return source === 'zh' || source === 'en' ? doubaoTargets.filter(code => code !== source) : ['zh', 'en']
  }
  if (model === OPENAI_TRANSLATE) return commonTargets
  const targets = [...commonTargets, ...'ar cs da fi he hu nl pl th tr sv uk'.split(' ')]
  return model === AZURE_TRANSLATE ? [...targets, 'zh-Hant'] : targets
}
