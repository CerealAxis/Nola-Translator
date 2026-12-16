import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Clock3, Pause, Play, RefreshCw, Settings2, ZoomIn, ZoomOut } from 'lucide-react'
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/button'
import { dismissNotice, notifyError } from '@/components/primitives/notify'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { performanceWindow, type Sample } from './performance-monitor-data'
import { useI18n } from '@/i18n'
import { liveText } from '@/i18n/live-translation'
import { useMonitorCopy } from './performance-monitor-copy'
import type { GatewayPerformanceSnapshot } from '../../../shared/gateway-performance'

type Series = { id: string; label: string; color: number }
const Appearance = createContext({ grid: true, legend: true, start: 0, end: 0 })
const panelScales = [{ columns: 4, height: 9 }, { columns: 3, height: 11 }, { columns: 2, height: 14 }, { columns: 1, height: 19 }]
const axisTime = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const time = (value: number) => timeFormat.format(value)

function Filter({ label, value, options, change, clock }: {
  label: string; value: string; options: { value: string; label: string }[]; change: (value: string) => void; clock?: boolean
}) {
  return <Select value={value} items={options} onValueChange={next => { if (next !== null) change(next) }}>
    <SelectTrigger aria-label={label}>{clock && <Clock3 aria-hidden="true" />}<SelectValue /></SelectTrigger>
    <SelectContent><SelectGroup>{options.map(option =>
      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
    )}</SelectGroup></SelectContent>
  </Select>
}

function Plot({ title, data, series, unit = '', max, events = false, bars = false, bucketMs, headingValue, summary }: {
  title: string; data: Sample[]; series: Series[]; unit?: string; max?: number; events?: boolean; bars?: boolean
  bucketMs?: number; headingValue?: string; summary?: ReactNode
}) {
  const { grid, legend, start, end } = useContext(Appearance)
  const config = Object.fromEntries(series.map(s => [s.id, { label: s.label, color: 'var(--chart-' + s.color + ')' }]))
  const value = series[0] && data.at(-1)?.[series[0].id]
  const reading = max !== undefined && unit === 'GiB'
    ? (value == null ? '' : value + ' / ') + max + ' ' + unit
    : value == null ? '' : [value, unit].filter(v => v !== '').join(' ')
  const minute = 60_000
  const interval = Math.max(1, Math.ceil((end - start) / (5 * minute))) * minute
  const firstTick = Math.ceil(start / interval) * interval
  const ticks = Array.from({ length: Math.floor((end - firstTick) / interval) + 1 }, (_, i) => firstTick + i * interval)
  const eventMax = data.reduce((high, point) => series.reduce((value, s) => Math.max(value, point[s.id] ?? 0), high), 0)
  const magnitude = 10 ** Math.floor(Math.log10(eventMax || 1))
  const normalized = eventMax / magnitude
  const eventUpper = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude
  const eventTicks = [0]
  for (let tick = Math.min(1, 10 ** Math.floor(Math.log10(eventUpper))); tick < eventUpper; tick *= 10) eventTicks.push(tick)
  eventTicks.push(eventUpper)
  return <section aria-label={title} className="monitor-tile">
    <header className="monitor-tile-header">
      <p className="type-small">{title}</p>
      <span className="type-small tabular-nums text-muted-foreground">
        {headingValue ?? (events ? unit : reading)}
      </span>
    </header>
    {summary}
    <ChartContainer config={config} className="performance-monitor-trend-chart">
      <ComposedChart accessibilityLayer data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
        {grid && <CartesianGrid stroke="var(--border)" />}
        <XAxis dataKey="at" type="number" domain={[start, end]} allowDataOverflow ticks={ticks} tickFormatter={value => axisTime.format(value)} height={22} minTickGap={32} axisLine={false} tickLine={false} />
        <YAxis width="auto" domain={events ? [0, eventUpper] : [0, max || 'auto']} scale={events ? 'symlog' : undefined}
          ticks={events ? eventTicks : undefined} tickCount={4} allowDecimals={events || unit === 'GiB'} axisLine={false} tickLine={false} />
        {max && unit === 'GiB' && <ReferenceLine y={max} stroke="var(--muted-foreground)" strokeDasharray="4 4" />}
        <ChartTooltip content={<ChartTooltipContent
          labelFormatter={(_, payload) => payload[0]
            ? bucketMs ? `${time(payload[0].payload.at - bucketMs / 2)}–${time(payload[0].payload.at + bucketMs / 2)}` : time(payload[0].payload.at)
            : ''}
          formatter={(reading, name, item) => <div className="monitor-tooltip-reading">
            <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ backgroundColor: item.color }} />
            <span className="truncate text-muted-foreground">{config[name ?? '']?.label ?? name}</span>
            <span className="font-medium tabular-nums">{typeof reading === 'number' ? reading.toLocaleString() : String(reading)}</span>
          </div>}
        />} />
        {series.map(s => bars
          ? <Bar key={s.id} name={s.id} dataKey={s.id} fill={'var(--color-' + s.id + ')'} isAnimationActive={false} />
          : <Line key={s.id} name={s.id} dataKey={s.id} type="linear"
            stroke={events ? 'none' : 'var(--color-' + s.id + ')'} strokeWidth={s.id === 'total' ? 2.5 : 1.8}
            dot={events ? { r: 3, fill: 'var(--color-' + s.id + ')', stroke: 'var(--card)', strokeWidth: 1 } : false}
            isAnimationActive={false} connectNulls={false} />)}
      </ComposedChart>
    </ChartContainer>
    {legend && <div className="monitor-legend flex flex-wrap gap-x-3 gap-y-1 type-muted">{series.map(s =>
      <span key={s.id} className="inline-flex items-center gap-2">
        <i aria-hidden="true" className="inline-block h-0.5 w-3" style={{ background: 'var(--chart-' + s.color + ')' }} />{s.label}
      </span>)}</div>}
  </section>
}

function TaskProportion({ active, queued, activeLabel, queuedLabel }: {
  active: number; queued: number; activeLabel: string; queuedLabel: string
}) {
  const total = active + queued
  return <div className="monitor-task-proportion" role="img"
    aria-label={`${activeLabel} ${active} · ${queuedLabel} ${queued}`}>
    <span aria-hidden="true" style={{ width: total ? `${active / total * 100}%` : 0 }} />
    <span aria-hidden="true" style={{ width: total ? `${queued / total * 100}%` : 0 }} />
  </div>
}

export function PerformanceMonitor({ read }: { read?: () => Promise<GatewayPerformanceSnapshot> }) {
  const c = useMonitorCopy()
  const { language } = useI18n()
  const [model, setModel] = useState('all')
  const [gpu, setGpu] = useState('all')
  const [minutes, setMinutes] = useState('5')
  const [paused, setPaused] = useState(false)
  const [scale, setScale] = useState(2)
  const [grid, setGrid] = useState(true)
  const [legend, setLegend] = useState(true)
  const [snapshot, setSnapshot] = useState<GatewayPerformanceSnapshot>(() =>
    ({ end: Date.now(), calls: [], tasks: [], hardware: [] }))
  const [refresh, setRefresh] = useState(0)
  const previousRefresh = useRef(refresh)
  const copy = useRef(c)
  const failureNotice = useRef<string | null>(null)
  copy.current = c
  const clearFailureNotice = () => {
    if (!failureNotice.current) return
    dismissNotice(failureNotice.current)
    failureNotice.current = null
  }
  const reportFailure = (cause: unknown) => {
    if (failureNotice.current) return
    failureNotice.current = notifyError(copy.current('readFailed'), {
      cause,
      action: {
        label: copy.current('refresh'),
        onPress: () => {
          clearFailureNotice()
          setRefresh(value => value + 1)
        },
      },
    })
  }
  useEffect(() => {
    const manuallyRefreshed = previousRefresh.current !== refresh
    previousRefresh.current = refresh
    if (!read) {
      reportFailure(new Error('Performance snapshot bridge unavailable'))
      return
    }
    if (paused && !manuallyRefreshed) return
    let stopped = false
    let timer: number
    const poll = async () => {
      try {
        const next = await read()
        if (!stopped) {
          setSnapshot(next)
          clearFailureNotice()
        }
      } catch (error) {
        if (!stopped) reportFailure(error)
      }
      if (!stopped && !paused) timer = window.setTimeout(poll, 5000)
    }
    void poll()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [paused, read, refresh])
  useEffect(() => () => clearFailureNotice(), [])
  const shared = c('shared')
  const data = useMemo(() => performanceWindow(snapshot, Number(minutes), model, shared), [snapshot, minutes, model, shared])
  useEffect(() => { if (model !== 'all' && !data.models.has(model)) setModel('all') }, [data.models, model])
  useEffect(() => { if (gpu !== 'all' && !data.adapters.some(device => device.id === gpu)) setGpu('all') }, [data.adapters, gpu])
  const modelLines = [
    ...data.modelLines,
    ...(data.eventData.some(point => point.queue != null) ? [{ id: 'queue', label: c('queueTime'), color: 5 }] : []),
    ...(data.eventData.some(point => point.total != null) ? [{ id: 'total', label: c('total'), color: 1 }] : []),
  ]
  const pauseLabel = c(paused ? 'resume' : 'pause')
  const { columns, height } = panelScales[scale]
  return <main aria-label={c('title')} className="performance-monitor-window monitor-dashboard"><div className="performance-monitor">
    <header className="performance-monitor-header">
      <div className="performance-monitor-toolbar">
        <Filter label={c('models')} value={model} change={setModel} options={[{ value: 'all', label: c('models') }, ...Array.from(data.models, ([value, s]) => ({ value, label: s.label }))]} />
        <Filter label={c('devices')} value={gpu} change={setGpu} options={[{ value: 'all', label: c('devices') }, ...data.adapters.map(s => ({ value: s.id, label: s.label }))]} />
        <Filter clock label={c('period')} value={minutes} change={setMinutes} options={['1','5','15','30'].map(value => ({ value, label: value + ' ' + c('minute') }))} />
      </div>
      <div className="performance-monitor-toolbar monitor-time-tools">
        <Button variant="bare" size="icon-sm" aria-label={c('smaller')} tooltip={c('smaller')} disabled={scale === 0} onClick={() => setScale(s => s - 1)}><ZoomOut /></Button>
        <Button variant="bare" size="icon-sm" aria-label={c('larger')} tooltip={c('larger')} disabled={scale === panelScales.length - 1} onClick={() => setScale(s => s + 1)}><ZoomIn /></Button>
        <Button variant="bare" size="icon-sm" aria-label={c('refresh')} tooltip={c('refresh')} onClick={() => setRefresh(value => value + 1)}><RefreshCw /></Button>
        <Button variant="bare" size="icon-sm" aria-label={pauseLabel} tooltip={pauseLabel} onClick={() => setPaused(!paused)}>{paused ? <Play /> : <Pause />}</Button>
        <Popover>
          <PopoverTrigger render={<Button variant="bare" size="icon-sm" aria-label={c('display')} tooltip={c('display')} />}><Settings2 /></PopoverTrigger>
          <PopoverContent align="end" sideOffset={8} aria-label={c('display')} className="w-max min-w-40 gap-[var(--label-gap)] p-[var(--section-heading-gap)] [&>label]:gap-[var(--field-gap)]">
            <label className="flex items-center justify-between">{c('grid')}<Switch checked={grid} onCheckedChange={setGrid}><SwitchThumb /></Switch></label>
            <label className="flex items-center justify-between">{c('legend')}<Switch checked={legend} onCheckedChange={setLegend}><SwitchThumb /></Switch></label>
          </PopoverContent>
        </Popover>
      </div>
    </header>
    {!!snapshot.live?.length && <section className="monitor-tile">
      <table className="w-full text-start type-muted tabular-nums">
        <thead><tr>
          <th className="text-start">{liveText(language, 'timing')}</th>
          <th>P50 · ms</th><th>P95 · ms</th><th>n</th><th>{liveText(language, 'failed')}</th>
        </tr></thead>
        <tbody>{snapshot.live.map(row => <tr key={row.stage} className="text-center">
          <th className="text-start font-normal">{liveText(language, row.stage)}</th>
          <td>{row.p50 ?? '—'}</td><td>{row.p95 ?? '—'}</td><td>{row.applicable ? row.count : 'N/A'}</td>
          <td>{!row.applicable ? 'N/A' : row.failed === undefined ? '—' : row.failed + ' / ' + row.total}</td>
        </tr>)}</tbody>
      </table>
    </section>}
    <Appearance.Provider value={{ grid, legend, start: data.start, end: data.end }}>
    <div className="monitor-tiles" data-compact={scale === 0} style={{ '--monitor-columns': columns, '--monitor-chart-height': `${height}rem` } as CSSProperties}>
      <Plot title={c('latency')} data={data.eventData} series={modelLines} events unit="ms" bucketMs={data.bucketMs} headingValue={`ms · ${c('logScale')}`} />
      <Plot title={c('tasks')} data={data.tasks} series={[{ id: 'active', label: c('active'), color: 1 }, { id: 'queued', label: c('queued'), color: 4 }]}
        bars bucketMs={data.bucketMs} headingValue={`${c('current')} ${data.currentTasks.active + data.currentTasks.queued}`}
        summary={<TaskProportion {...data.currentTasks} activeLabel={c('active')} queuedLabel={c('queued')} />}
      />
    {data.adapters.filter(device => gpu === 'all' || device.id === gpu).map(device =>
      <section key={device.id} aria-label={device.label} className="contents">
          <Plot title={device.label + ' · ' + c('gpuMemory')} data={device.data} series={[
            { id: 'used', label: c('used'), color: 1 },
            ...device.allocations,
          ]} unit="GiB" max={device.capacity} />
          <Plot title={device.label + ' · ' + c('load')} data={device.data} series={[{ id: 'load', label: device.label, color: 2 }]} unit="%" max={100} />
      </section>)}
      <Plot title={c('cpu')} data={data.system} series={[{ id: 'cpu', label: 'CPU', color: 3 }]} unit="%" max={100} />
      <Plot title={c('ram')} data={data.system} series={[{ id: 'ram', label: c('ram'), color: 4 }]} unit="GiB" max={data.ramCapacity} />
    </div>
    </Appearance.Provider>
  </div></main>
}
