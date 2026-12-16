import { AudioPlayer } from '@/components/assistant-ui/native/media-player'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bookmark, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Clapperboard, Download, NotebookPen, Pencil, Undo2 } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { SettingSelect } from '../settings/SettingsPage'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { RecordCorrection } from './RecordCorrection'
import { RecordNotes } from './RecordNotes'
import { cueEnd, type RecordEdit } from '../../../shared/meeting-record'
import { recordFocus } from '@/store/meetingStore'
import { languageName, type CaptionSegment } from '@/bridge'
import { openVideoDraft } from '../video/video-handoff'

import { CaptionStage } from '@/components/caption'
import { ErrorBoundary, PageHeader } from '@/components/primitives'
import { notifyError } from '@/components/primitives/notify'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { PageLoading } from '@/components/primitives/PageLoading'
import { useI18n } from '@/i18n'
import { formatChineseCaption } from '@/chinese-script'
import { pathOf, useRoute } from '@/routes'
import { actions, getBridge, stores, useStore } from '@/store'
import { ExportDialog } from './ExportDialog'
import { RenameDialog } from './RenameDialog'
import { fallbackTitle, formatDateTime, formatClock } from './recordLogic'

const LINES_PER_PAGE = 100

export function RecordDetailPage(): ReactNode {
  const { t, language } = useI18n()
  const { id, navigate, path } = useRoute()
  const detail = useStore(stores.meetings, state => state.detail?.meta.meetingId === id ? state.detail : null)
  const detailLoading = useStore(stores.meetings, (state) => state.detailLoading)

  const [query, setQuery] = useState('')
  const [activeSegmentId, setActiveSegmentId] = useState<string>()
  const [exportOpen, setExportOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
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
  const [target, setTarget] = useState('')
  const [review, setReview] = useState(false)
  const [selected, setSelected] = useState(new Set<string>())
  const [editing, setEditing] = useState<{ row: CaptionSegment; speaker: boolean; term: string }>()
  const [notesOpen, setNotesOpen] = useState(false)
  const [draftNotes, setDraftNotes] = useState<string>()
  const [position, setPosition] = useState(0)
  const [page, setPage] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const [focusId, setFocusId] = useState<string>()
  const [rows, setRows] = useState<CaptionSegment[]>()
  const [edits, setEdits] = useState<number>()
  const hit = useMemo(() => id ? recordFocus.get(id) : undefined, [id])
  useEffect(() => {
    setQuery('')
    setPage(0)
    setPosition(0)
    setActiveSegmentId(undefined)
    setSelected(new Set())
    setReview(false)
    setRows(undefined)
    setDraftNotes(undefined)
    setEditing(undefined)
    setEdits(undefined)
    if (id) recordFocus.delete(id)
    setFocusId(hit?.id)
    setNotesOpen(!!hit && !hit.id)
    setTarget(hit?.language ?? '')
    const find = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    window.addEventListener('keydown', find)
    return () => window.removeEventListener('keydown', find)
  }, [id, hit])
  const all = rows ?? detail?.segments ?? []
  const languages = useMemo(() => [...new Set(all.flatMap(row => row.translations.map(item => item.targetLanguage)))], [all])
  const gameRecord = detail?.meta.sourceKind === 'game'
  const conversation = detail?.meta.sourceKind === 'conversation'
  const chosen = target || (conversation ? '' : languages.includes(detail?.meta.targetLanguage ?? '') ? detail!.meta.targetLanguage : languages[0] ?? '')
  const canSeek = !!detail?.audioUrl && detail.meta.audioClock === 'capture' && !detail.meta.untimed
  const segments = useMemo(() => all.map((segment, index) => ({
    ...segment,
    endedAtMs: cueEnd(all, index),
    sourceText: formatChineseCaption(segment.sourceText, segment.sourceLanguage ?? detail?.meta.sourceLanguage ?? 'auto'),
    translations: chosen ? segment.translations.filter(item => item.targetLanguage === chosen) : segment.translations,
  })), [all, chosen, detail])
  const visibleSegments = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return segments.filter(row => (!review || row.review) && (!needle ||
      [row.sourceText, row.speakerName || (row.speakerNumber ? t('meeting.speaker', { number: row.speakerNumber }) : t('meeting.unknownSpeaker')),
        ...row.translations.map(item => item.text)].some(text => text && String(text).toLocaleLowerCase().includes(needle))))
  }, [review, query, segments, t])
  const selectedRows = all.filter(row => selected.has(row.segmentId))
  const pages = Math.ceil(visibleSegments.length / LINES_PER_PAGE)
  const currentPage = Math.max(0, Math.min(page, pages - 1))
  const start = currentPage * LINES_PER_PAGE
  const pageFor = useMemo(() => new Map(visibleSegments.map((row, index) =>
    [row.segmentId, Math.floor(index / LINES_PER_PAGE)])), [visibleSegments])
  const back = useCallback(() => navigate(pathOf('records')), [navigate])
  const title = detail ? detail.meta.title || fallbackTitle(detail.meta, t('records.titleFallback')) : t('records.title')
  const go = useCallback((key: string) => {
    setPage(pageFor.get(key) ?? 0)
    setActiveSegmentId(key)
    requestAnimationFrame(() => container.current?.querySelector('[data-segment-id="' + CSS.escape(key) + '"]')
      ?.scrollIntoView({ block: 'center', behavior: 'instant' }))
  }, [pageFor])
  useEffect(() => {
    if (focusId && detail && all.length) {
      go(focusId)
      setFocusId(undefined)
    }
  }, [focusId, detail, go, all])
  useEffect(() => {
    if (!query.trim() || !visibleSegments.length) return
    go(visibleSegments[position % visibleSegments.length].segmentId)
  }, [go, query, position, visibleSegments])
  function jump(step: number) {
    if (visibleSegments.length) setPosition(i => (i + step + visibleSegments.length) % visibleSegments.length)
  }
  function seek(row: CaptionSegment) {
    go(row.segmentId)
    const audio = container.current?.querySelector('audio')
    if (audio && canSeek && row.captureTimed) {
      audio.currentTime = row.startedAtMs / 1000
      void audio.play().catch(cause => notifyError(t('records.audioUnavailable'), { cause }))
    }
  }
  async function modify(edit: RecordEdit) {
    const api = getBridge()?.meetings
    if (!api?.edit || !id) throw new Error('MEETING_UNAVAILABLE')
    const meta = await api.edit(id, edit)
    const updated = await api.read(id)
    if (stores.meetings.getState().detail?.meta.meetingId !== id) return
    setRows(updated)
    setEdits(meta.editVersion)
  }
  const apply = (edit: RecordEdit) => void modify(edit).catch(cause => notifyError(copy('reviewError'), { cause }))
  const send = () => {
    const picked = selected.size ? segments.filter(item => selected.has(item.segmentId)) : visibleSegments
    if (!picked.length || !detail || detail.meta.untimed) return
    openVideoDraft({ name: title, origin: 'record', source: conversation ? 'auto' : detail.meta.sourceLanguage,
      target: chosen || detail.meta.targetLanguage, cues: picked.map(row => ({
        start: row.startedAtMs / 1000,
        end: row.endedAtMs / 1000,
        source: row.sourceText, target: row.translations.find(item => item.state === 'complete')?.text ?? '',
        speaker: row.speakerNumber,
      })) })
  }
  if (id && !detail && !detailFailed && (detailLoading || loadedId !== id)) return <PageLoading />

  return (
    <ErrorBoundary resetKey={path}>
      <div className="nola-record-detail" ref={container}>
        {/*
         * A breadcrumb is a trail of places, not a row of links: the list says which
         * page is current, so the trail is a nav wrapping an ordered list and the
         * last entry carries the current marker.
         */}
        <nav aria-label={t('nav.records')} className="self-start max-w-full">
          <ol className="flex items-center gap-1.5">
            <li className="flex shrink-0 items-center gap-1">
              <a
                href={pathOf('records')}
                className="type-body text-muted no-underline hover:underline"
              >
                {t('nav.records')}
              </a>
              <ChevronRight className="size-3 text-muted" aria-hidden="true" />
            </li>
            <li aria-current="page" className="flex min-w-0 items-center gap-1">
              <span className="type-body text-muted truncate" title={title}>{title}</span>
            </li>
          </ol>
        </nav>
        <PageHeader
          title={title}
          subtitle={detail ? formatDateTime(detail.meta.startedAtMs) + (detail.meta.untimed ? '' : ' · ' + formatClock(detail.meta.durationMs)) : undefined}
          actions={
            <>
              {!!(edits ?? detail?.meta.editVersion) && <Button variant="bare" size="icon" aria-label={copy('undo')}
                tooltip={copy('undo')} onClick={() => apply({ kind: 'undo' })}><Undo2 /></Button>}
              <Button variant="secondary" aria-expanded={notesOpen} disabled={!detail} onClick={() => setNotesOpen(true)}><NotebookPen />{copy('notes')}</Button>
              {!detail?.meta.untimed && <Button variant="secondary" disabled={!segments.length} tooltip={copy('video')} aria-label={copy('video')}
                onClick={send} size="icon"><Clapperboard /></Button>}
              <Button
                variant="secondary"
                onClick={() => setRenameOpen(true)}
              >
                {t('records.rename')}
              </Button>
              <Button
                onClick={() => setExportOpen(true)}
                disabled={!detail}
              >
                <Download data-icon="inline-start" aria-hidden="true" />
                {t('records.export')}
              </Button>
            </>
          }
        />

        <div className="flex flex-1 min-h-0 gap-[var(--panel-gap)]">
        <Card className="nola-record-card nola-record-detail__reading min-w-0 [--caption-tools-width:calc(var(--space-8)*3)]"><CardContent className="card__content">
          <div className="flex flex-wrap items-center gap-2 p-3">
            <Input type="search" className="min-w-0 flex-1 basis-[calc(var(--space-8)*2)]" ref={search}
              aria-label={t('suite.searchDialogueLog')} placeholder={t('suite.searchDialogueLog')} value={query}
              onChange={event => { setQuery(event.target.value); setPosition(0); setPage(0) }}
              onKeyDown={event => { if (event.key === 'Enter') jump(event.shiftKey ? -1 : 1) }} />
            {query && <>
              <span className="type-muted">{visibleSegments.length ? (position % visibleSegments.length) + 1 : 0}/{visibleSegments.length}</span>
              <Button variant="bare" size="icon-sm" tooltip={copy('prev')} aria-label={copy('prev')} onClick={() => jump(-1)}><ChevronUp /></Button>
              <Button variant="bare" size="icon-sm" tooltip={copy('next')} aria-label={copy('next')} onClick={() => jump(1)}><ChevronDown /></Button>
            </>}
            {languages.length > 1 && <SettingSelect id="record-language" className="max-w-full" ariaLabel={copy('language')} value={chosen || 'all'}
              options={[...(conversation ? [{ value: 'all', label: copy('all') }] : []),
                ...languages.map(value => ({ value, label: languageName(value, language) || value }))]}
              onChange={value => setTarget(value === 'all' ? '' : value)} />}
            <Button size="sm" variant={review ? 'default' : 'secondary'} aria-pressed={review}
              onClick={() => { setReview(value => !value); setPage(0) }}><Bookmark />{copy('checking')} · {all.filter(row => row.review).length}</Button>
            {pages > 1 && <>
              <Button variant="bare" size="icon-sm" disabled={!currentPage}
                tooltip={t('records.goToPage', { page: Math.max(1, currentPage) })} aria-label={t('records.goToPage', { page: Math.max(1, currentPage) })}
                onClick={() => go(visibleSegments[start - LINES_PER_PAGE].segmentId)}><ChevronLeft /></Button>
              <span className="type-muted">{currentPage + 1}/{pages}</span>
              <Button variant="bare" size="icon-sm" disabled={currentPage + 1 >= pages}
                tooltip={t('records.goToPage', { page: Math.min(currentPage + 2, pages) })} aria-label={t('records.goToPage', { page: Math.min(currentPage + 2, pages) })}
                onClick={() => go(visibleSegments[start + LINES_PER_PAGE].segmentId)}><ChevronRight /></Button>
            </>}
            {!!selected.size && <Button variant="bare" size="sm" onClick={() => setSelected(new Set())}>
              {t('records.clearSelection')} · {selected.size}
            </Button>}
            {detail?.meta.state === 'interrupted' && <span className="type-muted">{copy('interrupted')}</span>}
          </div>
          {detailFailed ? null : segments.length === 0 ? (
            <div className="flex flex-col items-start gap-4 p-6">
              <h4 className="text-foreground">{t('workspace.nothingYet')}</h4>
              <p className="type-muted text-muted">{t('workspace.nothingYetHint')}</p>
              <Button size="sm" onClick={back}>
                {t('nav.records')}
              </Button>
            </div>
          ) : !visibleSegments.length ? <p role="status">{t('records.noResults')}</p> : (
            <CaptionStage
              key={currentPage}
              segments={visibleSegments.slice(start, start + LINES_PER_PAGE)}
              activeSegmentId={activeSegmentId}
              live={false}
              showSpeaker
              sides={[copy('mine'), copy('other')]}
              rowTools={(row, time, speaker) => {
                const id = row.segmentId
                const edit = (name: boolean) => {
                  const original = all.find(item => item.segmentId === id)
                  const selectedText = document.getSelection()
                  const bubble = selectedText?.anchorNode?.parentElement?.closest('[data-segment-id]')
                  const term = bubble?.getAttribute('data-segment-id') === id ? selectedText?.toString().trim() ?? '' : ''
                  if (original) setEditing({ row: original, speaker: name, term })
                }
                return <>
                  <Button variant="bare" size="sm" className="max-w-full min-w-0" tooltip={speaker} onClick={() => edit(true)}><span className="truncate">{speaker}</span></Button>
                  {!detail?.meta.untimed && <Button variant="bare" size="sm" onClick={() => seek(row)}
                    className="nola-caption-message-time">{time}</Button>}
                  <div className="flex items-center gap-1">
                    <Checkbox aria-label={copy('selected') + ' ' + time} checked={selected.has(id)} onCheckedChange={checked => {
                      const next = new Set(selected)
                      if (checked) next.add(id)
                      else next.delete(id)
                      setSelected(next)
                    }} />
                    <Button variant="bare" size="icon-xs" tooltip={copy('correct')} aria-label={copy('correct')} onMouseDown={event => event.preventDefault()}
                      onClick={() => edit(false)}><Pencil /></Button>
                    <Button variant="bare" size="icon-xs" tooltip={copy(row.review ? 'unflag' : 'flag')} aria-label={copy(row.review ? 'unflag' : 'flag')}
                      aria-pressed={!!row.review} onClick={() => apply({ kind: 'flag', ids: [id], value: !row.review })}>
                      <Bookmark fill={row.review ? 'currentColor' : 'none'} />
                    </Button>
                  </div>
                </>
              }}
            />
          )}

          </CardContent>
          {(!gameRecord && !detail?.meta.untimed && !conversation || detail?.audioUrl) && <CardFooter className="p-0">
            {detail?.audioUrl ? <AudioPlayer
              src={detail.audioUrl}
              title={detail.meta.title}
              durationMs={detail.meta.audioDurationMs ?? undefined}
              className="max-w-none"
              onTimeChange={(ms) => {
                if (!detail || !canSeek) return
                // Which sentence the playhead is on: the last one starting at or before now.
                let segmentId: string | undefined
                for (const segment of detail.segments) {
                  if (!segment.captureTimed) continue
                  if (segment.startedAtMs <= ms) segmentId = segment.segmentId
                  else break
                }
                const nextPage = segmentId ? pageFor.get(segmentId) : undefined
                if (segmentId !== activeSegmentId && nextPage !== undefined) setPage(nextPage)
                setActiveSegmentId(segmentId)
              }}
            /> : <p className="p-[var(--panel-padding)] type-muted">{t('records.audioUnavailable')}</p>}
          </CardFooter>}
        </Card>

        {editing && <RecordCorrection {...editing} target={chosen || editing.row.translations[0]?.targetLanguage || ''}
          rows={all} onSave={modify} close={() => setEditing(undefined)} />}
        {notesOpen && detail && <RecordNotes meta={detail.meta} rows={all} selection={selectedRows}
          initial={draftNotes ?? detail.meta.notes ?? ''}
          go={key => { setReview(false); setQuery(''); setFocusId(key) }}
          close={value => { setDraftNotes(value); setNotesOpen(false) }}
          onSave={async value => { await actions.meetings.setMeetingNotes(detail.meta.meetingId, value) }} />}
        </div>
      </div>

      <ExportDialog
        meetingId={id ?? null}
        selection={selected.size ? [...selected] : undefined}
        target={chosen}
        isOpen={exportOpen}
        onOpenChange={setExportOpen}
      />

      <RenameDialog
        meetingId={renameOpen ? (id ?? null) : null}
        initialTitle={detail?.meta.title ?? ''}
        onClose={() => setRenameOpen(false)}
      />
    </ErrorBoundary>
  )
}

