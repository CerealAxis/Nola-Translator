import { resolveModelBinding, useAvailableModels } from '@/available-models'
import { sceneModelBinding } from '../../../shared/model-policy'
import { DEFAULT_SETTINGS, NO_TRANSLATION_LANGUAGE } from '../../../shared/settings'
import { RecordPlayer } from './RecordPlayer'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Star, CircleHelp, RefreshCw, Copy, Search, SearchX, Captions, ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { speakerId, speakerKey, SpeakerTag, useSpeakerList } from '@/components/caption/CaptionTags'
import { Checkbox } from '@/components/ui/checkbox'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { cueEnd, speakerLabel, type RecordEdit } from '../../../shared/meeting-record'
import { recordFocus } from '@/store/meetingStore'
import type { CaptionSegment } from '@/bridge'

import { CaptionStage } from '@/components/caption'
import { ErrorBoundary } from '@/components/primitives'
import { dismissNotice, notifyError, notifyInfo, notifySuccess } from '@/components/primitives/notify'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { TabsRoot, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { RecordMinutes, useMinutesGeneration } from './RecordMinutes'
import './record-reader.css'
import { Button } from '@/components/ui/button'
import { PageLoading } from '@/components/primitives/PageLoading'
import { useI18n } from '@/i18n'
import { prefersReducedMotion } from '@/theme/motion-preferences'
import { formatChineseCaption } from '@/chinese-script'
import { pathOf, useRoute } from '@/routes'
import { actions, getBridge, stores, useStore } from '@/store'
import { fallbackTitle, formatClock } from './recordLogic'

const LINES_PER_PAGE = 100
function RecognitionStatus() {
  const copy = useMeetingCopy()
  const progress = useStore(stores.meetings, state => state.recognitionProgress)
  const count = progress && 'current' in progress ? ' ' + progress.current + ' / ' + progress.total : ''
  return <ContentProgress label={copy(progress?.stage ?? 'readingRecording') + count} />
}

export function RecordDetailPage(): ReactNode {
  const { t, language } = useI18n()
  const { id, navigate, path } = useRoute()
  const detail = useStore(stores.meetings, state => state.detail?.meta.meetingId === id ? state.detail : null)
  const detailLoading = useStore(stores.meetings, (state) => state.detailLoading)

  const [minutes, setMinutes] = useState(false)
  const [query, setQuery] = useState('')
  const [activeSegmentId, setActiveSegmentId] = useState<string>()
  const [exportOpen, setExportOpen] = useState(false)
  const [detailFailed, setDetailFailed] = useState(false)
  const [loadedId, setLoadedId] = useState<string>()
  const reportedFailure = useRef<string | null>(null)

  const load = useCallback(function loadDetail() {
    if (!id) return
    setLoadedId(undefined)
    setDetailFailed(false)
    reportedFailure.current = null
    void actions.meetings.loadMeetingDetail(id).catch((cause: unknown) => {
      setDetailFailed(true)
      const identity = cause instanceof Error ? cause.message : String(cause)
      if (reportedFailure.current === identity) return
      reportedFailure.current = identity
      notifyError(t('errors.meetingsLoadFailed'), {
        cause,
        action: { label: t('common.retry'), onPress: loadDetail },
      })
    }).finally(() => setLoadedId(id))
  }, [id, t])

  useEffect(() => {
    load()
  }, [load])

  const copy = useMeetingCopy()
  const [review, setReview] = useState(false)
  const [editing, setEditing] = useState<CaptionSegment>()
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const identifyingId = useStore(stores.meetings, state => state.recognizingId)
  const identifying = !!id && identifyingId === id
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const available = useAvailableModels()
  const model = (kind: 'asr' | 'mt') => {
    const options = available[kind].filter(item => item.binding !== 'cloud:recognition')
    const { binding } = resolveModelBinding(kind, sceneModelBinding(settings, kind), options)
    return options.find(item => item.binding === binding)
  }
  const asr = model('asr')
  const mt = model('mt')
  const transcriptOnly = detail?.meta.sourceKind === 'recording' && detail.meta.targetLanguage === NO_TRANSLATION_LANGUAGE
  const target = transcriptOnly ? NO_TRANSLATION_LANGUAGE : [detail?.meta.targetLanguage, settings.translation.targetLanguage].find(
    value => value && value !== NO_TRANSLATION_LANGUAGE,
  ) || language.split('-')[0]
  const [includeTime, setIncludeTime] = useState(true)
  const [includeSpeaker, setIncludeSpeaker] = useState(true)
  const [page, setPage] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const [focusId, setFocusId] = useState<string>()
  const [rows, setRows] = useState<CaptionSegment[]>()
  const hit = useMemo(() => id ? recordFocus.get(id) : undefined, [id])
  useEffect(() => {
    setQuery('')
    setPage(0)
    setActiveSegmentId(undefined)
    setReview(false)
    setRows(undefined)
    setEditing(undefined)
    setMinutes(false)
    if (id) recordFocus.delete(id)
    setFocusId(hit?.id)
    const find = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault()
        setMinutes(false)
        requestAnimationFrame(() => { search.current?.focus(); search.current?.select() })
      }
    }
    window.addEventListener('keydown', find)
    return () => window.removeEventListener('keydown', find)
  }, [id, hit])
  const all = rows ?? detail?.segments ?? []
  const languages = useMemo(() => [...new Set(all.flatMap(row => row.translations.map(item => item.targetLanguage)))], [all])
  const identified = detail?.meta.speakerIdentification ?? !!detail?.meta.transcriptRevision
  const { speakers, labels, speakerOptions } = useSpeakerList(all, identified)
  const conversation = detail?.meta.sourceKind === 'conversation'
  const chosen = hit?.language && languages.includes(hit.language) ? hit.language : (conversation ? '' : languages.includes(detail?.meta.targetLanguage ?? '') ? detail!.meta.targetLanguage : languages[0] ?? '')
  const canSeek = !!detail?.audioUrl && detail.meta.audioClock === 'capture' && !detail.meta.untimed
  const segments = useMemo(() => all.map((segment, index) => ({
    ...segment,
    speakerId: speakerId(segment),
    speakerNumber: speakers.get(speakerKey(segment))?.number,
    endedAtMs: cueEnd(all, index),
    sourceText: formatChineseCaption(segment.sourceText, segment.sourceLanguage ?? detail?.meta.sourceLanguage ?? 'auto'),
    translations: chosen ? segment.translations.filter(item => item.targetLanguage === chosen) : segment.translations,
  })), [all, chosen, detail, speakers])
  const visibleSegments = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return segments.filter(row => (!review || row.review) && (!needle ||
      [row.sourceText, speakerLabel(row, labels),
        ...row.translations.map(item => item.text)].some(text => text && String(text).toLocaleLowerCase().includes(needle))))
  }, [review, query, segments, labels])
  const pages = Math.ceil(visibleSegments.length / LINES_PER_PAGE)
  const currentPage = Math.max(0, Math.min(page, pages - 1))
  const start = currentPage * LINES_PER_PAGE
  const pageFor = useMemo(() => new Map(visibleSegments.map((row, index) =>
    [row.segmentId, Math.floor(index / LINES_PER_PAGE)])), [visibleSegments])
  const title = detail ? detail.meta.title || fallbackTitle(detail.meta, t('records.titleFallback')) : t('records.title')
  const go = useCallback((key: string, followPlayback = false) => {
    setPage(pageFor.get(key) ?? 0)
    setActiveSegmentId(key)
    requestAnimationFrame(() => container.current?.querySelector('[data-segment-id="' + CSS.escape(key) + '"]')
      ?.scrollIntoView({ block: 'nearest', behavior: followPlayback && !prefersReducedMotion() ? 'smooth' : 'instant' }))
  }, [pageFor])
  useEffect(() => {
    if (focusId && detail && all.length) {
      go(focusId)
      setFocusId(undefined)
    }
  }, [focusId, detail, go, all])
  function seek(row: CaptionSegment) {
    go(row.segmentId)
    const audio = container.current?.querySelector('audio')
    if (audio && canSeek && row.captureTimed) {
      audio.currentTime = row.startedAtMs / 1000
      void audio.play().catch(cause => notifyError(t('records.audioUnavailable'), { cause }))
    }
  }
  async function recognizeRecording() {
    if (!id || !detail?.audioUrl || identifyingId) return
    if (!asr || !transcriptOnly && !mt) {
      notifyError(transcriptOnly ? t('gateway.selectedModelUnavailable', { name: t('gateway.asr') }) : copy('recognitionModels'), {
        action: { label: t('nav.models'), onPress: () => navigate(pathOf('models')) },
      })
      return
    }
    const notice = notifyInfo(copy('recognitionStarted'))
    try {
      const refresh = await actions.meetings.recognizeRecording(id, { asr: asr.binding, mt: transcriptOnly ? '' : mt?.binding ?? '', target })
      if (refresh?.error) {
        notifyError(t('errors.meetingsLoadFailed'), {
          cause: refresh.error, action: { label: t('common.retry'), onPress: load },
        })
        return
      }
      notifySuccess(transcriptOnly ? t('recording.retranscribed') : copy('recognized'))
      if (stores.meetings.getState().detail?.meta.meetingId !== id) return
      setRows(undefined)
      setQuery('')
      setReview(false)
      setMinutes(false)
      setActiveSegmentId(undefined)
      setPage(0)
    } catch (cause) {
      notifyError(copy('identifyFailed'), { cause })
    } finally {
      dismissNotice(notice)
    }
  }
  async function modify(edit: RecordEdit) {
    const api = getBridge()?.meetings
    if (!api?.edit || !id) throw new Error('MEETING_UNAVAILABLE')
    await api.edit(id, edit)
    const updated = await api.read(id)
    if (stores.meetings.getState().detail?.meta.meetingId !== id) return
    setRows(updated)
    if (!updated.some(row => row.review)) setReview(false)
  }
  const apply = (edit: RecordEdit) => void modify(edit).catch(cause => notifyError(copy('reviewError'), { cause }))
  const stars = all.filter(row => row.review)
  function rename(row: CaptionSegment) {
    setEditing(all.find(item => item.segmentId === row.segmentId) ?? row)
    setName(row.speakerName ?? '')
  }
  async function saveSpeaker() {
    if (!editing || !name.trim() || saving) return
    const key = speakerKey(editing)
    const ids = all.filter(item => speakerKey(item) === key).map(item => item.segmentId)
    setSaving(true)
    try {
      await modify({ kind: 'speaker', ids, name: name.trim() })
      setEditing(undefined)
    } catch (cause) { notifyError(copy('reviewError'), { cause }) }
    finally { setSaving(false) }
  }
  const points = detail?.meta.minutes ?? []
  const generation = useMinutesGeneration(detail?.meta, segments, available.llm)
  const disableOutput = identifying || !segments.length
  const recognitionHint = [transcriptOnly ? t('recording.retranscribeHint') : copy('reidentifyHint'),
    asr?.origin === 'cloud' && copy('cloudAudio'), !transcriptOnly && mt?.origin === 'cloud' && copy('cloudText')].filter(Boolean).join(' ')
  function documentText(markdown = false) {
    return segments.map(row => {
      const info = [includeSpeaker && speakerLabel(row, labels),
        !detail?.meta.untimed && includeTime && formatClock(row.startedAtMs)].filter(Boolean).join(' · ')
      return [info && (markdown ? '**' + info + '**' : info), row.sourceText,
        ...row.translations.map(item => item.text)].filter(Boolean).join(markdown ? '  \n' : '\n')
    }).join('\n\n')
  }
  async function copyText() {
    try {
      await navigator.clipboard.writeText(documentText())
      notifySuccess(t('common.copied'))
    } catch (cause) { notifyError(t('suite.actionFailed'), { cause }) }
  }
  async function exportCurrent(format: 'txt' | 'md') {
    if (!id) return
    setExportOpen(false)
    try {
      const content = (format === 'md' ? '# ' : '') + title + '\n\n' + documentText(format === 'md')
      await getBridge()?.meetings.export(id, format, { document: 'transcript', content })
    } catch (cause) { notifyError(t('errors.exportFailed'), { cause }) }
  }
  if (id && !detail && !detailFailed && (detailLoading || loadedId !== id)) return <PageLoading />

  return (
    <ErrorBoundary resetKey={path}>
      <div className="nola-record-detail" ref={container}>
          <TabsRoot value={minutes ? 'minutes' : 'dialogue'} className="flex min-h-0 flex-1 flex-col"
            onValueChange={value => setMinutes(value === 'minutes')}>
          <div className="record-toolbar nola-transcript-toolbar">
            <TabsList className="nola-segmented" aria-label={t('records.title')}>
              <TabsTrigger value="dialogue">{copy('original')}</TabsTrigger>
              <TabsTrigger value="minutes">{copy('minutes')}</TabsTrigger>
            </TabsList>
            <div className="flex-1" />
            {minutes ? (
              <Button variant="secondary" disabled={identifying || !!generation.progress || !segments.length}
                tooltip={generation.tooltip} onClick={() => void generation.generate()}>
                <span aria-live="polite">{generation.progress || copy(points.length ? 'regenerate' : 'generate')}</span>
              </Button>
            ) : <>
              <InputGroup className="record-find">
                <InputGroupInput type="search" disabled={identifying} ref={search} aria-label={copy('searchLine')} placeholder={copy('searchLine')} value={query}
                  onChange={event => { setQuery(event.target.value); setPage(0) }} />
                <InputGroupAddon><Search aria-hidden /></InputGroupAddon>
              </InputGroup>
              <Button variant="bare" size="icon-sm" tooltip={t('gateway.copy')} aria-label={t('gateway.copy')}
                disabled={disableOutput} onClick={() => void copyText()}><Copy /></Button>
              {detail?.audioUrl && <Button variant="secondary" tooltip={recognitionHint}
                disabled={!!identifyingId || !!generation.progress || detail.meta.state === 'running'}
                onClick={() => void recognizeRecording()}>
                <RefreshCw data-icon="inline-start" />
                {copy(identifying ? 'identifying' : 'reidentify')}
              </Button>}
              <Popover open={exportOpen} onOpenChange={setExportOpen}>
                <PopoverTrigger render={<Button variant="secondary" disabled={disableOutput} />}>
                  <Download data-icon="inline-start" />{t('records.export')}
                </PopoverTrigger>
                <PopoverContent align="end" className="w-56">
                  <Button variant="bare" className="justify-between" onClick={() => void exportCurrent('md')}>Markdown <span className="type-muted">.md</span></Button>
                  <Button variant="bare" className="justify-between" onClick={() => void exportCurrent('txt')}>{copy('plain')} <span className="type-muted">.txt</span></Button>
                  <div className="flex flex-col gap-3 border-t p-2">
                    {!detail?.meta.untimed && <label className="flex items-center gap-2">
                      <Checkbox checked={includeTime} onCheckedChange={setIncludeTime} />{copy('timestamp')}
                    </label>}
                    <label className="flex items-center gap-2">
                      <Checkbox checked={includeSpeaker} onCheckedChange={setIncludeSpeaker} />{copy('includeSpeaker')}
                    </label>
                  </div>
                </PopoverContent>
              </Popover>
            </>}
          </div>
          {identifying ? <RecognitionStatus /> : <>
          <TabsContent value="dialogue" keepMounted className="record-panel">
          <div className="record-people type-body flex min-w-0 flex-wrap items-center gap-2 px-(--nola-page-padding) pt-4 pb-1">
            {!!speakers.size && <div className="nola-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              <span className="text-muted-foreground shrink-0">{copy('speakers')}</span>
              <Button variant="bare" size="icon-xs" className="me-1" aria-label={copy('speakerRename')} tooltip={copy('speakerRename')}>
                <CircleHelp className="size-3.5" aria-hidden />
              </Button>
              {speakerOptions.map(({ row, number, label }) => (
                <SpeakerTag key={speakerKey(row)} number={number} name={label} render={<button type="button" onClick={() => rename(row)} />} />
              ))}
            </div>}
            {!!stars.length && <Button size="xs" variant={review ? 'secondary' : 'bare'} className="ms-auto" aria-pressed={review}
              onClick={() => { setReview(value => !value); setPage(0) }}><Star fill="currentColor" />{copy('starred')} ({stars.length})</Button>}
            {pages > 1 && <>
              <Button variant="bare" size="icon-sm" disabled={!currentPage}
                tooltip={t('records.goToPage', { page: Math.max(1, currentPage) })} aria-label={t('records.goToPage', { page: Math.max(1, currentPage) })}
                onClick={() => go(visibleSegments[start - LINES_PER_PAGE].segmentId)}><ChevronLeft /></Button>
              <span className="type-muted">{currentPage + 1}/{pages}</span>
              <Button variant="bare" size="icon-sm" disabled={currentPage + 1 >= pages}
                tooltip={t('records.goToPage', { page: Math.min(currentPage + 2, pages) })} aria-label={t('records.goToPage', { page: Math.min(currentPage + 2, pages) })}
                onClick={() => go(visibleSegments[start + LINES_PER_PAGE].segmentId)}><ChevronRight /></Button>
            </>}
          </div>
          {detailFailed ? null : segments.length === 0 ? (
            <EmptyState icon={Captions} label={t('workspace.nothingYet')} />
          ) : !visibleSegments.length ? <EmptyState icon={SearchX} label={t('records.noResults')} /> : (
            <CaptionStage
              onSeek={canSeek ? seek : undefined}
              key={currentPage}
              segments={visibleSegments.slice(start, start + LINES_PER_PAGE)}
              activeSegmentId={activeSegmentId}
              live={false}
              untimed={detail?.meta.untimed}
              speakers={speakers}
              onAssign={apply}
              rowTools={row => (
                <Button variant="bare" size="icon-xs" className="record-flag ms-auto" tooltip={copy(row.review ? 'unstar' : 'star')} aria-label={copy(row.review ? 'unstar' : 'star')}
                  aria-pressed={!!row.review} onClick={() => apply({ kind: 'flag', ids: [row.segmentId], value: !row.review })}>
                  <Star className="size-3.5" fill={row.review ? 'currentColor' : 'none'} />
                </Button>
              )}
            />
          )}

          </TabsContent>
          <TabsContent value="minutes" keepMounted className="record-panel">
            {generation.progress ? <ContentProgress label={generation.progress} /> : <RecordMinutes points={points} />}
          </TabsContent>
          </>}
          </TabsRoot>
          {detail?.audioUrl && (
            <RecordPlayer key={detail.audioUrl} src={detail.audioUrl} meta={detail.meta} stars={canSeek && !identifying ? stars : []}
              onTimeChange={(ms) => {
                if (!detail || !canSeek || identifying) return
                // 只根据带录音时间的片段同步高亮。
                let segmentId: string | undefined
                for (const segment of detail.segments) {
                  if (!segment.captureTimed) continue
                  if (segment.startedAtMs <= ms) segmentId = segment.segmentId
                  else break
                }
                const nextPage = segmentId ? pageFor.get(segmentId) : undefined
                if (segmentId !== activeSegmentId) {
                  if (nextPage !== undefined && segmentId && !minutes) go(segmentId, true)
                  else setActiveSegmentId(segmentId)
                }
              }}
            />
          )}

        {editing && <Dialog open onOpenChange={open => { if (!open && !saving) setEditing(undefined) }}>
          <DialogContent className="max-w-sm">
            <DialogHeader><DialogTitle>{copy('name')}</DialogTitle></DialogHeader>
            {speakerKey(editing) && <p className="type-muted">{copy('speakerHintRename')}</p>}
            <Input autoFocus aria-label={copy('name')} value={name} maxLength={100} disabled={saving}
              onValueChange={setName} onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.stopPropagation()
                  void saveSpeaker()
                }
              }} />
            <DialogFooter>
              <Button variant="secondary" disabled={saving} onClick={() => setEditing(undefined)}>{t('common.cancel')}</Button>
              <Button disabled={saving || !name.trim()} onClick={() => void saveSpeaker()}>{t('suite.save')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>}
      </div>
    </ErrorBoundary>
  )
}

