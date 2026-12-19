import { useEffect, useState, useSyncExternalStore } from 'react'
import { notifyError } from '@/components/primitives/notify'
import { resolveUiLanguage, translate } from '@/i18n'
import { getBridge } from '@/store'
import { defaultLocalRules, type LocalRule, emptySceneRules, processingValues, type SceneRules, hotwordsFit, type HotwordLibrary, textProcessingErrorKey, type TextProcessingConfig, type TextProcessingResult } from '../../../../shared/text-processing'
import { optimization, pythonPre } from './text-processing-features'

export interface Rule {
  id: string
  pattern: string
  replacement: string
  regex: boolean
  escape: boolean
  caseSensitive: boolean
  wholeWord: boolean
}

export interface RuleTable {
  version?: string
  id: string
  name: string
  rules: Rule[]
}

const PREFIX = 'nola:text-processing-preview:'
let committed: TextProcessingConfig | undefined
let connection: ReturnType<typeof connect> | undefined
let version = 0
let loadSettled = false
const pending = new Map<string, { value: unknown }>()
const listeners = new Set<() => void>()

function update(config?: TextProcessingConfig) {
  if (config && (!committed || config.revision >= committed.revision)) committed = config
  version++
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function toast(issue: TextProcessingResult['issues'][number]) {
  const language = resolveUiLanguage('auto', document.documentElement.lang || navigator.language)
  const label = issue.feature === 'local-rules' ? 'suite.textPreprocess'
    : [pythonPre, ...optimization].find(feature => feature.id === issue.feature)?.label
  const reason = `suite.${textProcessingErrorKey(issue.reason)}` as const
  if (issue.reason === 'save') return notifyError(translate('errors.settingsSaveFailed', language))
  const detail = issue.feature === 'glossary' ? 'suite.syncGlossaryFailed' : reason
  notifyError(translate('notice.text', language), {
    description: [label && translate(label, language), translate(detail, language)].filter(Boolean).join('\n'),
  })
}

function connect() {
  const api = getBridge()?.textProcessing
  if (!api) return undefined
  const changed = api.onChanged(update)
  const notice = api.onError(toast)
  const ready = api.snapshot().then(update).finally(() => {
    loadSettled = true
    update()
  })
  void ready.catch(() => toast({ feature: 'settings', reason: 'load' }))
  return { api, ready, close: () => { changed(); notice() } }
}

export function initTextProcessing() {
  connection ??= connect()
}

if (import.meta.hot) import.meta.hot.dispose(() => connection?.close())

export function useTextProcessingReady() {
  useSyncExternalStore(subscribe, () => version)
  return !connection || loadSettled
}

export function readPreviewSetting<T>(name: string, fallback: T): T {
  if (pending.has(name)) return pending.get(name)!.value as T
  if (committed) return Object.hasOwn(committed.values, name) ? committed.values[name] as T : fallback
  if (connection) return fallback
  try {
    const stored = localStorage.getItem(PREFIX + name)
    if (stored !== null) return JSON.parse(stored) as T
  } catch {
    return fallback
  }
  return fallback
}

export async function writePreviewSetting(name: string, value: unknown): Promise<boolean> {
  const operation = { value }
  const api = connection?.api
  if (!api) {
    try { localStorage.setItem(PREFIX + name, JSON.stringify(value)) }
    catch {
      toast({ feature: 'settings', reason: 'save' })
      return false
    }
    update()
    return true
  }
  if (name === 'hotwordLibraries' && Object.entries(committed?.values ?? {}).some(([key, selection]) =>
    key.startsWith('sceneRules:') && !hotwordsFit(value as HotwordLibrary[], (selection as SceneRules).hotwords))) {
    notifyError(translate('suite.hotwordLimit', resolveUiLanguage('auto', document.documentElement.lang || navigator.language)))
    return false
  }
  if (name === 'localRules') {
    const previous = new Map(readPreviewSetting(name, defaultLocalRules).map(rule => [rule.id, rule]))
    const changed = (value as LocalRule[]).filter(rule => {
      const old = previous.get(rule.id)
      return rule.mode === 'regex' && (old?.mode !== rule.mode || old.pattern !== rule.pattern || old.flags !== rule.flags)
    })
    if (changed.length) {
      try {
        // Compile with the same isolated engine as dictation, without chaining user replacements.
        const localRules = changed.map(rule => ({ ...rule, enabled: true, replacement: '', blacklist: [] }))
        const result = await api.preview(' ', { localRules, enabled: { 'local-rules': true } })
        if (result.issues.length) {
          if (result.issues[0].reason === 'regex') {
            notifyError(translate('suite.textInvalidRegex', resolveUiLanguage('auto', document.documentElement.lang || navigator.language)))
          } else toast(result.issues[0])
          return false
        }
      } catch {
        toast({ feature: 'local-rules', reason: 'backend' })
        return false
      }
    }
  }
  pending.set(name, operation)
  update()
  try {
    await connection?.ready
    update(await api.save(name, value))
    return true
  } catch {
    toast({ feature: 'settings', reason: 'save' })
    return false
  } finally {
    if (pending.get(name) === operation) pending.delete(name)
    update()
  }
}

export function usePreviewSetting<T>(name: string, fallback: T) {
  useSyncExternalStore(subscribe, () => version)
  useEffect(() => { initTextProcessing() }, [])
  return [readPreviewSetting(name, fallback), (value: T) => writePreviewSetting(name, value)] as const
}

export function useActiveRules(scene: string) {
  const [rules] = usePreviewSetting('sceneRules:' + scene, emptySceneRules)
  return rules.enabled ? rules : emptySceneRules
}

export function useProcessingPreview(input: string, rules?: SceneRules) {
  const revision = useSyncExternalStore(subscribe, () => version)
  const [output, setOutput] = useState('')
  const api = connection?.api
  useEffect(() => {
    if (!api || !input) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      const localRules = readPreviewSetting('localRules', defaultLocalRules)
      const preview = rules ? processingValues({ localRules }, rules.enabled ? rules : emptySceneRules)
        : { localRules: localRules.map(rule => ({ ...rule, enabled: true })), enabled: { 'local-rules': true } }
      void api.preview(input, preview).then(result => {
        if (cancelled) return
        setOutput(result.text)
        if (result.issues.length) toast(result.issues[0])
      }).catch(() => {
        if (!cancelled) {
          setOutput('')
          toast({ feature: 'preview', reason: 'backend' })
        }
      })
    }, 180)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [api, input, revision, rules])
  return !api ? undefined : input ? output : ''
}
