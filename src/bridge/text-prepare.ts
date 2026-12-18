import { emitTo } from '@tauri-apps/api/event'
import { storeInvoke } from './stores/adapter'
import { prepareText, type TranslationProcessing } from '../shared/text-prepare'
import { localRulesEnabled, type TextProcessingConfig, type TextProcessingResult } from '../shared/text-processing'

type Invoke = (channel: string, args: unknown[]) => Promise<unknown>
const reported = new Set<string>()

function report(issue: TextProcessingResult['issues'][number]) {
  const key = issue.feature + ':' + issue.reason
  if (reported.has(key)) return
  reported.add(key)
  void emitTo('main', 'text-processing:error', [issue]).catch(console.error)
}

export function textProcessing(invoke: Invoke, document: TextProcessingConfig): TranslationProcessing {
  return {
    snapshot: () => document,
    prepare: (scene, input, signal, original) => prepareText(original ?? document, scene, input, signal,
      async (config, phase, data, context) => {
        signal?.throwIfAborted()
        if (data.text.length > 64000) throw new Error('textLimit')
        const result = await invoke('text-processing:preview', [{ document: config, phase, ...data, context }]) as TextProcessingResult
        signal?.throwIfAborted()
        for (const issue of result.issues) report(issue)
        return result
      }, report),
  }
}

export async function applyDictationRules(invoke: Invoke, text: string, signal: AbortSignal) {
  signal.throwIfAborted()
  try {
    const config = await storeInvoke('text-processing:snapshot', [], invoke) as TextProcessingConfig
    signal.throwIfAborted()
    if (!localRulesEnabled(config.values, 'voice-input') || !config.values['preprocess:voice-input']) return text
    const document = { ...config, values: { ...config.values, 'scene:voice-input': false } }
    const result = await textProcessing(invoke, document).prepare('voice-input', { text }, signal)
    return result.text
  } catch {
    signal.throwIfAborted()
    report({ feature: 'local-rules', reason: 'backend' })
    return text
  }
}
