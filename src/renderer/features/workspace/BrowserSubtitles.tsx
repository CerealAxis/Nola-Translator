import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { getBridge, actions } from '@/store'
import { useI18n } from '@/i18n'
import { languageName } from '../../../shared/languages'
import { editorLabels } from '../../../shared/editor-labels'
import type { RecordInput } from '../../../shared/meeting-record'
import { timestamp } from '../../../shared/video-subtitles'
import { openVideoDraft } from '../video/video-handoff'

export function BrowserSubtitles() {
  const { language, t } = useI18n()
  const copy = editorLabels(language)
  const [pending, setPending] = useState<RecordInput[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => getBridge()?.app.onBrowserSubtitles?.(entry => {
    setPending(items => [...items, entry])
  }), [])
  const entry = pending[0]
  if (!entry) return null
  const untimed = entry.cues.every(cue => cue.end === 0)
  const range = untimed ? '' : entry.cues.reduce(([a,b], cue) =>
    [Math.min(a, cue.start), Math.max(b, cue.end)], [Infinity, 0]).map(time => timestamp(time)).join(' – ')
  const close = () => setPending(items => items.slice(1))
  async function record() {
    const save = getBridge()?.meetings.saveConversation
    if (!save) return notifyError(t('workbench.runtimeUnavailable'))
    setBusy(true)
    try {
      await save(entry)
      close()
      notifySuccess(t('common.saved'))
      await actions.meetings.loadMeetings()
    } catch (cause) { notifyError(t('suite.actionFailed'), { cause }) }
    finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={next => { if (!next && !busy) close() }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{copy.transfer}</DialogTitle>
        <DialogDescription>{entry.title} · {entry.cues.length} · {languageName(entry.sourceLanguage, language)} → {languageName(entry.targetLanguage, language)}{range && <> · {range}</>}</DialogDescription>
      </DialogHeader>
      <div className="max-h-48 overflow-auto wrap-anywhere">
        {entry.cues.slice(0, 3).map((row, i) => <p key={i}>{row.source}<br />{row.target}</p>)}
      </div>
      {untimed && <p>{copy.untimed}</p>}
      <DialogFooter>
        <Button disabled={busy} variant="secondary" onClick={close}>{t('common.cancel')}</Button>
        <Button disabled={busy} variant="secondary" onClick={() => void record()}>{copy.record}</Button>
        {!untimed && <Button disabled={busy} onClick={() => {
          openVideoDraft({ name: entry.title + '.srt', source: entry.sourceLanguage, target: entry.targetLanguage,
            origin: 'browser', cues: entry.cues })
          close()
        }}>{copy.review}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
