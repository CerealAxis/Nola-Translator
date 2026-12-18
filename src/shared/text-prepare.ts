import {
  localRulesEnabled, supportsTranslationOptimization, type TextProcessingConfig,
  type TextProcessingRequest, type TextProcessingResult,
} from './text-processing'

type Apply = (
  config: TextProcessingConfig, phase: 'input' | 'output',
  data: TextProcessingRequest, context?: unknown, signal?: AbortSignal,
) => Promise<TextProcessingResult>

export async function prepareText(
  original: TextProcessingConfig, scene: string,
  { model, ...input }: TextProcessingRequest & { model?: string }, signal: AbortSignal | undefined,
  apply: Apply, report: (issue: TextProcessingResult['issues'][number]) => void,
) {
  const { values } = original
  const rules = localRulesEnabled(values, scene)
  const choice = rules && values['scene:' + scene]
  const active = choice !== false && supportsTranslationOptimization(model)
  const preprocess = rules && values['preprocess:' + scene] === true
  const enabled = Object.fromEntries(Object.entries(values.enabled ?? {}).filter(([id, on]) =>
    on && (id === 'python-pre' ? preprocess : active)))
  enabled['local-rules'] = preprocess
  const config = { ...original, values: { ...values, enabled } }
  const run = async (phase: 'input' | 'output', data: TextProcessingRequest, context?: unknown) => {
    try {
      return await apply(config, phase, data, context, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      report({ feature: phase, reason: 'backend' })
      return { text: data.text, skip: false, context: undefined, issues: [] }
    }
  }
  const processInput = preprocess ||
    ['replace-before', 'skip-punctuation', 'python-optimize'].some(id => enabled[id])
  const processed = processInput ? await run('input', input) : { text: input.text, skip: false, context: undefined }
  return {
    text: processed.text, skip: processed.skip, glossary: active, protect: active,
    selection: choice === true ? { mode: 'auto' as const } : undefined,
    finish: async (text: string) => {
      if (!active || !(enabled?.['replace-after'] || enabled?.['python-optimize'] || enabled?.arabic)) return text
      return (await run('output', { ...input, text }, processed.context)).text
    },
  }
}

export interface TranslationProcessing {
  snapshot(): TextProcessingConfig
  prepare(
    scene: string, input: TextProcessingRequest & { model?: string },
    signal?: AbortSignal, document?: TextProcessingConfig,
  ): ReturnType<typeof prepareText>
}
