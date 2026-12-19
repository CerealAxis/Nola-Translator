import {
  activeRules, emptySceneRules, processingValues, supportsTranslationOptimization, type TextProcessingConfig,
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
  const rules = activeRules(original.values, scene)
  const active = supportsTranslationOptimization(model)
  const values = processingValues(original.values, rules, model)
  const { enabled } = values
  const config = { ...original, values }
  const run = async (phase: 'input' | 'output', data: TextProcessingRequest, context?: unknown) => {
    try {
      return await apply(config, phase, data, context, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      report({ feature: phase, reason: 'backend' })
      return { text: data.text, skip: false, context: undefined, issues: [] }
    }
  }
  const processInput = enabled['local-rules'] || enabled['python-pre'] ||
    ['replace-before', 'skip-punctuation', 'python-optimize'].some(id => enabled[id])
  const processed = processInput ? await run('input', input) : { text: input.text, skip: false, context: undefined }
  return {
    text: processed.text, skip: processed.skip,
    glossary: { mode: 'selected' as const, libraryIds: active ? rules.glossary : [] },
    wordRules: active ? rules : emptySceneRules,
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
