import { cloudModelListRequestSchema } from '../shared/cloud-model-tools'
import { chatGptPlanRequest } from '../shared/chatgpt-plan'
import { modelCardExcerpt } from '../shared/hub-model-card'
import { workspaceActionSchema } from '../shared/agent-workspace'
import { storeInvoke } from './stores/adapter'
import { comicInvoke } from './comic'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>

const cards = new Map<string, { expires: number; request: Promise<string> }>()
let mirror: Promise<boolean> | undefined
async function modelCard(invoke: Invoke, repo: unknown, ref: unknown) {
  if (typeof repo !== 'string' || repo.length > 256 || !/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repo)) {
    throw new Error('模型仓库名无效')
  }
  if (ref !== undefined && ref !== null && (typeof ref !== 'string' || !/^[a-f0-9]{40}$/i.test(ref))) throw new Error('模型版本无效')
  const key = repo + '@' + (ref ?? 'main')
  const existing = cards.get(key)
  if (existing && existing.expires > Date.now()) return existing.request
  const request = (async () => {
    const { network } = await storeInvoke('app:get-settings', [], invoke) as import('../shared/settings').AppSettings
    if (network.useHuggingFaceMirror) mirror ??= invoke('app:is-mainland-china', []).then(Boolean, () => false)
    return modelCardExcerpt(await invoke('hub:model-card', [repo, ref, network.useHuggingFaceMirror && await mirror]) as string)
  })()
  cards.set(key, { expires: Date.now() + 600_000, request })
  if (cards.size > 128) cards.delete(cards.keys().next().value!)
  request.catch(() => { if (cards.get(key)?.request === request) cards.delete(key) })
  return request
}

export async function workbenchInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  switch (channel) {
    case 'hub:model-card':
      return modelCard(invoke, args[0], args[1])
    case 'cloud-model:list':
      return invoke(channel, [cloudModelListRequestSchema.parse(args[0])])
    case 'cloud-model:chatgpt-plan':
      return invoke(channel, [chatGptPlanRequest.parse(args[0])])
    case 'app:agent-workspace':
      return invoke(channel, [workspaceActionSchema.parse(args[0])])
    case 'language-model:comics':
      return comicInvoke('comic:list', [], invoke)
    case 'document:print-text':
      return (await import('./workbench/pdf')).printDocumentText(args[0], invoke)
    default:
      return invoke(channel, args)
  }
}
