import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from '@/components/ui/select'
import { Pagination, PaginationContent, PaginationItem, PaginationLink } from '@/components/ui/pagination'
import { PageLoading } from '@/components/primitives/PageLoading'
import type { RecordSelection } from './RecordsTable'
import { History, SearchX, Search } from 'lucide-react'
import { ErrorBoundary, PageHeader } from '@/components/primitives'
import { dismissNotice, notifyError, notifySuccess, notifyWarning } from '@/components/primitives/notify'
import { useI18n } from '@/i18n'
import { pathOf, recordPath, useRoute } from '@/routes'
import { actions, getBridge, isEngineConnected, stores, useStore } from '@/store'
import type { RecordHit } from '../../../shared/meeting-record'
import { recordFocus } from '@/store/meetingStore'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { LANGUAGE_LABELS, languageName } from '@/bridge'
import type { MeetingMeta } from '@/bridge'
import { RenameDialog } from './RenameDialog'
import { ExportDialog } from './ExportDialog'
import { RecordsTable } from './RecordsTable'
import { clampPage, matches, pageNumbers, sortByEndTime } from './recordLogic'

const PAGE_SIZES = [10, 20, 50, 100]
const DEFAULT_PAGE_SIZE = 20

export function RecordsPage(): ReactNode {
  const { t, language } = useI18n()
  const { navigate, path } = useRoute()
  const meetings = useStore(stores.meetings, (state) => state.meetings)
  const loaded = useStore(stores.meetings, (state) => state.loaded)
  const loading = useStore(stores.meetings, (state) => state.loading)
  const loadError = useStore(stores.meetings, (state) => state.error)
  const pendingIds = useStore(stores.meetings, (state) => state.pendingIds)
  const [filterText, setFilterText] = useState('')
  const copy = useMeetingCopy()
  const [hits, setHits] = useState(new Map<string, RecordHit>())
  useEffect(() => {
    const search = getBridge()?.meetings?.search
    setHits(new Map())
    if (!filterText.trim() || !search) return
    let stale = false
    const timer = setTimeout(() => void search(filterText).then(results => {
      if (!stale) setHits(new Map(results.map(hit => [hit.meetingId, hit])))
    }).catch(cause => { if (!stale) notifyError(t('errors.meetingsLoadFailed'), { cause }) }), 200)
    return () => { stale = true; clearTimeout(timer) }
  }, [filterText, meetings, t])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [sortAscending, setSortAscending] = useState(false)
  const [selection, setSelection] = useState<RecordSelection>(new Set())
  const [renaming, setRenaming] = useState<MeetingMeta | null>(null)
  const [exporting, setExporting] = useState<MeetingMeta | null>(null)
  const reportedLoadError = useRef<string | null>(null)

  useEffect(() => {
    // The store keeps the failure and the effect below reports it; this call only asks again.
    void actions.meetings.loadMeetings().catch(() => undefined)
  }, [])

  const loadFailed = !loaded && !loading && loadError !== null
  const retryLoad = useCallback(() => {
    // A load already in progress resolves without reading anything.
    if (stores.meetings.getState().loading) return
    void actions.meetings.loadMeetings().catch(() => undefined)
  }, [])
  useEffect(() => {
    if (!loadFailed || !loadError) {
      reportedLoadError.current = null
      return
    }
    if (reportedLoadError.current === loadError) return
    reportedLoadError.current = loadError
    notifyError(t('errors.meetingsLoadFailed'), {
      cause: loadError,
      action: { label: t('common.retry'), onPress: retryLoad },
    })
  }, [loadError, loadFailed, retryLoad, t])
  const filtered = useMemo(() => {
    const text = filterText.trim().toLowerCase()
    const languageLabel = (code: string) => {
      const label = LANGUAGE_LABELS[code]
      return label ? languageName(code, language) : code
    }
    return sortByEndTime(meetings.filter((meeting) => hits.has(meeting.meetingId) || matches(meeting, text) ||
      languageLabel(meeting.sourceLanguage).toLowerCase().includes(text) ||
      languageLabel(meeting.targetLanguage).toLowerCase().includes(text)), sortAscending)
  }, [meetings, filterText, sortAscending, language, hits])
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = clampPage(page, filtered.length, pageSize)
  const visible = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)

  /**
   * A selection is only ever acted on through `filtered`, so ids that have
   * since left the list — deleted elsewhere, or dropped by the current search —
   * are counted out here rather than carried as ghosts that inflate the count and
   * target a record the user cannot see.
   */
  const selectedIds = useMemo(() => {
    const available = new Set(filtered.map((meeting) => meeting.meetingId))
    const keys = selection === 'all' ? visible.map((meeting) => meeting.meetingId) : [...selection]
    return keys.filter((id): id is string => typeof id === 'string' && available.has(id))
  }, [selection, filtered, visible])
  const selectedCount = selectedIds.length

  const startSession = () => navigate(pathOf('workspace'))
  const deleteRecords = (ids: string[]) => {
    const available = new Set(stores.meetings.getState().meetings.map(row => row.meetingId))
    const targets = ids.filter(id => available.has(id))
    if (!targets.length) return
    setSelection(current => {
      const next = new Set(current === 'all' ? selectedIds : current)
      for (const id of targets) next.delete(id)
      return next
    })
    const waitForUndo = () => new Promise<boolean>(resolve => {
      const message = targets.length === 1
        ? t('records.deletedOne')
        : t('records.deletedMany', { count: targets.length })
      const notice = notifySuccess(message, {
        duration: 10000,
        action: {
          label: t('records.undoDelete'),
          onPress: () => {
            resolve(false)
            dismissNotice(notice)
          },
        },
        onRemove: () => resolve(true),
      })
    })
    void actions.meetings.removeMeetings(targets, waitForUndo).then(({ removed, failed }) => {
      if (!failed.length) return
      const failedIds = failed.map(({ id }) => id)
      setSelection(current => current === 'all' ? current : new Set([...current, ...failedIds]))
      if (!removed.length) {
        notifyError(t('records.deleteFailed'))
        return
      }
      const notice = notifyWarning(t('records.deletePartialFailed'), {
        description: t('records.deletePartialDescription', { removed: removed.length, failed: failed.length }),
        action: {
          label: t('common.retry'),
          onPress: () => {
            dismissNotice(notice)
            deleteRecords(failedIds)
          },
        },
      })
    }).catch((cause: unknown) => {
      notifyError(t('records.deleteFailed'), { cause })
    })
  }
  const isSearching = filterText.trim().length > 0
  if (!loaded && !loadFailed && isEngineConnected()) return <PageLoading />

  return (
    <ErrorBoundary resetKey={path}>
      <div className="nola-record-page">
        <PageHeader title={t('nav.records')} subtitle={t('records.subtitle')} actions={<>
          <InputGroup className="nola-record-page__search-field">
            <InputGroupInput type="search" value={filterText} onChange={(event) => { setFilterText(event.target.value); setPage(1); setSelection(new Set()) }} aria-label={t('records.search')} placeholder={copy('search')} />
            <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
          </InputGroup>
          {!loadFailed && !filtered.length && <Button onClick={isSearching ? () => setFilterText('') : startSession}>
            {isSearching ? t('records.clearSearch') : t('records.startFirst')}
          </Button>}
          {selectedCount > 0 ? (
            <div className="nola-record-page__bulk">
              <Button variant="secondary" size="sm" onClick={() => setSelection(new Set())}>{t('records.clearSelection')}</Button>
              <Button variant="danger" size="sm" onClick={() => deleteRecords(selectedIds)}>{t('records.deleteSelected', { count: selectedCount })}</Button>
            </div>
          ) : null}
        </>} />
        <Card className="nola-record-card">
          <CardContent className="flex flex-1 flex-col">
            {loadFailed ? null : filtered.length === 0 ? (
              <EmptyState icon={isSearching ? SearchX : History} label={isSearching ? t('records.noResults') : t('records.noRecords')} />
            ) : <>
              <RecordsTable meetings={visible} hits={hits} pendingIds={pendingIds} sortAscending={sortAscending} onSortChange={setSortAscending} selectedKeys={selection} onSelectionChange={setSelection} onOpen={(id) => {
                const hit = hits.get(id)
                if (hit) recordFocus.set(id, hit)
                navigate(recordPath(id))
              }} onRename={setRenaming} onExport={setExporting} onDelete={meeting => deleteRecords([meeting.meetingId])} />
            </>}
          </CardContent>
          {filtered.length > 0 ? <CardFooter className="nola-record-page__footer">
            <div className="nola-record-page__paging">
              <span className="nola-record-page__per-page">{t('records.perPage')}</span>
              <Select value={String(pageSize)}
                onValueChange={(key) => {
                  const next = Number(key)
                  if (!Number.isInteger(next)) return
                  setPageSize(next)
                  setPage(1)
                }}>
                <SelectTrigger className="nola-record-page__page-size" aria-label={t('records.pageSize')}><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup>{PAGE_SIZES.map((size) => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}</SelectGroup></SelectContent>
              </Select>
              <Pagination aria-label={t('records.title')}><PaginationContent>
                <PaginationItem><PaginationLink disabled={safePage <= 1} onClick={() => setPage(Math.max(1, safePage - 1))} aria-label={t('records.goToPage', { page: Math.max(1, safePage - 1) })}>‹</PaginationLink></PaginationItem>
                {pageNumbers(safePage, pageCount).map((value) => <PaginationItem key={value}><PaginationLink isActive={value === safePage} onClick={() => setPage(value)} aria-label={t('records.goToPage', { page: value })}>{value}</PaginationLink></PaginationItem>)}
                <PaginationItem><PaginationLink disabled={safePage >= pageCount} onClick={() => setPage(Math.min(pageCount, safePage + 1))} aria-label={t('records.goToPage', { page: Math.min(pageCount, safePage + 1) })}>›</PaginationLink></PaginationItem>
              </PaginationContent></Pagination>
            </div>
          </CardFooter> : null}
        </Card>
      </div>
      <RenameDialog meetingId={renaming?.meetingId ?? null} initialTitle={renaming?.title ?? ''} onClose={() => setRenaming(null)} />
      <ExportDialog meetingId={exporting?.meetingId ?? null} isOpen={exporting !== null} onOpenChange={(open) => { if (!open) setExporting(null) }} />
    </ErrorBoundary>
  )
}

