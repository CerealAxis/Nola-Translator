import { z } from 'zod'
import { directModelRequestSchema, type DirectModelRequest } from '../shared/agent-workspace'
import { MIMO_TTS_BINDING, MIMO_TTS_MODEL, type AppSettings } from '../shared/settings'
import type { ResourceSnapshot } from '../shared/contracts'
import { workspaceSpeechConnection, workspaceSpeechModel, type WorkspaceConnection } from '../shared/model-workspace'
import { astrBotSpeechPresetForBinding } from '../shared/astrbot-speech-presets'
import { normalizeModelBinding } from '../shared/model-gateway'
import { followGatewayBinding } from '../shared/model-policy'
import { ttsCatalogCapabilities } from '../shared/tts/catalog'
import type { TtsModelCapabilities, TtsPresetVoiceDescriptor } from '../shared/tts/capabilities'
import { mergeTtsCapabilities } from '../shared/tts/capability-overrides'
import { migrateLegacyVoice, selectTtsVoiceRef } from '../shared/tts/migration'
import { synthesisVoiceRef } from '../shared/tts/settings-migration'
import { ttsVoiceProfileSchema, voiceAssetIdSchema, type TtsVoiceProfile } from '../shared/tts/voice-profile'
import { ttsVoiceRefSchema } from '../shared/tts/voice-ref'
import { voiceBindingSchema, type TtsVoiceBinding } from '../shared/tts/voice-binding'
import { ttsPreviewLanguage } from '../shared/tts/preview-language'
import { ProviderVoiceAdapter, ProviderVoiceError } from './tts/adapters/provider-voices'
import { dashscopeVoiceApiModel } from './tts/adapters/dashscope-voice-family'
import { byteBuffer } from './tts/adapters/sound'
import { TtsResolution } from './tts/tts-resolution'
import type { VoiceAsset } from './tts/voice-assets'
import { capabilityRegistry, transport, type Invoke } from './voices/transport'
import { storeInvoke } from './stores/adapter'

const localInventories = new Map<string, TtsPresetVoiceDescriptor[]>()
const pending = new Map<string, Promise<TtsVoiceBinding>>()
let inventory: ReturnType<typeof capabilityRegistry> | undefined
const revisionSchema = z.number().int().positive()
const bindingSchema = z.string().min(1).max(512)
const languageSchema = z.string().min(1).max(32)

function libraryFor(invoke: Invoke) {
  return {
    async list() { return ttsVoiceProfileSchema.array().parse(await invoke('voices:list', [])) },
    async profile(id: string, revision?: number) {
      const value = await invoke('voices:profile', [id, revision])
      return value ? ttsVoiceProfileSchema.parse(value) : undefined
    },
    async save(profile: TtsVoiceProfile, expected?: number, binding?: TtsVoiceBinding) {
      return ttsVoiceProfileSchema.parse(await invoke('voices:save', [ttsVoiceProfileSchema.parse(profile), expected, binding]))
    },
    async bindings(id: string, revision: number) {
      return voiceBindingSchema.array().parse(await invoke('voices:bindings', [id, revision]))
    },
    async saveBinding(binding: TtsVoiceBinding) { await invoke('voices:bind', [voiceBindingSchema.parse(binding)]) },
    asset: (id: string) => invoke('voices:asset', [id]) as Promise<VoiceAsset>,
    audio: (id: string) => invoke('voices:audio', [id]) as Promise<string>,
  }
}

export async function voiceRuntime(invoke: Invoke) {
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const library = libraryFor(invoke)
  const registry = inventory ??= capabilityRegistry(invoke)
  const scopeFor = (connection: WorkspaceConnection) => invoke('model-gateway:voice-scope', [connection.id]) as Promise<string>
  const provider = (connection: WorkspaceConnection, timeout = 30000) =>
    new ProviderVoiceAdapter(connection, AbortSignal.timeout(timeout), transport(invoke, connection))
  const capabilities = async (binding: string, refresh = false, modelId?: string, cachedOnly = false, catalog = false): Promise<TtsModelCapabilities> => {
    const connection = workspaceSpeechConnection(settings.modelWorkspace, 'tts', binding)
    if (connection) {
      const savedModel = workspaceSpeechModel(connection, binding)
      const model = modelId ? { ...savedModel, id: modelId } : savedModel
      if (!model) throw new Error('voiceModelMissing')
      const value = await registry.capabilities(connection, model.id, binding, () => scopeFor(connection),
        AbortSignal.timeout(15_000), refresh, cachedOnly)
      return catalog ? value : mergeTtsCapabilities(value, savedModel?.id === model.id ? savedModel.tts?.capabilityOverride : undefined, savedModel?.id === model.id ? savedModel.tts?.presetVoiceIds : undefined)
    }
    // The gateway also supports MiMo via its original API key, without a workspace profile.
    if (binding === MIMO_TTS_BINDING && !modelId) return ttsCatalogCapabilities('mimo', MIMO_TTS_MODEL, binding)
    const provider = astrBotSpeechPresetForBinding(binding)
    if (modelId && provider?.capability === 'TTS') return ttsCatalogCapabilities(provider.id, modelId, binding)
    const resource = (await invoke('engine:list-resources', []) as ResourceSnapshot).resources.find(item => binding === `resource:${item.resourceId}`)
    if (!resource) throw new Error('voiceModelMissing')
    const isQwen = /qwen3.*tts|tts.*qwen3/i.test(resource.resourceId + resource.name)
    const value = ttsCatalogCapabilities(isQwen ? 'qwen3-tts' : resource.provider, resource.resourceId, binding)
    value.outputFormats = ['wav', 'mp3', 'pcm']
    if (!isQwen && resource.languages.length) value.languages = { mode: 'finite', values: resource.languages }
    if (/llama/i.test(resource.provider)) value.conditioning = []
    if (refresh && value.conditioning?.includes('preset')) {
      const result = await invoke('model-gateway:infer', [{ model: binding, kind: 'tts', id: crypto.randomUUID() }, true]) as {
        voice_inventory?: TtsPresetVoiceDescriptor[]; voices?: string[]
      }
      // The engine sends an empty list when the voice inherits the model's languages.
      const voices = result.voice_inventory?.map(voice => ({
        ...voice, languages: voice.languages?.length ? voice.languages : undefined,
      })) ?? result.voices?.map(id => ({ id, name: id })) ?? []
      localInventories.set(binding, voices)
    }
    const inventory = localInventories.get(binding)
    if (inventory) { value.presetVoices = inventory; value.source = 'runtime-probe' }
    if (catalog) return value
    const saved = settings.modelWorkspace?.localTts?.[resource.resourceId]
    return mergeTtsCapabilities({ ...value, defaultPresetVoiceId: saved?.defaultVoiceRef?.kind === 'preset' ? saved.defaultVoiceRef.voiceId : value.defaultPresetVoiceId }, saved?.capabilityOverride, saved?.presetVoiceIds)
  }
  const orchestrator = new TtsResolution(async binding => {
    const workspace = settings.modelWorkspace
    const connection = workspaceSpeechConnection(workspace, 'tts', binding)
    let scope: Promise<string> | undefined
    return {
      defaultVoiceRef: connection ? workspaceSpeechModel(connection, binding)?.tts?.defaultVoiceRef : workspace?.localTts?.[binding.slice('resource:'.length)]?.defaultVoiceRef,
      capabilities: value => capabilities(value, false, undefined, true),
      profile: library.profile, asset: library.asset, bindings: library.bindings,
      scopeId: connection ? () => scope ??= scopeFor(connection) : 'local',
    }
  })

  async function create(profileId: string, revision: number, modelId: string, connection: WorkspaceConnection,
    previewText: string, language: string, scope: string, strategy: 'clone' | 'design') {
    let profile = await library.profile(profileId, revision)
    if (!profile || profile.deletedAt) throw new Error('voiceMissing')
    if (strategy === 'clone' && profile.kind === 'design') {
      const sampleId = profile.lockedSampleAssetId
      const sample = profile.representations.filter(item => item.kind === 'reference-audio').find(item => item.assetId === sampleId)
      if (!sample) throw new Error('voiceSampleMissing')
      profile = { ...profile, kind: 'clone', primaryReferenceAssetId: sample.assetId, representations: [sample] }
    }
    const previous = (await library.bindings(profileId, revision)).find(binding => binding.accountScope === scope && binding.modelIds.includes(modelId))
    const adapter = provider(connection, 120000)
    if (previous && ['ready', 'processing', 'creating'].includes(previous.status)) {
      if (!previous.voiceId) throw new Error('voiceCreationNeedsReconciliation')
      const status = await adapter.inspect(previous.voiceId, modelId)
      const binding = { ...previous, revision: previous.revision + 1, status, lastVerifiedAt: new Date().toISOString() }
      await library.saveBinding(binding)
      return binding
    }
    const references = profile.representations.filter(item => item.kind === 'reference-audio')
    const reference = profile.primaryReferenceAssetId ? references.find(item => item.assetId === profile.primaryReferenceAssetId)
      : references.length === 1 ? references[0] : undefined
    const asset = reference ? await library.asset(reference.assetId) : undefined
    const id = crypto.randomUUID()
    const binding: TtsVoiceBinding = { schemaVersion: 1, id, revision: 1, profileId, profileRevision: revision,
      providerId: connection.service, connectionId: connection.id, accountScope: scope,
      creationKind: profile.kind,
      workspace: connection.workspace, region: connection.region, endpoint: connection.endpoint,
      apiFamily: connection.service === 'dashscope-tts' ? dashscopeVoiceApiModel(modelId, profile.kind) : `${connection.service}:voice-v1`, modelIds: [modelId], status: 'creating',
      createdAt: new Date().toISOString(), sourceAssetHashes: asset ? [asset.sha256] : [],
      ...(connection.service === 'minimax-tts' && profile.kind !== 'design' ? { voiceId: 'nola_' + id.replaceAll('-', '') } : {}),
    }
    await library.saveBinding(binding)
    let result
    try {
      result = await adapter.create({ profile, modelId, voiceId: binding.voiceId ?? id, previewText, language,
        reference: asset ? { asset, data: byteBuffer.from((await library.audio(asset.id)).split(',')[1], 'base64'), transcript: reference?.transcript } : undefined })
    } catch (error) {
      if (error instanceof ProviderVoiceError && (error.status === undefined || [400, 401, 402, 403, 404, 422, 429].includes(error.status))) {
        await library.saveBinding({ ...binding, revision: 2, status: 'failed' })
      }
      throw error
    }
    const next = { ...binding, revision: 2, voiceId: result.voiceId, status: result.status,
      activationDeadline: result.activationDeadline, lastVerifiedAt: new Date().toISOString() }
    await library.saveBinding(next)
    if (result.sample) await invoke('voices:sample', [profileId, revision, result.sample.toString('base64'), previewText])
    return next
  }

  const prepare = async (profileId: string, revision: number, binding: string, text: string, language: string) => {
    const connection = workspaceSpeechConnection(settings.modelWorkspace, 'tts', binding)
    const model = connection && workspaceSpeechModel(connection, binding)
    if (!connection || !model) throw new Error('voicePreparationUnsupported')
    const profile = await library.profile(profileId, revision)
    const capability = await capabilities(binding)
    if (!profile || profile.deletedAt) throw new Error('voicePreparationUnsupported')
    const strategy = profile.kind === 'design' && !profile.lockedSampleAssetId ? 'design' : 'clone'
    if ((strategy === 'design' ? capability.supports.voiceDesign : capability.supports.cloning) !== true) throw new Error('voicePreparationUnsupported')
    if (strategy === 'design' && profile.representations.find(item => item.kind === 'design-recipe')?.authoringModelBinding !== binding) throw new Error('voiceAuthoringModelMismatch')
    const scope = await scopeFor(connection)
    const identity = JSON.stringify([profileId, revision, model.id, scope])
    const current = pending.get(identity)
    if (current) return current
    const operation = create(profileId, revision, model.id, connection, text, language, scope, strategy)
      .finally(() => pending.delete(identity))
    pending.set(identity, operation)
    return operation
  }

  const refreshBinding = async (profileId: string, revision: number, bindingId: string, remove = false) => {
    const binding = (await library.bindings(profileId, revision)).find(item => item.id === bindingId)
    const connection = settings.modelWorkspace?.connections.find(item => item.id === binding?.connectionId)
    if (!binding?.voiceId || !connection) throw new Error('voiceBindingMissing')
    if (await scopeFor(connection) !== binding.accountScope) throw new Error('voiceAccountChanged')
    const adapter = provider(connection)
    if (remove) {
      const profile = await library.profile(profileId, revision)
      if (!profile) throw new Error('voiceMissing')
      await adapter.remove(binding.voiceId, binding.creationKind ?? profile.kind, binding.modelIds[0])
    }
    const status = remove ? 'deleted' as const : await adapter.inspect(binding.voiceId, binding.modelIds[0])
    const next = { ...binding, revision: binding.revision + 1, status, lastVerifiedAt: new Date().toISOString() }
    await library.saveBinding(next)
    return next
  }
  const addProviderVoice = async (binding: string, voiceId: string, name: string) => {
    const connection = workspaceSpeechConnection(settings.modelWorkspace, 'tts', binding)
    const model = connection && workspaceSpeechModel(connection, binding)
    if (!connection || !model || !(await capabilities(binding, false, undefined, true)).voiceRegistration?.inspect) throw new Error('voicePreparationUnsupported')
    const scope = await scopeFor(connection)
    async function existingVoice() {
      for (const profile of await library.list()) {
        if (profile.deletedAt) continue
        if ((await library.bindings(profile.id, profile.revision)).some(item => item.accountScope === scope
          && item.modelIds.includes(model!.id) && item.voiceId === voiceId && ['ready', 'processing'].includes(item.status))) return profile
      }
    }
    const existing = await existingVoice()
    if (existing) return existing
    const status = await provider(connection).inspect(voiceId, model.id)
    if (!['ready', 'processing'].includes(status)) throw new Error('voiceBindingUnavailable')
    const concurrent = await existingVoice()
    if (concurrent) return concurrent
    const now = new Date().toISOString(), profileId = crypto.randomUUID(), bindingId = crypto.randomUUID()
    return library.save({ schemaVersion: 1, id: profileId, revision: 1, name, kind: 'imported',
      representations: [{ kind: 'provider-voice', providerId: connection.service, voiceId, modelIds: [model.id] }], createdAt: now, updatedAt: now }, undefined,
      { schemaVersion: 1, id: bindingId, revision: 1, profileId, profileRevision: 1, providerId: connection.service,
        connectionId: connection.id, accountScope: scope, region: connection.region, workspace: connection.workspace,
        endpoint: connection.endpoint, apiFamily: `${connection.service}:voice-v1`, voiceId, modelIds: [model.id],
        status: status === 'ready' ? 'ready' : 'processing', sourceAssetHashes: [], createdAt: now, lastVerifiedAt: now })
  }
  const infer = async (input: DirectModelRequest, { inspect = false, save = true, externalPermit }: {
    inspect?: boolean; save?: boolean; externalPermit?: string
  } = {}) => {
    const binding = normalizeModelBinding('tts', input.model) || followGatewayBinding(settings, 'tts')
    const connection = workspaceSpeechConnection(settings.modelWorkspace, 'tts', binding)
    const model = connection && workspaceSpeechModel(connection, binding)
    if (inspect) {
      const voiceInventory = binding.startsWith('resource:')
        ? (await capabilities(binding, true)).presetVoices
        : await orchestrator.inventory(binding)
      return { text: '', voiceInventory, voices: voiceInventory.map(item => item.id) }
    }
    const voiceRef = selectTtsVoiceRef(input.voiceRef,
      input.voice ? migrateLegacyVoice(input.voice, binding).voiceRef : undefined,
      settings.synthesis.voiceRef || settings.synthesis.voice ? synthesisVoiceRef(settings, binding) : undefined,
      model?.tts?.defaultVoiceRef ?? (binding.startsWith('resource:') ? settings.modelWorkspace?.localTts?.[binding.slice('resource:'.length)]?.defaultVoiceRef : undefined))
    if (voiceRef.kind === 'preset' && binding.startsWith('resource:') && !localInventories.has(binding)) {
      await capabilities(binding, true)
    }
    const resolved = await orchestrator.resolve({ schemaVersion: 1, requestId: input.id, modelBinding: binding, voiceRef,
      text: input.text ?? '', targetLanguage: input.target || settings.translation.targetLanguage, controls: input.controls, output: input.output })
    const generation = save ? await invoke('voices:enqueue', [resolved]) : undefined
    try {
      const { conditioning } = resolved
      const request: DirectModelRequest = {
        ...input, model: binding, target: resolved.targetLanguage, voiceRef: resolved.voiceRef, conditioning,
        voice: conditioning.kind === 'preset' || conditioning.kind === 'provider-voice' ? conditioning.voiceId : '',
        audio: conditioning.kind === 'reference-audio' ? await library.audio(conditioning.assetId) : undefined,
      }
      const { gatewaySpeech } = await import('./gateway')
      const result = await gatewaySpeech(invoke, settings, request,
        externalPermit ? { kind: 'external', permit: externalPermit } : { kind: 'desktop' })
      if (!result.audio) throw new Error('ttsNoAudio')
      if (save) await invoke('voices:finish', [generation, result.audio])
      return { text: resolved.text, audio: result.audio }
    } catch (error) {
      if (save) await invoke('voices:finish', [generation, null, error instanceof Error ? error.message : 'ttsFailed']).catch(console.error)
      throw error
    }
  }
  return { capabilities, orchestrator, prepare, refreshBinding, addProviderVoice, infer }
}

export async function voiceInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  const library = libraryFor(invoke)
  const [a, b, c, d, e] = args
  switch (channel) {
    case 'voices:profile':
    case 'voices:asset':
      return invoke(channel, args)
    case 'voices:list': return library.list()
    case 'voices:save': return library.save(ttsVoiceProfileSchema.parse(a), revisionSchema.optional().parse(b))
    case 'voices:delete': return invoke(channel, [voiceAssetIdSchema.parse(a), revisionSchema.parse(b)])
    case 'voices:audio': return library.audio(voiceAssetIdSchema.parse(a))
    case 'voices:import-audio': return invoke(channel, [voiceAssetIdSchema.parse(a), z.enum(['reference', 'sample', 'consent']).parse(b)])
    case 'voices:bindings': return library.bindings(voiceAssetIdSchema.parse(a), revisionSchema.parse(b))
  }
  const runtime = await voiceRuntime(invoke)
  switch (channel) {
    case 'model-gateway:speech': {
      const input = directModelRequestSchema.parse(a)
      if (input.kind !== 'tts') throw new Error('invalidConfiguration')
      if (!b && input.model.startsWith('cloud:')) {
        // The public gateway converts the provider's native audio to the requested format.
        if (input.output?.format && !(await runtime.capabilities(input.model, false, undefined, true)).outputFormats.includes(input.output.format)) {
          input.output = undefined
        }
        if (!input.voice && !input.voiceRef) input.voiceRef = { kind: 'engine-default' }
      }
      return runtime.infer(input, { inspect: b === true, externalPermit: z.string().uuid().parse(c) })
    }
    case 'voices:read': return runtime.infer(directModelRequestSchema.parse(a), { save: false })
    case 'model-gateway:infer': return runtime.infer(directModelRequestSchema.parse(a), { inspect: b === true })
    case 'voices:capabilities': return runtime.capabilities(bindingSchema.parse(a), z.boolean().optional().parse(b),
      z.string().min(1).max(256).optional().parse(c), false, z.boolean().optional().parse(d))
    case 'voices:compatibility': return runtime.orchestrator.compatibility(bindingSchema.parse(a), languageSchema.nullable().parse(b),
      z.array(ttsVoiceRefSchema).max(2000).parse(c), z.enum(['synthesis', 'realtime']).optional().parse(d))
    case 'voices:add-provider-voice': return runtime.addProviderVoice(bindingSchema.parse(a), z.string().trim().min(1).max(512).parse(b), z.string().trim().min(1).max(256).parse(c))
    case 'voices:refresh-binding': return runtime.refreshBinding(voiceAssetIdSchema.parse(a), revisionSchema.parse(b),
      voiceAssetIdSchema.parse(c), z.boolean().optional().parse(d))
    case 'voices:prepare': return runtime.prepare(voiceAssetIdSchema.parse(a), revisionSchema.parse(b), bindingSchema.parse(c),
      z.string().min(1).max(1000).parse(d), languageSchema.parse(e))
    case 'voices:preview': {
      const model = bindingSchema.parse(a)
      const ref = ttsVoiceRefSchema.parse(b)
      const profile = ref.kind === 'profile' ? await library.profile(ref.profileId, ref.revision) : undefined
      const target = ttsPreviewLanguage(languageSchema.optional().parse(d), profile, await runtime.capabilities(model), ref)
      const result = await runtime.infer({ id: crypto.randomUUID(), kind: 'tts', model, voiceRef: ref, text: z.string().min(1).max(2000).parse(c), target })
      if (!result.audio) throw new Error('ttsNoAudio')
      return result.audio
    }
    default: throw new Error('invalidConfiguration')
  }
}
