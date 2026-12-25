import { invoke as native } from '@tauri-apps/api/core'
import { normalizeThrownError } from '../shared/ipc-error'
import { inspectVideo, processVideo } from './video-media'
import { styledCaptions } from '../shared/video-captions'
import { videoDigest as digest, eligibleVideoRow, translateVideoProject, type VideoServices } from '../shared/video-review'
import type { MeetingMeta, MeetingRecognition, RecordingImport } from '../shared/contracts'
import { cue, defaultVideoOptions, videoRequestSchema, type VideoProgress } from '../shared/video-translation'
import type { DirectModelResult } from '../shared/agent-workspace'
import { NO_TRANSLATION_LANGUAGE, type AppSettings } from '../shared/settings'
import type { GlossaryDocument } from '../shared/glossary'
import { sceneWordRules, type WordRulesDocument } from '../shared/word-rules'
import { activeRules, type TextProcessingConfig } from '../shared/text-processing'
import { storeInvoke } from './stores/adapter'
import { textProcessing } from './text-prepare'
import { gatewayRequest } from './gateway'
import { followGatewayBinding } from '../shared/model-policy'
import { synthesisVoiceRef } from '../shared/tts/settings-migration'
import { missing, parseSubtitles, restoreLrcRepeats, writeSubtitles } from '../shared/video-subtitles'
import { maskVideoCue, type VideoCue, type VideoRequest } from '../shared/video-translation'
import {
  outputName, summarize, switchTrack, videoCommandSchema, videoProjectSchema,
  type JobSummary, type VideoCommand, type VideoMemory, type VideoProject, type VideoReply, type VideoUpdate,
} from '../shared/video-jobs'

function jobFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (message === 'VIDEO_MEDIA') return 'media'
  if (message === 'VIDEO_ENCODING') return 'encoding'
  if (message === 'VIDEO_WRITE') return 'storage'
  if (/\b(?:401|403)\b|unauthori[sz]ed|invalid[_ -]?(api[_ -]?)?key/i.test(message)) return 'auth'
  const { supportCode } = normalizeThrownError(error)
  return supportCode === 'ERR-999' ? 'failed' : supportCode
}

interface Entry {
  project: VideoProject
  summary: JobSummary
  hash?: string
  attempt?: string
  segments?: VideoCue[]
  segmentKey?: string
  outputs: Record<string, string>
}

function requestFor(p: VideoProject, services: VideoServices, action: VideoRequest['action']): VideoRequest {
  const settings = services.getSettings()
  const options = { ...p.options }
  for (const kind of ['mt', 'asr', 'tts'] as const) options[kind] ||= followGatewayBinding(settings, kind)
  options.splitModel ||= followGatewayBinding(settings, 'llm')
  options.voice ??= synthesisVoiceRef(settings, options.tts)
  return { action, id: crypto.randomUUID(), source: p.source, target: p.target, cues: p.cues, options }
}

function mergeJobRows(current: VideoProject, patch: VideoProject) {
  const merge = (language: string, rows: VideoCue[]) => {
    const saved = new Map(switchTrack(current, language).cues.map(row => [row.id, row]))
    return rows.map(row => {
      const prior = saved.get(row.id)
      return prior && prior.source === row.source && (prior.revision ?? 0) >= (row.revision ?? 0) ? prior : row
    })
  }
  patch.cues = merge(patch.target, patch.cues)
  for (const lang of Object.keys(patch.tracks)) patch.tracks[lang] = merge(lang, patch.tracks[lang])
  return patch
}

function subtitleBytes(project: VideoProject, mode: VideoRequest['options']['display'], cmd: VideoCommand) {
  const doc = project.raw ? parseSubtitles(project.raw, project.encoding) : undefined
  const fmt = cmd.format ?? doc?.format ?? 'srt'
  const cues = project.cues.map(row => cmd.fallback && missing(row) && mode === 'target' ? { ...row, target: row.source } : row)
  const text = fmt === 'ass' && doc?.format !== 'ass'
    ? styledCaptions(cues, { ...project, action: 'export', options: { ...project.options, display: mode } }, 1, 960)
    : writeSubtitles(doc, cues, mode, fmt, project.options.targetFirst)
  if (!text.trim()) throw new Error('VIDEO_EMPTY_FILE')
  const encoding = cmd.utf8 ? 'utf-8' : project.encoding ?? 'utf-8'
  return { text, fmt, encoding }
}

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
const active = new Map<string, AbortController>()
const items = new Map<string, Entry>()
let loaded: Promise<void> | undefined
let writing = Promise.resolve()

async function upload(file: File, invoke: Invoke, recording = false) {
  const token = await invoke('video:import', [{ name: file.name, size: file.size, recording }]) as string
  try {
    const chunk = 4 * 1024 * 1024
    for (let offset = 0; offset < file.size; offset += chunk) {
      const data = await file.slice(offset, offset + chunk).arrayBuffer()
      await native('video_stage', data, { headers: { 'x-upload': token } })
    }
    return recording ? token : await invoke('video:complete', [token]) as string
  } catch (error) {
    await invoke('video:discard', [token]).catch(console.error)
    throw error
  }
}

function recordingProgress(onProgress: MeetingRecognition['onProgress']) {
  return ({ stage, done, total }: VideoProgress) => {
    if (stage === 'speaker') onProgress?.({ stage: 'identifyingSpeakers' })
    if (stage === 'asr' || stage === 'mt') {
      onProgress?.({ stage: stage === 'asr' ? 'transcribing' : 'translating', current: done + 1, total })
    }
    if (stage === 'output') onProgress?.({ stage: 'savingTranscript' })
  }
}

export async function importRecording(invoke: Invoke, file: File, options: RecordingImport): Promise<MeetingMeta> {
  const services = await createServices(invoke)
  if (await services.videoActivity?.()) throw new Error('FEATURE_CONFLICT:meeting')
  const settings = services.getSettings()
  const asr = followGatewayBinding(settings, 'asr')
  const translate = options.target !== NO_TRANSLATION_LANGUAGE
  const mt = translate ? followGatewayBinding(settings, 'mt') : ''
  if (!asr || translate && !mt) throw new Error('MEETING_UNAVAILABLE')
  const request = videoRequestSchema.parse({
    id: crypto.randomUUID(), action: translate ? 'translate' : 'recognize', cues: [],
    source: options.source, target: options.target,
    options: { ...defaultVideoOptions, speaker: options.speaker, asr, mt },
  })
  const uploadToken = await upload(file, invoke, true)
  try {
    const title = file.name.replace(/\.[^.]+$/, '').trim() || file.name
    const { record } = await processVideo(request, { uploadToken, title }, undefined, {
      ...services, invoke, progress: recordingProgress(options.onProgress),
    }, new AbortController().signal)
    if (!record) throw new Error('MEETING_UNAVAILABLE')
    return record
  } finally {
    await invoke('video:discard', [uploadToken]).catch(console.error)
  }
}

async function load(invoke: Invoke) {
  const list = await invoke('video:list', []) as Entry[]
  for (const entry of list) {
    const project = videoProjectSchema.parse(entry.project)
    if (project.raw?.includes('][')) {
      const doc = parseSubtitles(project.raw, project.encoding)
      if (doc.format === 'lrc') {
        const restored = restoreLrcRepeats(doc, project.cues)
        if (restored !== project.cues) {
          project.cues = restored
          const { state, languages, outputs, failed } = entry.summary
          entry.summary = { ...entry.summary, ...summarize(project, state, languages, outputs, failed) }
        }
        for (const tracks of [project.tracks, project.previous, project.hiddenRows ?? {}]) {
          for (const language of Object.keys(tracks)) tracks[language] = restoreLrcRepeats(doc, tracks[language])
        }
      }
    }
    entry.project = project
    if (entry.summary.state === 'running') {
      entry.summary.state = 'paused'
      entry.summary.pending = true
    }
    items.set(entry.project.id, entry)
  }
}

async function createServices(invoke: Invoke): Promise<VideoServices> {
  const settings = await storeInvoke('app:get-settings', [], invoke) as AppSettings
  const processing = () => storeInvoke('text-processing:snapshot', [], invoke) as Promise<TextProcessingConfig>
  return {
    getSettings: () => settings,
    videoActivity: async () => Boolean(await invoke('engine:session-snapshot', [])),
    videoWordRules: () => storeInvoke('word-rules:snapshot', [], invoke) as Promise<WordRulesDocument>,
    videoGlossary: () => storeInvoke('glossary:snapshot', [], invoke) as Promise<GlossaryDocument>,
    videoProcessing: processing,
    videoPrepare: async (scene, request, signal, document) => textProcessing(invoke, document ?? await processing()).prepare(scene, request, signal),
    async infer(request, signal) {
      signal.throwIfAborted()
      const abort = () => { void gatewayRequest('app:language-model:cancel', [request.id], invoke).catch(console.error) }
      signal.addEventListener('abort', abort, { once: true })
      try {
        const result = await gatewayRequest('model-gateway:request', [request, false], invoke) as DirectModelResult
        signal.throwIfAborted()
        return result
      } finally {
        signal.removeEventListener('abort', abort)
      }
    },
    async generate(model, prompt, system, signal) {
      signal.throwIfAborted()
      if (model.startsWith('custom:')) {
        const { gatewayGenerate } = await import('./gateway')
        return gatewayGenerate(invoke, settings, model, [{ role: 'system', content: system }, { role: 'user', content: prompt }], signal)
      }
      const body = { messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }
      const result = await invoke('model-gateway:infer', [{ kind: 'llm', model, body }]) as { choices: { message: { content: string } }[] }
      signal.throwIfAborted()
      return result.choices[0].message.content
    },
  }
}

// 从录音重新分段，不使用原字幕、旧说话人或视频项目缓存。
export async function recognizeRecording(invoke: Invoke, id: string, options: MeetingRecognition) {
  const meta = await invoke('meeting:get', [id]) as MeetingMeta | null
  if (!meta?.audioFile || meta.state === 'running') throw new Error('MEETING_AUDIO_UNAVAILABLE')
  const services = await createServices(invoke)
  if (await services.videoActivity?.()) throw new Error('FEATURE_CONFLICT:meeting')
  const request = videoRequestSchema.parse({
    id: crypto.randomUUID(), action: options.target === NO_TRANSLATION_LANGUAGE ? 'recognize' : 'translate', cues: [],
    source: meta.sourceLanguage || 'auto', target: options.target,
    options: { ...defaultVideoOptions, speaker: true, asr: options.asr, mt: options.mt },
  })
  const { cues } = await processVideo(request, { meetingId: id }, undefined, {
    ...services, invoke, progress: recordingProgress(options.onProgress),
  }, new AbortController().signal)
  options.onProgress?.({ stage: 'savingTranscript' })
  return invoke('meeting:replace-transcript', [id, {
    revision: meta.transcriptRevision ?? 0, editVersion: meta.editVersion ?? 0,
    target: request.target, cues: cue.array().min(1).max(100000).parse(cues),
  }])
}

export async function videoInvoke(args: unknown[], invoke: Invoke): Promise<VideoReply> {
  const [raw, input] = args
  const file = input instanceof File ? input : undefined
  const send = (event: string, data: unknown) => { void invoke(event, [data]).catch(console.error) }
  const memory = () => invoke('video:memory', []) as Promise<VideoMemory[]>
  const projects = () => [...items.values()].reverse().map(({ project: { id, name } }) => ({ id, name }))
  const response = async (entry: Entry): Promise<VideoReply> => ({
    project: structuredClone(entry.project), summary: structuredClone(entry.summary), memory: await memory(),
    projects: projects(),
    mediaUrl: entry.hash ? await invoke('video:media', [entry.hash]).catch(() => undefined) as string | undefined : undefined,
  })
  const save = (entry: Entry, changes?: Omit<VideoUpdate, 'summary'>) => {
    const { project, summary } = entry
    entry.summary = { ...summary, ...summarize(project, summary.state, summary.languages, summary.outputs, summary.failed) }
    const args = structuredClone([entry, { summary: entry.summary, ...changes }])
    const result = writing.then(async () => {
      await invoke('video:save', args)
      items.delete(project.id)
      items.set(project.id, entry)
    })
    writing = result.catch(() => {})
    return result
  }

  async function masked<T extends VideoProject | VideoRequest>(project: T) {
    const config = await services.videoProcessing?.()
    const selected = activeRules(config?.values ?? {}, 'video')
    if (!selected.mask.length) return project
    const document = await services.videoWordRules?.()
    if (!document) return project
    const rules = sceneWordRules(document, selected)
    return { ...project, cues: project.cues.map(row => maskVideoCue(row, rules, project.source, project.target)) }
  }
  async function output(entry: Entry, project: VideoProject, cmd: VideoCommand, signal: AbortSignal) {
    const snapshot = await masked(project)
    for (const mode of cmd.modes ?? [project.options.display]) {
      signal.throwIfAborted()
      const { text, fmt, encoding } = subtitleBytes(snapshot, mode, cmd)
      const name = outputName(project.name, project.target, mode, fmt)
      const result = await invoke('video:subtitle', [{ folder: cmd.folder, name, text, encoding, outputs: entry.outputs }]) as { key: string; file: string } | null
      if (!result) continue
      entry.outputs[result.key] = result.file
      entry.summary.outputs.push({ file: result.file, language: project.target, mode })
      await save(entry)
    }
  }
  function mediaServices(entry: Entry, signal: AbortSignal) {
    return {
      ...services, invoke, resume: entry.segments,
      checkpoint: async (rows: VideoCue[]) => { signal.throwIfAborted(); entry.segments = rows; await save(entry) },
      progress: (progress: import('../shared/video-translation').VideoProgress) => {
        if (signal.aborted) return
        entry.summary.progress = progress
        send('video:jobs', { summary: entry.summary })
      },
    }
  }
  async function execute(entry: Entry, cmd: VideoCommand, controller: AbortController, request: VideoRequest) {
    const { signal } = controller
    const token = entry.attempt
    const id = entry.project.id
    const valid = () => !signal.aborted && token === entry.attempt && items.get(id) === entry
    try {
      signal.throwIfAborted()
      const path = entry.hash
      if (cmd.action === 'run' && !request.cues.length) {
        if (!path) throw new Error('VIDEO_MEDIA')
        const { asr, noise, punct, speaker, splitModel } = request.options
        const segmentKey = await digest([entry.hash, request.source, asr, noise, punct, speaker, splitModel])
        if (entry.segmentKey !== segmentKey) entry.segments = undefined
        entry.segmentKey = segmentKey
        const { cues } = await processVideo(request, path, undefined, mediaServices(entry, signal), signal)
        if (!valid()) return
        const next = cues.map(row => ({ ...row, id: crypto.randomUUID() }))
        const prior = entry.project.previous[entry.project.target]
        entry.project.cues = next
        entry.segments = undefined
        await save(entry, { changes: next, replace: true, language: entry.project.target, previous: prior })
        if (cmd.recognize) { entry.summary.state = 'completed'; return }
      }
      if (cmd.action === 'render') {
        if (!path || !cmd.folder) throw new Error('VIDEO_MEDIA')
        const name = outputName(entry.project.name, request.target, 'video', request.options.container.toLowerCase())
        const { path: file } = await processVideo(await masked(request), path, { name, folder: cmd.folder }, mediaServices(entry, signal), signal)
        if (!file) throw new Error('VIDEO_WRITE')
        if (!valid()) return
        entry.summary.outputs.push({ file, language: request.target, mode: 'video' })
        entry.summary.state = 'completed'
        return
      }
      const { source, options } = request
      const language = request.target
      const snapshot = switchTrack(entry.project, language)
      const selected = cmd.selected && new Set(cmd.selected)
      const requested = selected && new Set(snapshot.cues.flatMap(row =>
        row.id && selected.has(row.id) && eligibleVideoRow(row, cmd.redo) ? [row.id] : []))
      entry.summary.current = language
      entry.summary.progress = undefined
      if (cmd.action === 'run') {
        const before = snapshot.cues
        if (cmd.redo) entry.project.previous[language] = before
        await translateVideoProject({ ...snapshot, source, options }, services, {
          signal, selected: cmd.selected, redo: cmd.redo,
          get: async key => await invoke('video:cache', [key]).catch(() => undefined) as string | undefined,
          put: async (key, text) => {
            if (valid()) await invoke('video:cache', [key, text]).catch(() => {})
          },
          publish: async changes => {
            if (!valid()) return
            const track = switchTrack(entry.project, language)
            const patch = new Map(changes.map(row => [row.id, row]))
            const accepted: VideoCue[] = []
            const updated = track.cues.map(row => {
              const next = patch.get(row.id)
              if (!next || next.revision !== row.revision || next.source !== row.source || row.locked && !cmd.redo) return row
              const value = { ...next, revision: (row.revision ?? 0) + 1 }
              accepted.push(value)
              return value
            })
            if (language === entry.project.target) entry.project.cues = updated
            else entry.project.tracks[language] = updated
            if (accepted.length) {
              entry.summary.progress = { id: entry.project.id, stage: 'mt', done: updated.filter(row => !missing(row)).length, total: updated.length }
              await save(entry, { changes: accepted, language, previous: cmd.redo ? before : undefined })
            }
          },
        })
      }
      if (!valid()) return
      const current = switchTrack(entry.project, language)
      if (cmd.folder) await output(entry, { ...current, source, options }, cmd, signal)
      if (!valid()) return
      const jobRows = requested ? current.cues.filter(row => row.id && requested.has(row.id)) : current.cues
      const incomplete = cmd.action === 'run' && jobRows.some(row => row.failed || missing(row))
      if (incomplete) entry.summary.failed.push(language)
      entry.summary.state = !incomplete ? 'completed'
        : jobRows.some(row => row.target && !row.failed && !missing(row)) ? 'partial' : 'failed'
    } catch (error) {
      if (!valid()) return
      entry.summary.state = 'failed'
      entry.summary.error = jobFailure(error)
    } finally {
      if (valid()) {
        controller.abort()
        active.delete(id)
        entry.summary.current = undefined
        entry.summary.progress = undefined
        try { await save(entry) }
        catch {
          entry.summary.state = 'paused'
          entry.summary.pending = true
          entry.summary.error = 'storage'
          send('video:jobs', { summary: entry.summary })
        }
      }
    }
  }
  const cmd = videoCommandSchema.parse(raw)
  await (loaded ??= load(invoke).catch(error => { loaded = undefined; throw error }))
  await writing
  if (cmd.action === 'list') return { projects: projects(), memory: await memory() }
  if (cmd.action === 'current') {
    const recent = () => projects().find(({ id }) => items.get(id)?.summary.state !== 'cancelled')?.id
    const id = cmd.id ?? active.keys().next().value ?? recent()
    const current = id && items.get(id)
    return current ? response(current) : { projects: projects(), memory: await memory() }
  }
  if (cmd.action === 'folder') {
    const path = await invoke('video:folder', []) as string | null
    return path ? { path } : { cancelled: true }
  }
  if (cmd.action === 'terms') {
    const terms = new Map<string, { word: string; count: number; sample: string }>()
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
    const origin = cmd.id ? items.get(cmd.id)?.project.source : undefined
    for (const { project } of items.values()) for (const row of project.cues) {
      if (origin && project.source !== origin || row.protected) continue
      for (const token of segmenter.segment(row.source)) {
        if (!token.isWordLike || token.segment.length < 2 || !/\p{L}/u.test(token.segment)) continue
        const key = token.segment.toLocaleLowerCase()
        const found = terms.get(key) ?? { word: token.segment, count: 0, sample: row.source.slice(0, 160) }
        found.count++
        terms.set(key, found)
      }
    }
    return { candidates: [...terms.values()].filter(item => item.count > 1).sort((a, b) => b.count - a.count).slice(0, 100) }
  }
  if (cmd.memory && (cmd.action === 'remember' || cmd.action === 'forget')) {
    const key = await digest([cmd.memory.source, cmd.memory.target, cmd.memory.original, cmd.memory.project])
    return { memory: await invoke('video:memory', [key, cmd.action === 'forget' ? null : cmd.memory]) as VideoMemory[] }
  }
  if (cmd.action === 'save' && cmd.project) {
    const project = cmd.project
    const hash = file ? await upload(file, invoke) : undefined
    const entry = items.get(project.id)
    if ((entry?.project.version ?? 0) !== project.version) throw new Error('VIDEO_CONFLICT')
    if (hash && entry?.hash && entry.hash !== hash) throw new Error('VIDEO_MEDIA')
    if (!entry && !cmd.redo) {
      const prior = [...items.values()].reverse().find(item => {
        if (item.summary.state === 'cancelled' && !item.project.cues.length) return false
        return hash ? item.hash === hash
          : project.raw && item.project.raw === project.raw && item.project.name === project.name
      })
      if (prior) return { duplicate: prior.project.id }
    }
    project.version++
    if (file) project.media = file.name
    else project.media = entry?.project.media
    const item: Entry = entry ?? { project, summary: summarize(project, 'ready', [project.target], [], []), outputs: {} }
    const previous = item.project
    item.project = entry ? mergeJobRows(previous, project) : project
    if (item.summary.state !== 'running' && !item.summary.languages.includes(project.target)) item.summary.languages.push(project.target)
    if (file) {
      item.hash = hash
    }
    try { await save(item) }
    catch (error) { item.project = previous; throw error }
    return response(item)
  }
  let entry = cmd.id && items.get(cmd.id)
  if (!entry) throw new Error('VIDEO_MISSING')
  if (cmd.action === 'copy' || cmd.action === 'run' && cmd.recognize) {
    const project = structuredClone(entry.project)
    project.id = crypto.randomUUID()
    project.name = project.name.slice(0, 495).replace(/(\.[^.]+)?$/, ' (2)$1')
    project.version = 1
    if (cmd.recognize) {
      if (!entry.hash) throw new Error('VIDEO_MEDIA')
      project.previous = { [project.target]: project.cues }
      project.cues = []
      project.tracks = {}
      project.raw = undefined
      project.encoding = undefined
    }
    entry = { project, hash: entry.hash, summary: summarize(project, 'ready', [project.target], [], []), outputs: {} }
    if (cmd.action === 'copy') { await save(entry); return response(entry) }
  }
  const id = entry.project.id
  if (cmd.action === 'open') return response(entry)
  if (cmd.action === 'cancel' || cmd.action === 'pause') {
    active.get(id)?.abort()
    active.delete(id)
    entry.summary.state = cmd.action === 'pause' ? 'paused' : 'cancelled'
    entry.summary.pending = cmd.action === 'pause' && (!!entry.summary.current || entry.summary.progress?.stage === 'tts' || entry.summary.progress?.stage === 'asr')
    entry.summary.current = undefined
    entry.summary.progress = undefined
    entry.summary.error = undefined
    await save(entry)
    return {}
  }
  const services = await createServices(invoke)
  if (cmd.action === 'preview' || cmd.action === 'wave') {
    if (!entry.hash) throw new Error('VIDEO_MEDIA')
    const request = requestFor(await masked(entry.project), services, 'export')
    return inspectVideo(invoke, entry.hash, request, cmd.action === 'preview' ? cmd.at ?? 0 : undefined)
  }
  if (cmd.action === 'clean' && cmd.selected?.length) {
    const { source, target, cues, options } = entry.project
    const ids = new Set(cmd.selected)
    const signal = AbortSignal.timeout(180000)
    const config = await services.videoProcessing?.()
    const suggestions: VideoCue[] = []
    for (const row of cues) {
      if (!ids.has(row.id!) || row.protected || row.failed || row.locked || !row.target) continue
      const prepared = await services.videoPrepare?.('video', { source, target, text: row.source, model: options.mt }, signal, config)
      const text = prepared ? await prepared.finish(row.target) : row.target
      const lines = text.split('\n').filter(line => !cmd.notes || !/^[\s♪♫♬]+$/.test(line))
      suggestions.push({ ...row, target: lines.map(line => line.replace(/([!?！？])\1+/g, '$1').trim()).join('\n') })
    }
    return { suggestions }
  }
  if (cmd.action === 'compare' && cmd.model && cmd.selected?.length) {
    const project = entry.project
    const options = { ...project.options, mt: cmd.model }
    const suggestions: VideoCue[] = []
    await translateVideoProject({ ...project, options }, services, {
      signal: AbortSignal.timeout(180000), selected: cmd.selected, redo: true,
      get: () => undefined, put: () => {}, publish: rows => suggestions.push(...rows.filter(row => !row.failed)),
    })
    return { suggestions }
  }
  if (!['run', 'render', 'export'].includes(cmd.action) || active.size) throw new Error('VIDEO_BUSY')
  if (cmd.action !== 'run' && !entry.project.cues.length && (cmd.action !== 'render' || entry.project.options.dub || entry.project.options.embed !== 'none')) throw new Error('VIDEO_NO_SUBTITLES')
  // Freeze the job settings when processing starts. Subtitle revisions still merge into the live project.
  const request = requestFor(entry.project, services, cmd.action === 'run' ? entry.project.cues.length ? 'translate' : 'recognize' : 'export')
  const controller = new AbortController()
  entry.attempt = crypto.randomUUID()
  entry.summary = summarize(entry.project, 'running', [request.target], entry.summary.outputs, [])
  active.set(id, controller)
  try { await save(entry) } catch (error) { active.delete(id); throw error }
  void execute(entry, cmd, controller, request)
  return cmd.recognize ? response(entry) : { summary: structuredClone(entry.summary) }
}
