import { useCallback, useEffect, useRef, useState } from 'react'
import { dismissNotice, notifyError } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { emptyWordRules, type WordRulesDocument } from '../../../../shared/word-rules'

let wordRulesNotice: string | null = null
let wordRulesFailure: string | null = null

function clearWordRulesFailure(): void {
  if (wordRulesNotice) dismissNotice(wordRulesNotice)
  wordRulesNotice = null
  wordRulesFailure = null
}

export function useWordRules() {
  const { t } = useI18n()
  const [document, setDocument] = useState<WordRulesDocument>(emptyWordRules)
  const [failed, setFailed] = useState(false)
  const api = getBridge()?.wordRules
  const retry = useRef<() => void>(() => undefined)
  const reportFailure = useCallback((cause: unknown) => {
    setFailed(true)
    const signature = cause instanceof Error ? cause.message : String(cause)
    if (wordRulesFailure === signature) return
    clearWordRulesFailure()
    wordRulesFailure = signature
    wordRulesNotice = notifyError(t('suite.actionFailed'), {
      cause,
      action: {
        label: t('suite.retry'),
        onPress: () => {
          clearWordRulesFailure()
          retry.current()
        },
      },
    })
  }, [t])
  const accept = useCallback((value: WordRulesDocument) => {
    setDocument((previous) => (value.revision >= previous.revision ? value : previous))
    setFailed(false)
    clearWordRulesFailure()
  }, [])
  const refresh = useCallback(async () => {
    if (!api) return
    try { accept(await api.snapshot()) }
    catch (error) { reportFailure(error) }
  }, [accept, api, reportFailure])
  useEffect(() => { retry.current = () => { void refresh() } }, [refresh])
  useEffect(() => {
    if (!api) return
    let live = true
    const load = () => {
      void api
        .snapshot()
        .then((value) => {
          if (live) accept(value)
        })
        .catch((error) => {
          if (live) reportFailure(error)
        })
    }
    load()
    const dispose = api.onChanged(load)
    return () => {
      live = false
      dispose()
    }
  }, [accept, api, reportFailure])
  return { document, failed, api, refresh }
}
