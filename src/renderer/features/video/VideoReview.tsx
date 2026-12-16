import { useMemo, useRef, useState } from 'react'
import { useI18n } from '@/i18n'
import { useAvailableModels } from '@/available-models'
import { getBridge } from '@/store'
import { ChoiceField } from '@/components/primitives/ChoiceField'
import { notifyError, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { CardContent } from '@/components/ui/card'
import { FileUp, Trash2 } from 'lucide-react'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogCloseButton, DialogFooter } from '@/components/ui/dialog'
import { followGatewayBinding } from '../../../shared/model-policy'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { stores, useStore } from '@/store'
import { parseSubtitles, timestamp, writeSubtitles, missing } from '../../../shared/video-subtitles'
import type { VideoCue } from '../../../shared/video-translation'
import type { VideoReply } from '../../../shared/video-jobs'
import type { ProjectControls } from './useVideoProject'
import { videoText } from './video-text'

export type ReviewTool = 'lookup' | 'revision' | 'trial' | 'pair' | 'paste' | 'terms' | 'replace' | 'clean' | 'extract' | 'memory' | 'preview' | 'shift'

export function VideoReview({ controls, tool, selected, close, time, masked, selection, check }: {
  selection?: { id: string; term: string; field: 'source' | 'target' }
  check: (rows: VideoCue[]) => { issues: string[]; terms: string[] }[]
  controls: ProjectControls; tool: ReviewTool; selected: string[]; close: () => void; time: number; masked: (row: VideoCue) => VideoCue
}) {
  const { language, t } = useI18n()
  const l = videoText(language)
  const { project, command, replace, memory, load, report } = controls
  const { cues, target, source, previous, options } = project
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const models = useAvailableModels()
  const [model, setModel] = useState(options.mt || followGatewayBinding(settings, 'mt'))
  const [result, setResult] = useState<VideoReply>()
  const [scope, setScope] = useState<'manual' | 'similar' | 'newLibrary'>('manual')
  const [term, setTerm] = useState(selection?.field === 'source' ? selection.term : '')
  const [text, setText] = useState(selection?.field === 'target' ? selection.term : '')
  const [replacement, setReplacement] = useState('')
  const [notes, setNotes] = useState(false)
  const [terms, setTerms] = useState<Record<string, string>>({})
  const [active, setActive] = useState<string[]>([])
  const pairFile = useRef<HTMLInputElement>(null)
  const [pairName, setPairName] = useState('')
  const saved = memory.filter(row => row.source === source && row.target === target)
  const [busy, setBusy] = useState(false)
  const [count, setCount] = useState(0)
  const [out, setOut] = useState<'source' | 'target'>('source')
  const choose = (row: VideoCue) => selected.includes(row.id!) && !row.protected
  const prior = previous[target] ?? []
  const suggestions = tool === 'revision' ? prior : result?.suggestions ?? []
  const reset = () => { setActive([]); setResult(undefined) }
  const preview = async () => {
    setBusy(true)
    try {
      if (tool === 'paste') {
        const doc = parseSubtitles(text)
        if (!doc.cues.length) return notifyError(l('empty'))
        await load(new File([text], 'subtitle.' + doc.format))
        close()
      } else if (tool === 'trial') {
        setResult(await command({ action: 'compare', model, selected }))
      } else if (tool === 'preview') {
        setResult(await command({ action: 'preview', at: time }))
      } else if (tool === 'terms' || tool === 'lookup' && scope === 'newLibrary') {
        if (tool === 'terms' && !result) setResult(await command({ action: 'terms' }))
        else {
          const api = getBridge()?.glossary
          if (!api) throw new Error('GLOSSARY')
          const doc = await api.snapshot()
          const entries = Object.entries(tool === 'lookup' ? { [term.trim()]: replacement } : terms).filter(([, value]) => value.trim()).map(([word, value]) => ({
            id: crypto.randomUUID(), source: word, target: value.trim(), targetLanguage: target, enabled: true, caseSensitive: false,
          }))
          if (!entries.length) return
          const existing = new Set(doc.libraries.flatMap(library => library.entries.filter(entry => entry.targetLanguage === target)
            .map(entry => entry.source.toLocaleLowerCase())))
          const conflicts = entries.filter(entry => existing.has(entry.source.toLocaleLowerCase()))
          if (conflicts.length && !await controls.confirm({ title: l('conflicts'), action: l('newLibrary'),
            detail: conflicts.map(entry => entry.source + ' → ' + entry.target).join('\n') })) return
          await api.command({ expectedRevision: doc.revision, operationId: crypto.randomUUID(), command: {
            action: 'mergeLibrary', library: { id: crypto.randomUUID(), name: project.name.slice(0, 100), description: '',
              enabled: true, scope: { mode: 'selected', targets: [{ kind: 'video' }] }, entries },
          } })
          notifySuccess(l('newLibrary'))
          close()
        }
      } else if (tool === 'extract') {
        const body = writeSubtitles(undefined, cues.map(masked), out, 'txt')
        if (!body.trim()) return notifyError(l('empty'))
        await navigator.clipboard.writeText(body)
        notifySuccess(l('copy'))
      } else if (tool === 'shift') {
        const delta = Number(text) / 1000
        if (!Number.isFinite(delta)) throw new Error('VIDEO_TIME')
        const shifted = cues.map(row => choose(row) ? { ...row, start: row.start + delta, end: row.end + delta, revision: (row.revision ?? 0) + 2 } : row)
        if (shifted.some(row => row.start < 0 || row.end <= row.start)) return notifyError(t('videoTranslation.timing'))
        replace(shifted)
        close()
      } else if (tool === 'clean') {
        setResult(await command({ action: 'clean', selected, notes }))
      } else if (tool === 'replace' || tool === 'lookup') {
        const matches = (row: VideoCue) => tool === 'lookup' && scope === 'similar' ? !row.protected && (!term || row.source.includes(term)) : choose(row)
        const suggestions = cues.filter(matches).filter(row => !row.failed && row.target && (!row.locked || tool === 'lookup' && scope === 'manual'))
          .map(row => ({ ...row, target: row.target.replaceAll(text, () => replacement) }))
        setActive(tool === 'lookup' && scope === 'manual' ? selected : [])
        setResult({ suggestions })
      }
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }
  const pair = async (file: File) => {
    reset()
    setPairName(file.name)
    if (file.size > 32 * 1024 * 1024) return notifyError(l('empty'))
    const doc = parseSubtitles(new Uint8Array(await file.arrayBuffer()))
    if (!doc.cues.length) return notifyError(l('empty'))
    const key = (cue: VideoCue) => timestamp(cue.start) + '-' + timestamp(cue.end)
    const byTime = (rows: VideoCue[]) => {
      const index = new Map<string, VideoCue | null>()
      for (const row of rows) index.set(key(row), index.has(key(row)) ? null : row)
      return index
    }
    const a = byTime(cues), b = byTime(doc.cues)
    const suggestions = cues.flatMap(row => {
      const matching = b.get(key(row))
      return a.get(key(row)) && matching && !row.protected && !matching.protected ? [{ ...row, target: matching.source }] : []
    })
    setCount(doc.issues.length + cues.length + doc.cues.length - 2 * suggestions.length)
    setResult({ suggestions })
  }
  const currentRows = useMemo(() => new Map(cues.map(row => [row.id, row])), [cues])
  const changes = suggestions.filter(row => {
    const current = currentRows.get(row.id)
    return !current || current.target !== row.target || current.source !== row.source || current.start !== row.start || current.end !== row.end
  })
  const before = tool === 'trial' ? check(changes.map(row => currentRows.get(row.id) ?? row)) : []
  const after = tool === 'trial' ? check(changes) : []
  const worsens = (index: number) => after[index]?.terms.some(term => !before[index]?.terms.includes(term))
  const apply = async () => {
    const restore = tool === 'revision'
    const ids = new Map(changes.filter((row, i) => active.includes(row.id!) && !worsens(i)).map(row => [row.id, row]))
    const now = new Map(cues.map(row => [row.id, row]))
    const locked = cues.filter(row => (restore || ids.has(row.id!)) && row.locked)
    if (restore || locked.length) {
      const detail = locked.map(row => row.target + ' → ' + (restore ? prior.find(old => old.id === row.id)?.target ?? '' : ids.get(row.id!)?.target ?? '')).join('\n')
      if (!await controls.confirm({ title: l('impact'), action: l('adopt'), detail: detail || project.name })) return
      const latest = controls.current()
      if (latest.cues.length !== cues.length || latest.cues.some((row, index) =>
        row.id !== cues[index].id || row.revision !== cues[index].revision)) return notifyError(l('conflict'))
    }
    if (restore) replace(prior.map(row => ({ ...row, revision: (now.get(row.id)?.revision ?? row.revision ?? 0) + 2 })))
    else {
      if (cues.some(row => ids.has(row.id!) && ids.get(row.id!)?.revision !== row.revision)) return notifyError(l('conflict'))
      replace(cues.map(row => {
        const next = ids.get(row.id!)
        return next ? { ...row, target: next.target, old: row.target, locked: true, failed: false, keepEmpty: !next.target,
          review: false, cacheKey: undefined, revision: (row.revision ?? 0) + 2 } : row
      }))
    }
    close()
  }
  return <Dialog open onOpenChange={value => { if (!value) close() }}>
    <DialogContent className="video-job-dialog">
      <DialogHeader><DialogTitle>{l(tool)}</DialogTitle><DialogCloseButton /></DialogHeader>
      <CardContent className="flex min-h-0 flex-col gap-3 overflow-auto">
        {tool === 'trial' && <ChoiceField id="video-compare" value={model} label={t('videoTranslation.model')} hint={t('gateway.mtHint')}
          items={[...models.mt.filter(item => item.binding !== 'cloud:recognition').map(item => ({ value: item.binding, label: item.name })),
            ...models.llm.map(item => ({ value: 'structured:' + item.binding, label: l('structured') + ' · ' + item.name }))]}
          onChange={next => { setModel(next); reset() }} />}
        {tool === 'paste' && <Field>
          <FieldLabel htmlFor="video-paste">SRT · VTT · ASS · SSA · SBV · LRC</FieldLabel>
          <Textarea id="video-paste" autoFocus value={text} rows={9} onChange={event => setText(event.target.value)} />
        </Field>}
        {tool === 'shift' && <Field>
          <FieldLabel htmlFor="video-shift">{l('shift')}</FieldLabel>
          <Input id="video-shift" type="number" autoFocus value={text} onChange={event => setText(event.target.value)} />
        </Field>}
        {tool === 'pair' && <>
          <input ref={pairFile} hidden aria-label={l('selectedFile')} type="file" accept=".srt,.ass,.ssa,.vtt,.sbv,.lrc" onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void pair(file).catch(report)
          }} />
          <div className="flex min-w-0 items-center gap-2">
            <Button variant="secondary" onClick={() => pairFile.current?.click()}><FileUp />{l('selectedFile')}</Button>
            <span className="truncate type-muted" title={pairName}>{pairName}</span>
          </div>
          {result && <span>{l('matches')} {suggestions.length} · {l('unpaired')} {count}</span>}
        </>}
        {tool === 'extract' && <>
          <ChoiceField id="extract" value={out} label={t('videoTranslation.display')}
            items={(['source', 'target'] as const).map(value => ({ value, label: t('videoTranslation.' + value as 'videoTranslation.source') }))}
            onChange={key => setOut(key === 'target' ? 'target' : 'source')} />
          {out === 'target' && <span>{l('missing')} · {cues.filter(missing).length}</span>}
          <Textarea readOnly rows={8} aria-label={l('extract')} value={writeSubtitles(undefined, cues.map(masked), out, 'txt')} />
        </>}
        {tool === 'lookup' && <>
          <ChoiceField id="video-lookup" label={l('lookup')} value={scope}
            items={(['manual', 'similar', 'newLibrary'] as const).map(key => ({ label: l(key), value: key }))}
            onChange={key => { setScope(key as typeof scope); reset() }} />
          <Field>
            <FieldLabel htmlFor="video-term-source">{t('videoTranslation.source')}</FieldLabel>
            <Input id="video-term-source" value={term} onChange={event => { setTerm(event.target.value); reset() }} />
          </Field>
        </>}
        {tool === 'clean' && <label className="flex items-center gap-2"><Checkbox checked={notes} onCheckedChange={value => { setNotes(value); setResult(undefined) }} />{l('notes')}</label>}
        {(tool === 'replace' || tool === 'lookup') && <>
          {scope !== 'newLibrary' && <Field>
            <FieldLabel htmlFor="video-find-target">{l('find')} · {t('videoTranslation.target')}</FieldLabel>
            <Input id="video-find-target" value={text} onChange={event => { setText(event.target.value); reset() }} />
          </Field>}
          <Field>
            <FieldLabel htmlFor="video-replace-with">{scope === 'newLibrary' ? t('videoTranslation.target') : l('replaceWith')}</FieldLabel>
            <Input id="video-replace-with" value={replacement} onChange={event => { setReplacement(event.target.value); reset() }} />
          </Field>
        </>}
        {tool === 'terms' && result?.candidates?.length === 0 && <p className="type-muted">{l('noResults')}</p>}
        {tool === 'terms' && result?.candidates?.map((item, index) => <div className="video-job-row" key={item.word}>
          <label className="flex items-center gap-2">
            <Checkbox checked={Object.hasOwn(terms, item.word)} onCheckedChange={checked => {
              const next = { ...terms }
              if (checked) next[item.word] = ''
              else delete next[item.word]
              setTerms(next)
            }} />{item.word} ×{item.count}
          </label>
          <span className="type-muted">{item.sample}</span>
          {Object.hasOwn(terms, item.word) && <Field>
            <FieldLabel htmlFor={'video-term-' + index}>{t('videoTranslation.target')} · {item.word}</FieldLabel>
            <Input id={'video-term-' + index} value={terms[item.word]} onChange={event => setTerms({ ...terms, [item.word]: event.target.value })} />
          </Field>}
        </div>)}
        {tool === 'memory' && !saved.length && <p className="type-muted">{l('noMemory')}</p>}
        {tool === 'memory' && saved.map(row =>
          <div key={row.project + row.original} className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 whitespace-pre-wrap">{row.original} → {row.translation}</span>
            <Button variant="bare" size="icon-sm" tooltip={t('videoTranslation.delete')} aria-label={t('videoTranslation.delete')} onClick={async () => {
              const action = t('videoTranslation.delete')
              if (await controls.confirm({ title: l('memory'), detail: row.original + ' → ' + row.translation, action, danger: true })) {
                await command({ action: 'forget', memory: row }).catch(report)
              }
            }}><Trash2 /></Button>
          </div>)}
        {result?.image && <><img src={result.image} alt={l('preview')} /><span className="type-muted">{result.fonts?.join(' · ')}</span></>}
        {tool === 'revision' && <span>{cues.length} → {prior.length}</span>}
        {result?.suggestions && <span>{l('review')} · {changes.length}</span>}
        {changes.map((row, i) => {
          const current = currentRows.get(row.id)
          return <label key={row.id} className="video-job-row video-comparison">
            {tool !== 'revision' && <Checkbox disabled={worsens(i)} checked={active.includes(row.id!)}
              onCheckedChange={value => setActive(value ? [...active, row.id!] : active.filter(id => id !== row.id))} />}
            <span className="grid min-w-0 gap-1 whitespace-pre-wrap">
              {current && <span className="type-muted">{timestamp(current.start)} · {current.source}{current.target && ' → ' + current.target}</span>}
              <span>{timestamp(row.start)} · {row.source}{row.target && ' → ' + row.target}</span>
              {before[i]?.terms.map(term => <span key={term} className="type-muted">{term}</span>)}
              {worsens(i) && <span>{l('review')} · {after[i]?.terms.join(' / ')}</span>}
            </span>
          </label>
        })}
      </CardContent>
      <DialogFooter>
        <Button variant="secondary" onClick={close}>{l('close')}</Button>
        {tool === 'extract' && <Button variant="secondary" onClick={() => void command({ action: 'folder' }).then(({ path }) =>
          path ? command({ action: 'export', modes: [out], format: 'txt', folder: path }).then(close) : undefined).catch(report)}>{l('save')} TXT</Button>}
        {!['memory', 'pair', 'revision'].includes(tool) && <Button variant={result?.suggestions ? 'secondary' : 'default'}
          disabled={busy || (tool === 'paste' || tool === 'shift') && !text.trim() || tool === 'terms' && !!result && !Object.values(terms).some(value => value.trim()) ||
            (tool === 'replace' || tool === 'lookup') &&
          (scope === 'newLibrary' ? !term.trim() || !replacement.trim() : !text)} onClick={() => void preview()}>
          {tool === 'extract' ? l('copy') : scope === 'newLibrary' || tool === 'terms' && result ? l('newLibrary')
            : ['replace', 'lookup', 'clean'].includes(tool) ? l('changes') : tool === 'shift' ? l('apply') : tool === 'paste' ? l('pasted') : l('start')}
        </Button>}
        {(result?.suggestions || tool === 'revision') && <Button disabled={tool !== 'revision' && !active.length} onClick={apply}>{l('adopt')}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
