import { track } from './activity'
import { invoke as native } from '@tauri-apps/api/core'
import { z } from 'zod'
import { ComicTaskRunner, type ComicRequest } from '../shared/comic-jobs'
import {
  comicExportSchema, comicImportSchema, comicMutationSchema, comicRunSchema,
  comicProjectSchema, comicProjectSummarySchema, comicTaskSchema,
} from '../shared/comic'
import { translateComicPage, type ComicModelInput } from '../shared/comic-translation'
import type { DirectModelResult } from '../shared/agent-workspace'
import type { ResourceRecord } from '../shared/contracts'
import type { AppSettings } from '../shared/settings'
import type { GlossaryDocument } from '../shared/glossary'
import type { WordRulesDocument } from '../shared/word-rules'
import type { ModelGatewaySnapshot } from '../shared/model-gateway'
import type { TextProcessingConfig } from '../shared/text-processing'
import { storeInvoke } from './stores/adapter'
import { textProcessing } from './text-prepare'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
const id = z.string().uuid()
const taskControl = z.object({ id, action: z.enum(['pause', 'resume', 'cancel', 'retry']) }).strict()
let runner: ComicTaskRunner | undefined
let installingOpenCV: Promise<void> | undefined

async function requireOpenCV(invoke: Invoke, signal?: AbortSignal) {
  const component = 'python-opencv'
  const get = async () => {
    const snapshot = await invoke('engine:list-resources', []) as { resources: ResourceRecord[] }
    return snapshot.resources.find(item => item.resourceId === component)
  }
  const install = async () => {
    let record = await get()
    if (!record) throw new Error('opencvMissing')
    if (record.installed) return
    if (record.state === 'failed' || record.state === 'idle') {
      record = await invoke('engine:manage-resource', [component, 'install']) as ResourceRecord
    }
    while (record?.state === 'running') {
      await new Promise(resolve => setTimeout(resolve, 800))
      record = await get()
    }
    if (!record?.installed) throw new Error(record?.errorCode ?? 'resourceBusy')
  }
  installingOpenCV ??= install().finally(() => { installingOpenCV = undefined })
  if (!signal) return installingOpenCV
  let abort!: () => void
  const cancelled = new Promise<void>((_, reject) => { abort = () => reject(signal.reason) })
  signal.addEventListener('abort', abort, { once: true })
  try {
    await Promise.race([installingOpenCV, cancelled])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

async function signature(invoke: Invoke, settings?: AppSettings) {
  const { translation, compute, modelWorkspace } = settings ?? await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const cloudModels = modelWorkspace?.connections.filter(connection => connection.capability === 'LLM')
  const raw = JSON.stringify({ translation, compute, cloudModels, localChat: modelWorkspace?.localChat })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function glossary(invoke: Invoke) {
  return storeInvoke('glossary:snapshot', [], invoke) as Promise<GlossaryDocument>
}

function words(invoke: Invoke) {
  return storeInvoke('word-rules:snapshot', [], invoke) as Promise<WordRulesDocument>
}

function processing(invoke: Invoke) {
  return storeInvoke('text-processing:snapshot', [], invoke) as Promise<TextProcessingConfig>
}

async function translate(invoke: Invoke, input: ComicModelInput, signal: AbortSignal) {
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const current = await signature(invoke, settings)
  const document = input.textProcessingDocument ?? await processing(invoke)
  const direct = async <T = DirectModelResult>(request: { id: string }) => {
    signal.throwIfAborted()
    const cancel = () => { void invoke('app:language-model:cancel', [request.id]).catch(console.error) }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const result = await invoke('model-gateway:infer', [request, false]) as T
      signal.throwIfAborted()
      return result
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  return translateComicPage({
    settings,
    gateway: {
      snapshotWithCatalog: () => invoke('model-gateway:status', []) as Promise<ModelGatewaySnapshot>,
      infer: direct,
      async acquireLanguageModel(model) {
        return {
          async generate(text, image, system) {
            const instructions = system ? [{ role: 'system' as const, content: system }] : []
            if (model.startsWith('custom:')) {
              const { gatewayGenerate } = await import('./gateway')
              return gatewayGenerate(invoke, settings, model, [...instructions, { role: 'user', content: image
                ? [{ type: 'text', text }, { type: 'image', image: image.replace(/^data:image\/\w+;base64,/, ''), mediaType: 'image/png' }]
                : text }], signal)
            }
            const content = image ? [
              { type: 'text', text },
              { type: 'image_url', image_url: { url: image.startsWith('data:') ? image : 'data:image/png;base64,' + image } },
            ] : text
            const request = { id: crypto.randomUUID(), model, kind: 'llm', body: { messages: [...instructions, { role: 'user', content }] } }
            const response = await direct<{ choices: { message: { content: string } }[] }>(request)
            return response.choices[0]?.message.content ?? ''
          },
          release() {},
        }
      },
    },
    modelConfigSignature: () => current,
    glossary: () => glossary(invoke),
    wordRules: () => words(invoke),
    textProcessing: textProcessing(invoke, document),
  }, input, signal)
}

function queue(invoke: Invoke) {
  if (runner) return runner
  let readyForJob: string | undefined
  const request: ComicRequest = async <T>(path: string, body?: unknown, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    if (path.endsWith('/prepare') && readyForJob !== path) {
      await requireOpenCV(invoke, signal)
      readyForJob = path
    }
    const result = await invoke('comic:job', [path, body])
    signal?.throwIfAborted()
    return (path.endsWith('/complete') ? comicTaskSchema.parse(result) : result) as T
  }
  runner = new ComicTaskRunner(request, (input, signal) => translate(invoke, input, signal), () => {}, active =>
    track('comic', 'comic-translation', active ? () => runner!.stop() : undefined))
  return runner
}

async function importBook(invoke: Invoke, raw: unknown) {
  const { files, ...options } = comicImportSchema.parse(raw)
  const schema = comicProjectSchema.nullable()
  if (!files) return schema.parse(await invoke('comic:import', [options]))
  if (!files.length) return null
  const metadata = files.map(({ name, data }) => ({ name, size: data.byteLength }))
  const token = await invoke('comic:begin-import', [metadata]) as string
  try {
    const chunk = 4 * 1024 * 1024
    for (const [index, { data }] of files.entries()) {
      for (let start = 0; start < data.byteLength; start += chunk) {
        await native('stage', data.slice(start, start + chunk), {
          headers: { 'x-upload': token, 'x-file': String(index) },
        })
      }
    }
    return schema.parse(await invoke('comic:import', [options, token]))
  } catch (error) {
    await invoke('comic:discard-import', [token]).catch(console.error)
    throw error
  }
}

export async function comicInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  const raw = args[0]
  switch (channel) {
    case 'comic:list':
      return comicProjectSummarySchema.array().parse(await invoke(channel, []))
    case 'comic:quick':
      return comicProjectSchema.parse(await invoke(channel, []))
    case 'comic:open':
    case 'comic:save-quick':
      return comicProjectSchema.parse(await invoke(channel, [id.parse(raw)]))
    case 'comic:import':
      return importBook(invoke, raw)
    case 'comic:export': {
      const request = comicExportSchema.parse(raw)
      if (request.layer === 'rendered' && !['json', 'labelplus'].includes(request.kind)) await requireOpenCV(invoke)
      return invoke(channel, [request])
    }
    case 'comic:edit':
      return comicProjectSchema.parse(await invoke(channel, [comicMutationSchema.parse(raw)]))
    case 'comic:run': {
      const request = comicRunSchema.parse(raw)
      const [glossaryDocument, wordRulesDocument, textProcessingDocument, modelConfigSignature] =
        await Promise.all([glossary(invoke), words(invoke), processing(invoke), signature(invoke)])
      const task = comicTaskSchema.parse(await invoke(channel, [{
        ...request, glossaryDocument, wordRulesDocument, textProcessingDocument, modelConfigSignature,
      }]))
      queue(invoke).wake()
      return task
    }
    case 'comic:tasks': {
      const tasks = comicTaskSchema.array().parse(await invoke(channel, []))
      if (tasks.some(task => task.status === 'queued')) queue(invoke).wake()
      return tasks
    }
    case 'comic:task-control': {
      const request = taskControl.parse(raw)
      if (request.action === 'cancel') runner?.cancel(request.id)
      const task = comicTaskSchema.parse(await invoke(channel, [request]))
      queue(invoke).wake()
      return task
    }
    default:
      return invoke(channel, args)
  }
}
