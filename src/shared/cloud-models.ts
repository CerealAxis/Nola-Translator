import { isNativeChatProfile, workspaceChatConnection } from './model-workspace'
import { CHATGPT_PLAN_SERVICE } from './chatgpt-plan'
import type { AppSettings, CredentialProvider, CustomTranslationModel } from './settings'
import { DEFAULT_SETTINGS } from './settings'
import { supportsRecognitionNativeTranslation } from './cloud-config'
import { customModelsOf, customModelSchema, customCredentialSlot } from './custom-models'

export type CloudModelId = `custom:${string}` | 'cloud' | 'microsoft' | 'mymemory' | 'google' | 'index-translate' | 'aliyun' | 'minimax' | 'deepseek' | 'recognition'
export interface CloudModel {
  id: CloudModelId
  profile?: CustomTranslationModel
  translationOnly?: boolean
  chatOnly?: boolean
  kind: 'recognitionModel' | 'translationModel'
  free: boolean
  ready: boolean
}

export function validEndpoint(value: string | undefined): boolean {
  try { return ['https:', 'http:'].includes(new URL(value ?? '').protocol) } catch { return false }
}

export function aliyunConnectionReady(settings: AppSettings | null, hasKey: boolean): boolean {
  return hasKey && !!settings?.recognition?.aliyunWorkspaceId?.trim()
}

/** The legacy backup has its own connection and credential slot, separate from custom profiles. */
export function legacyFallbackReady(settings: AppSettings, credentials: Readonly<Record<CredentialProvider, boolean>>): boolean {
  const fallback = settings.translation.fallback
  return fallback.provider === 'cloud' && validEndpoint(fallback.cloudEndpoint) && !!fallback.cloudModel.trim() &&
    (fallback.cloudApiFormat !== 'anthropic' || !!credentials['fallback-cloud'])
}

/** Saved connection readiness is independent of which service is currently selected. */
export function cloudModelsOf(settings: AppSettings | null, credentials: Readonly<Record<CredentialProvider, boolean>>): CloudModel[] {
  const translation = settings?.translation
  const recognition = settings?.recognition
  const aliyunReady = aliyunConnectionReady(settings, credentials['aliyun-asr'])
  const nativeReady = aliyunReady && supportsRecognitionNativeTranslation({ ...DEFAULT_SETTINGS.recognition, ...recognition, provider: 'aliyun' })
  const models: CloudModel[] = [
    { id: 'aliyun', kind: 'recognitionModel', free: false, ready: aliyunReady },
    { id: 'deepseek', kind: 'recognitionModel', free: false, ready: !!credentials['deepseek-asr'] },
    { id: 'minimax', kind: 'recognitionModel', free: false, ready: !!credentials['minimax-asr'] && validEndpoint(recognition?.minimaxEndpoint) },
    ...(['cloud', 'microsoft', 'mymemory', 'google', 'index-translate', 'recognition'] as const).map(id => ({
      id, kind: 'translationModel' as const, free: id === 'mymemory' || id === 'index-translate' || id === 'google' || id === 'microsoft',
      ready: id === 'cloud' ? false : id === 'recognition' ? nativeReady : id === 'mymemory' ? validEndpoint(translation?.mymemoryEndpoint ?? DEFAULT_SETTINGS.translation.mymemoryEndpoint) : true,
    })),
    ...(translation ? customModelsOf(translation).map(profile => {
      const translationSource = settings?.modelWorkspace?.connections.find(entry => entry.capability === 'MT' && entry.id === profile.id)
      const translationOnly = !!translationSource
      const chatSource = workspaceChatConnection(settings?.modelWorkspace, profile.id)
      const chatOnly = chatSource?.service === CHATGPT_PLAN_SERVICE
      return {
        id: `custom:${profile.id}` as const, profile, translationOnly, chatOnly, kind: 'translationModel' as const, free: false,
        ready: (!translationSource || translationSource.models.some(entry => entry.enabled))
          && (!chatSource || chatSource.models.some(entry => entry.profileId === profile.id && entry.enabled))
          && customModelSchema.safeParse(profile).success
          && ((!translationOnly && profile.apiFormat !== 'anthropic' && !isNativeChatProfile(settings?.modelWorkspace, profile.id)) || !!credentials[customCredentialSlot(profile.id, settings?.modelWorkspace)]),
      }
    }) : []),
  ]
  return models
}

