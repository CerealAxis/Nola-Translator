import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { AudioLines, BookOpen, ChevronRight, Gamepad2, Headphones, ScanText, type LucideIcon } from 'lucide-react'
import { languageName, type MeetingMeta } from '@/bridge'
import { dismissNotice, notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { endedAt, formatDateTime, formatDuration, sortByEndTime } from '@/features/records/recordLogic'
import { useI18n, type TranslationKey, type UiLanguage } from '@/i18n'
import { pathOf, recordPath, useRoute } from '@/routes'
import { actions, stores, useStore } from '@/store'
import { HomeListRow } from './HomeListRow'
import { HomeAnimatedList } from './HomeAnimatedList'

const recentLimit = 3
const features = {
  workspace: { icon: AudioLines, name: 'home.quickStart' },
  meeting: { icon: Headphones, name: 'meeting.navTitle' },
  'screen-translation': { icon: ScanText, name: 'screen.navTitle' },
  'game-translation': { icon: Gamepad2, name: 'suite.gameTitle' },
  'comic-translation': { icon: BookOpen, name: 'suite.comicTitle' },
} satisfies Record<string, { icon: LucideIcon; name: TranslationKey }>

type RecentFeature = keyof typeof features
type RecordFeature = Extract<RecentFeature, 'workspace' | 'meeting' | 'game-translation'>

const filters = ['all', ...Object.keys(features) as RecentFeature[]] as const

function featureOf(record: MeetingMeta): RecordFeature {
  switch (record.sourceKind) {
    case 'game': return 'game-translation'
    case 'meeting': return 'meeting'
    default: return 'workspace'
  }
}

function hasRecordContent(record: MeetingMeta): boolean {
  return record.segmentCount > 0 || Boolean(record.audioFile || record.notes?.trim())
}

function recordDetail(record: MeetingMeta, locale: UiLanguage): string {
  const source = languageName(record.sourceLanguage, locale)
  const languages = record.targetLanguage && record.targetLanguage !== 'none'
    ? source + ' → ' + languageName(record.targetLanguage, locale)
    : source
  return [languages, formatDateTime(endedAt(record)), formatDuration(record.durationMs)].join(' · ')
}

export function RecentMeetings(): ReactNode {
  const { t, language } = useI18n()
  const { navigate } = useRoute()
  const meetings = useStore(stores.meetings, state => state.meetings)
  const loading = useStore(stores.meetings, state => state.loading)
  const loaded = useStore(stores.meetings, state => state.loaded)
  const error = useStore(stores.meetings, state => state.error)
  const ordered = useMemo(() => sortByEndTime(meetings, false), [meetings])
  const failed = !loaded && !loading && error !== null
  const reportedError = useRef<string | null>(null)
  const errorNotice = useRef<string | null>(null)
  const retryLoad = useCallback(() => {
    if (errorNotice.current) dismissNotice(errorNotice.current)
    errorNotice.current = null
    void actions.meetings.loadMeetings().catch(() => undefined)
  }, [])

  useEffect(() => {
    if (failed && error && reportedError.current !== error) {
      if (errorNotice.current) dismissNotice(errorNotice.current)
      reportedError.current = error
      errorNotice.current = notifyError(t('errors.meetingsLoadFailed'), {
        cause: error,
        action: { label: t('common.retry'), onPress: retryLoad },
      })
    } else if (!failed) {
      reportedError.current = null
      if (loaded && errorNotice.current) dismissNotice(errorNotice.current)
      if (loaded) errorNotice.current = null
    }
  }, [error, failed, loaded, retryLoad, t])

  useEffect(() => () => {
    if (errorNotice.current) dismissNotice(errorNotice.current)
  }, [])

  if (failed) return null

  const action = (feature: RecentFeature, record?: MeetingMeta) => {
    const hasRecord = record !== undefined && hasRecordContent(record)
    const label = t(hasRecord ? 'homeRecent.openRecord' : 'homeRecent.openFeature')
    const title = t(features[feature].name)
    const destination = hasRecord ? recordPath(record.meetingId) : pathOf(feature)
    return (
      <Button variant="secondary" size="sm" aria-label={label + ' · ' + title} onClick={() => navigate(destination)}>
        {label}<ChevronRight data-icon="inline-end" aria-hidden="true" />
      </Button>
    )
  }

  return (
    <section className="nola-home-section" aria-labelledby="home-recent-heading">
      <h3 id="home-recent-heading" className="nola-home-section__heading">{t('homeRecent.title')}</h3>
      <Card className="nola-home__recent">
        <Tabs defaultValue="all">
          <CardHeader>
            <TabsList aria-label={t('homeRecent.filters')} className="nola-home-recent-filters">
              {filters.map(filter => (
                <TabsTrigger key={filter} value={filter}>
                  {filter === 'all' ? t('homeRecent.all') : t(features[filter].name)}
                </TabsTrigger>
              ))}
            </TabsList>
          </CardHeader>
          <CardContent>
            {filters.map(filter => {
              const records = (filter === 'all' ? ordered : ordered.filter(record => featureOf(record) === filter))
                .slice(0, recentLimit)
              const emptyFeature = filter === 'all' ? 'workspace' : filter
              const canHaveRecords = filter !== 'screen-translation' && filter !== 'comic-translation'
              return (
                <TabsContent key={filter} value={filter}>
                  <HomeAnimatedList
                    items={records}
                    label={t('homeRecent.title')}
                    getKey={record => record.meetingId}
                    renderItem={record => {
                      const feature = featureOf(record)
                      return <HomeListRow
                        icon={features[feature].icon}
                        title={t(features[feature].name)}
                        detail={recordDetail(record, language)}
                        action={action(feature, record)}
                      />
                    }}
                  />
                  {records.length === 0 && (canHaveRecords && loading ? (
                    <div className="grid gap-3 py-3" aria-busy="true">
                      {Array.from({ length: recentLimit }, (_, index) => (
                        <Skeleton key={index} className="h-10 w-full rounded-lg" />
                      ))}
                    </div>
                  ) : (
                    <HomeListRow
                      icon={features[emptyFeature].icon}
                      title={t(features[emptyFeature].name)}
                      detail={t('homeRecent.empty')}
                      action={action(emptyFeature)}
                    />
                  ))}
                </TabsContent>
              )
            })}
          </CardContent>
        </Tabs>
      </Card>
    </section>
  )
}
