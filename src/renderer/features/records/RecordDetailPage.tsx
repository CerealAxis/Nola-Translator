import { AudioPlayer } from '@/components/assistant-ui/native/media-player'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronRight, Download } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'

import { CaptionStage } from '@/components/caption'
import { ErrorBoundary, PageHeader } from '@/components/primitives'
import { notifyError } from '@/components/primitives/notify'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useI18n } from '@/i18n'
import { formatChineseCaption } from '@/chinese-script'
import { pathOf, useRoute } from '@/routes'
import { actions, stores, useStore } from '@/store'
import { ExportDialog } from './ExportDialog'
import { RenameDialog } from './RenameDialog'
import { formatDateTime, formatClock } from './recordLogic'

export function RecordDetailPage(): ReactNode {
  const { t } = useI18n()
  const { id, navigate, path } = useRoute()
  const detail = useStore(stores.meetings, (state) => state.detail)
  const detailLoading = useStore(stores.meetings, (state) => state.detailLoading)

  const [query, setQuery] = useState('')
  const [activeSegmentId, setActiveSegmentId] = useState<string>()
  const [exportOpen, setExportOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [detailFailed, setDetailFailed] = useState(false)
  const reportedFailure = useRef<string | null>(null)

  const load = useCallback(function loadDetail() {
    if (!id) return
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
    })
  }, [id, t])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    setQuery('')
    setActiveSegmentId(undefined)
  }, [id])

  const segments = useMemo(() => {
    if (!detail) return []
    return detail.segments.map((segment) => {
      const target =
        segment.translations.find((item) => item.targetLanguage === detail.meta.targetLanguage) ??
        segment.translations.find((item) => item.text !== undefined) ??
        segment.translations[0]
      return {
        ...segment,
        sourceText: formatChineseCaption(segment.sourceText, segment.sourceLanguage ?? detail.meta.sourceLanguage),
        translations: target ? [target] : [],
      }
    })
  }, [detail])

  const gameRecord = detail?.meta.sourceKind === 'game'
  const visibleSegments = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return !gameRecord || !needle ? segments : segments.filter(row => row.sourceText.toLocaleLowerCase().includes(needle) || row.translations.some(item => item.text?.toLocaleLowerCase().includes(needle)))
  }, [gameRecord, query, segments])

  const back = useCallback(() => navigate(pathOf('records')), [navigate])

  const title = detail?.meta.title || t('records.title')

  // The notes body. WorkspacePage debounces writes into `notes` in meeting.json and
  // this screen reads them back. Trimmed because setMeetingNotes stores a whitespace-only
  // value as undefined, but older files need not have gone through that path.
  const notes = detail?.meta.notes?.trim() ?? ''

  return (
    <ErrorBoundary resetKey={path}>
      <div className="nola-record-detail">
        {/*
         * A breadcrumb is a trail of places, not a row of links: the list says which
         * page is current, so the trail is a nav wrapping an ordered list and the
         * last entry carries the current marker.
         */}
        <nav aria-label={t('nav.records')} className="self-start">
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
            <li aria-current="page" className="flex shrink-0 items-center gap-1">
              <span className="type-body text-muted">{title}</span>
            </li>
          </ol>
        </nav>
        <PageHeader
          title={title}
          subtitle={detail ? formatDateTime(detail.meta.startedAtMs) + ' · ' + formatClock(detail.meta.durationMs) : undefined}
          actions={
            <>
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

        <Card className="nola-record-card nola-record-detail__reading"><CardContent className="card__content">
          {gameRecord && <Input type="search" aria-label={t('suite.searchDialogueLog')} placeholder={t('suite.searchDialogueLog')} value={query} onChange={event => setQuery(event.target.value)} />}
          {detailLoading && !detail ? (
            <div className="nola-caption-messages" role="status" aria-label={t('common.loading')}>
              {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-12 w-full" />)}
            </div>
          ) : detailFailed ? null : segments.length === 0 ? (
            <div className="flex flex-col items-start gap-4 p-6">
              <h4 className="text-foreground">{t('workspace.nothingYet')}</h4>
              <p className="type-muted text-muted">{t('workspace.nothingYetHint')}</p>
              <Button size="sm" onClick={back}>
                {t('nav.records')}
              </Button>
            </div>
          ) : !visibleSegments.length ? <p role="status">{t('records.noResults')}</p> : (
            <CaptionStage
              segments={visibleSegments}
              activeSegmentId={activeSegmentId}
              live={false}
              showSpeaker
            />
          )}

          </CardContent>
          {(!gameRecord || detail?.audioUrl) && <CardFooter className="p-0">
            {detail?.audioUrl ? <AudioPlayer
              src={detail.audioUrl}
              title={detail.meta.title}
              durationMs={detail.meta.audioDurationMs ?? undefined}
              className="max-w-none"
              onTimeChange={(ms) => {
                if (!detail) return
                // Which sentence the playhead is on: the last one starting at or before now.
                let segmentId: string | undefined
                for (const segment of detail.segments) {
                  if (segment.startedAtMs <= ms) segmentId = segment.segmentId
                  else break
                }
                setActiveSegmentId(segmentId)
              }}
            /> : <p className="p-[var(--panel-padding)] type-muted">{t('records.audioUnavailable')}</p>}
          </CardFooter>}
        </Card>

        {/* Notes are stored as Markdown and rendered read-only in the meeting detail. */}
        {notes ? (
          <Card className="nola-record-card">
            <CardHeader><CardTitle>{t('homeRecordsUi.notes')}</CardTitle></CardHeader>
            <CardContent className="card__content">
              <div className="flex flex-col gap-3">

                <div className="nola-record-notes-markdown type-body max-h-64 overflow-y-auto break-words text-foreground">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, [rehypeSanitize, { ...defaultSchema, tagNames: [...defaultSchema.tagNames ?? [], 'u'] }]]}>{notes}</ReactMarkdown>
                </div>
              </div>
            </CardContent>
          </Card>
        ) : null}
      </div>

      <ExportDialog
        meetingId={id ?? null}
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

