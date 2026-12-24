import { z } from 'zod'
import { applySettingsPatch, normalizeSettings } from '../../shared/settings-normalization'
import { settingsPatchSchema } from '../../shared/settings-schema'
import type { AppSettingsPatch } from '../../shared/settings'
import type { SceneRules } from '../../shared/text-processing'
import { parseValues, configSchema, updateTextSettings } from '../../shared/text-settings'
import { meetingMinutes, recordEdit, recordInput, exportOptions, projectExport } from '../../shared/meeting-record'
import { exportMarkdown, exportSrt, exportText, exportWebVtt } from '../../shared/meeting-export'
import type { CaptionSegment, MeetingMeta } from '../../shared/contracts'
import { resolveUiLanguage } from '../../shared/languages'
import { prewarmConfigFrom } from '../../shared/prewarm'
import { resolveSessionModelBindings } from '../../shared/model-gateway'
import { sessionConfigSchema } from '../../shared/schemas'
import { supportsIntermediateTranslation, translationOptionsOf } from '../../shared/cloud-config'
import { desktopText } from '../../shared/i18n/desktop'
import { emptyGlossary, glossaryMutationSchema, glossaryTestSchema } from '../../shared/glossary'
import { resolveGlossaryTerms } from '../../shared/glossary-match'
import { applyGlossaryMutation, validateGlossaryIdentities } from '../../shared/glossary-mutation'
import {
  wordRulesDocumentSchema, wordRuleMutationSchema, wordRuleTestSchema, applyWordRuleMutation,
  emptyWordRules, validateWordRuleIdentities, resolveWordRules,
} from '../../shared/word-rules'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
const words = z.object({
  separateMeetingScope: z.boolean().optional(),
  document: wordRulesDocumentSchema,
  operations: z.array(z.object({ id: z.string().uuid(), request: z.string() })).max(100),
}).strict()

// Writes are serialized per window. Rust checks the saved version across windows before committing.
let writes = Promise.resolve()
function update<T>(action: () => Promise<T>) {
  const result = writes.then(action)
  writes = result.then(() => {}, () => {})
  return result
}

async function settings(invoke: Invoke) {
  const result = await invoke('app:get-settings', []) as {
    value: unknown
    version: string
    videoCaptions?: ReturnType<typeof normalizeSettings>['videoCaptions']
  }
  const current = normalizeSettings(result.value, path => /^(?:[\\/]|[a-z]:[\\/])/i.test(path))
  if (result.videoCaptions) current.videoCaptions = result.videoCaptions
  return { current, version: result.version }
}

function replay(operations: Array<{ id: string; request: string }>, request: { operationId: string }) {
  const existing = operations.find(item => item.id === request.operationId)
  if (existing && existing.request !== JSON.stringify(request)) throw new Error('conflict')
  return !!existing
}

async function glossary(invoke: Invoke, channel: string, raw?: unknown) {
  const { savedSchema, syncGameLibraries, bundles } = await import('../../shared/glossary-seed')
  const stored = await invoke('glossary:snapshot', [])
  const state = savedSchema.parse(stored ?? { document: emptyGlossary(), operations: [] })
  await syncGameLibraries(state)
  validateGlossaryIdentities(state.document)
  if (channel === 'glossary:snapshot') return state.document
  if (channel === 'glossary:test') return resolveGlossaryTerms(state.document, glossaryTestSchema.parse(raw))
  const request = glossaryMutationSchema.parse(raw)
  if (replay(state.operations, request)) return state.document
  const document = applyGlossaryMutation(state.document, request)
  const deleted = new Set(state.deletedGameLibraries)
  for (const bundle of bundles) {
    if (document.libraries.some(item => item.id === bundle.id)) deleted.delete(bundle.id)
    else if (state.document.libraries.some(item => item.id === bundle.id)) deleted.add(bundle.id)
  }
  const saved = await invoke(channel, [JSON.stringify(request), document, [...deleted]])
  if (request.command.action === 'deleteLibrary') await removeLibrarySelection(invoke, request.command.libraryId, ['glossary'])
  return saved
}

async function wordRules(invoke: Invoke, channel: string, raw: unknown) {
  const stored = await invoke('word-rules:snapshot', [])
  const state = words.parse(stored ?? { document: emptyWordRules(), operations: [] })
  validateWordRuleIdentities(state.document)
  if (channel === 'word-rules:snapshot') return state.document
  if (channel === 'word-rules:test') return resolveWordRules(state.document, wordRuleTestSchema.parse(raw))
  const request = wordRuleMutationSchema.parse(raw)
  if (replay(state.operations, request)) return state.document
  const saved = await invoke(channel, [JSON.stringify(request), applyWordRuleMutation(state.document, request)])
  if (request.command.action === 'deleteLibrary') await removeLibrarySelection(invoke, request.command.libraryId, ['mask', 'protect'])
  return saved
}

async function textConfig(invoke: Invoke) {
  const raw = await invoke('text-processing:snapshot', [])
  const doc = configSchema.parse(raw ?? { revision: 0, values: {} })
  return { ...doc, values: parseValues(doc.values) }
}

async function removeLibrarySelection(invoke: Invoke, id: string, groups: ('glossary' | 'mask' | 'protect')[]) {
  const { revision, values } = await textConfig(invoke)
  let changed = false
  for (const [key, value] of Object.entries(values)) {
    if (!key.startsWith('sceneRules:')) continue
    const rules = value as SceneRules
    for (const group of groups) {
      if (!rules[group].includes(id)) continue
      rules[group] = rules[group].filter(item => item !== id)
      changed = true
    }
  }
  if (changed) await invoke('text-processing:save', [{ revision: revision + 1, values }])
}

async function exportMeeting(invoke: Invoke, [id, format, options]: unknown[]) {
  const meta = await invoke('meeting:get', [id]) as MeetingMeta | null
  if (!meta) throw new Error('MEETING_NOT_FOUND')
  if (options && typeof options === 'object' && 'document' in options) {
    const { document, content } = z.object({
      document: z.enum(['minutes', 'transcript']), content: z.string().min(1).max(16000000),
    }).parse(options)
    return invoke('meeting:export', [id, z.enum(['md', 'txt']).parse(format), content, document])
  }
  if (meta.untimed && (format === 'srt' || format === 'vtt')) throw new Error('MEETING_NO_TIMING')
  const rows = await invoke('meeting:read', [id]) as CaptionSegment[]
  const selected = options ? projectExport(rows, exportOptions.parse(options)) : rows
  if (options && !selected.length) throw new Error('MEETING_EMPTY_SELECTION')
  const content = format === 'srt' ? exportSrt(selected) : format === 'vtt' ? exportWebVtt(selected)
    : format === 'md' ? exportMarkdown(selected, meta.untimed) : exportText(selected)
  return invoke('meeting:export', [id, format, content])
}

export async function storeInvoke(channel: string, args: unknown[], invoke: Invoke): Promise<unknown> {
  switch (channel) {
    case 'engine:prewarm-models':
      await writes
      return invoke(channel, [prewarmConfigFrom((await settings(invoke)).current)])
    case 'engine:start-session': {
      await writes
      const { current } = await settings(invoke)
      const config = resolveSessionModelBindings(sessionConfigSchema.parse(args[0]))
      config.compute = current.compute
      config.max_segment_ms = current.recognition.max_segment_ms ?? 10000
      config.silence_end_ms = current.recognition.silence_end_ms ?? 800
      config.outputMode ??= current.realtime?.outputMode
      config.captionsEnabled = config.outputMode !== 'speech' || (config.captionsEnabled ?? current.realtime?.captionsEnabled) !== false
      config.speechOutputDeviceId ??= current.realtime?.speechOutputDeviceId
      if (config.outputMode === 'source') config.targetLanguages = []
      if (config.targetLanguages.length > 3 || new Set(config.targetLanguages).size !== config.targetLanguages.length ||
        config.audioSource.kind === 'browserTab' || config.browserTimeline ||
        (config.speechTargetLanguage && !config.targetLanguages.includes(config.speechTargetLanguage)) ||
        (config.s2sModel && config.targetLanguages.length !== 1)) throw new Error('invalidConfiguration')
      if (config.translationProvider && !supportsIntermediateTranslation(config.translationProvider)) config.allowIntermediateTranslation = false
      if (config.translationProvider === 'cloud' && !config.translationBinding?.startsWith('mt-custom:') && current.translation.customModelId) {
        config.translationOptions = translationOptionsOf({ ...current.translation, provider: 'cloud' }, current.modelWorkspace)
      }
      return invoke(channel, [config])
    }
    case 'meeting:draft': {
      const { current } = await settings(invoke)
      const result = await invoke(channel, [...args, resolveUiLanguage(current.uiLanguage, navigator.language)])
      const [binding] = args
      if (typeof binding !== 'string' || !binding.startsWith('custom:')) return result
      const { gatewayGenerate } = await import('../gateway')
      return gatewayGenerate(invoke, current, binding, result as import('ai').ModelMessage[], AbortSignal.timeout(120_000))
    }
    case 'app:get-settings':
      await writes
      return (await settings(invoke)).current
    case 'browser:preference':
    case 'app:update-settings':
      return update(async () => {
        const patch = channel === 'browser:preference'
          ? { browserConnection: { enabled: z.boolean().parse(args[0]) } }
          : settingsPatchSchema.parse(args[0]) as AppSettingsPatch
        for (let attempt = 0; ; attempt++) {
          const { current, version } = await settings(invoke)
          try {
            return await invoke('app:update-settings', [applySettingsPatch(current, patch), version])
          } catch (error) {
            if (attempt >= 3 || (error instanceof Error ? error.message : error) !== 'conflict') throw error
          }
        }
      })
    case 'glossary:snapshot':
    case 'glossary:test':
      await writes
      return glossary(invoke, channel, args[0])
    case 'glossary:command':
      return update(() => glossary(invoke, channel, args[0]))
    case 'word-rules:snapshot':
    case 'word-rules:test':
      await writes
      return wordRules(invoke, channel, args[0])
    case 'word-rules:command':
      return update(() => wordRules(invoke, channel, args[0]))
    case 'text-processing:snapshot':
      await writes
      return textConfig(invoke)
    case 'text-processing:save':
      return update(async () => {
        const { key, value } = z.object({ key: z.string(), value: z.unknown() }).parse(args[0])
        const { document, importedLibrary } = await updateTextSettings(await textConfig(invoke), key, value,
          async id => await invoke('text-processing:vndb', [id]) as { original: string; name: string }[])
        if (importedLibrary) {
          const current = await glossary(invoke, 'glossary:snapshot') as { revision: number }
          await glossary(invoke, 'glossary:command', {
            operationId: crypto.randomUUID(), expectedRevision: current.revision,
            command: { action: 'mergeLibrary', library: importedLibrary },
          })
        }
        return invoke(channel, [document])
      })
    case 'text-processing:preview': {
      await writes
      const { text, overrides } = z.object({
        text: z.string().max(64000), overrides: z.record(z.string(), z.unknown()).optional(),
      }).parse(args[0])
      const document = await textConfig(invoke)
      Object.assign(document.values, parseValues(overrides ?? {}))
      return invoke(channel, [{ document, phase: 'preview', kind: 'preview', text }])
    }
    case 'meeting:conversation':
      return invoke(channel, [recordInput.parse(args[0])])
    case 'meeting:set-minutes':
      return invoke(channel, [args[0], meetingMinutes.parse(args[1]), args[2]])
    case 'meeting:edit':
      return invoke(channel, [args[0], recordEdit.parse(args[1])])
    case 'meeting:search': {
      const { current } = await settings(invoke)
      const language = resolveUiLanguage(current.uiLanguage, navigator.language)
      return invoke(channel, [args[0], desktopText(language, 'meeting.speaker'), desktopText(language, 'meeting.unknownSpeaker')])
    }
    case 'meeting:export':
      return exportMeeting(invoke, args)
    default:
      return invoke(channel, args)
  }
}
