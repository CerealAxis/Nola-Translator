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
export const DIRECT_TRANSLATORS = [OPENAI_TRANSLATE, GEMINI_TRANSLATE] as const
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
    const slot = directSpeechSlot(model)
    const configured = slot ? credentials[slot] : credentials['aliyun-asr'] && settings.recognition.aliyunWorkspaceId?.trim()
    if (!configured) return false
    const source = settings.modelWorkspace?.connections.find(item => item.capability === 'S2S'
      && (slot ? liveService(item.service)?.model === model : item.service === 'aliyun'))
    if (!source) return !!slot || settings.realtime?.s2sModel !== null
    return source.models.some(item => item.enabled && (!slot || item.id === model))
  })
}

export function isDirectTranslator(model?: string | null): model is DirectTranslator {
  return model === OPENAI_TRANSLATE || model === GEMINI_TRANSLATE
}

export function directSpeechSlot(model?: string | null): CredentialProvider | undefined {
  if (model === OPENAI_TRANSLATE) return 'live-s2s:openai'
  if (model === GEMINI_TRANSLATE) return 'live-s2s:gemini'
}

const commonTargets = 'en zh ja ko de fr es pt it ru hi id vi'.split(' ')
export function directTargets(model: DirectTranslator) {
  return model === OPENAI_TRANSLATE ? commonTargets
    : [...commonTargets, ...'ar cs da fi he hu nl pl th tr sv uk'.split(' ')]
}
