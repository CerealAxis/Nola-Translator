import { invoke as native } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { customCredentialSlot, customModelsOf } from '../shared/custom-models'
import type { ResourceRecord } from '../shared/contracts'
import { buildConfiguredCloudModels, onDemandLocalModels } from '../shared/model-availability'
import { gatewayConcurrency, normalizeModelBinding, type GatewayCapability } from '../shared/model-gateway'
import { gatewayModelBinding } from '../shared/model-policy'
import type { AppSettings, CredentialProvider } from '../shared/settings'
import { storeInvoke } from './stores/adapter'
import { voiceInvoke } from './voices'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
const kinds: GatewayCapability[] = ['asr', 'mt', 'tts', 'llm', 'ocr']
let speechListener: Promise<unknown> | undefined

function attachSpeech(invoke: Invoke) {
  if (getCurrentWindow().label !== 'main') return
  return speechListener ??= listen<{ id: string; input: unknown; inspect: boolean }>('model-gateway:speech', async ({ payload }) => {
    const { id, input, inspect } = payload
    const result = await voiceInvoke('app:direct-model', [input, inspect], invoke).catch(() => null)
    await native('desktop', { channel: 'model-gateway:speech-result', args: [id, result] })
  })
}

async function catalog(invoke: Invoke) {
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const slots = new Set<CredentialProvider>(['aliyun-asr', 'minimax-asr', 'deepseek-asr', 'cloud', 'fallback-cloud', 'mimo-tts'])
  for (const model of customModelsOf(settings.translation)) slots.add(customCredentialSlot(model.id, settings.modelWorkspace))
  for (const connection of settings.modelWorkspace?.connections ?? []) slots.add(customCredentialSlot(connection.id))
  const [credentials, inventory] = await Promise.all([
    Promise.all([...slots].map(async key => [key, Boolean(await invoke('translation:has-credential', [key]).catch(() => false))] as const)),
    invoke('engine:list-resources', []).catch(() => undefined) as Promise<{ resources: ResourceRecord[] } | undefined>,
  ])
  const available = buildConfiguredCloudModels(settings, Object.fromEntries(credentials) as Record<CredentialProvider, boolean>)
  const resources = inventory?.resources ?? []
  const config = settings.modelGateway
  // Direct mode needs metadata for its selected model while the backend is still loading it.
  const index: AppSettings = { ...settings, modelGateway: { ...config, loadMode: 'on-demand' } }
  return Object.fromEntries(kinds.map(kind => {
    const binding = gatewayModelBinding(settings, kind)
    const legacy = kind === 'llm' || kind === 'ocr' ? '' : normalizeModelBinding(kind, config.externalModels?.[kind])
    const resource = resources.find(item => 'resource:' + item.resourceId === (legacy || binding))
    const models = [...onDemandLocalModels(index, resources, kind), ...available[kind]]
    return [kind, { binding, legacy, models, concurrency: gatewayConcurrency(legacy || binding, config.concurrency?.[kind], resource) }]
  }))
}

export async function gatewayInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  if (channel === 'model-gateway:status' || channel === 'model-gateway:start' || channel === 'model-gateway:sync') {
    await attachSpeech(invoke)
    args = [await catalog(invoke)]
  }
  return native('desktop', { channel, args })
}
