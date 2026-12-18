import type { TranslationKey } from '@/i18n'

export interface ProcessingFeature {
  id: string
  label: TranslationKey
  editor?: 'replace' | 'script'
}

export const pythonPre: ProcessingFeature = { id: 'python-pre', label: 'suite.textPythonPre', editor: 'script' }

export const optimization: readonly ProcessingFeature[] = [
  { id: 'replace-before', label: 'suite.textReplaceBefore', editor: 'replace' },
  { id: 'skip-punctuation', label: 'suite.textSkipPunctuation' },
  { id: 'replace-after', label: 'suite.textReplaceAfter', editor: 'replace' },
  { id: 'python-optimize', label: 'suite.textPythonOptimize', editor: 'script' },
  { id: 'arabic', label: 'suite.textArabic' },
]
