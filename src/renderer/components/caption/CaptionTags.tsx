import { useMemo, useState } from 'react'
import { Check, Plus } from 'lucide-react'
import type { CaptionSegment } from '@/bridge'
import { useMeetingCopy } from '@/features/meeting/meeting-copy'
import { useI18n } from '@/i18n'
import { speakerLabel, type RecordEdit } from '../../../shared/meeting-record'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const speakerColors = ['--primary', '--chart-2', '--chart-3', '--chart-4', '--chart-5']
export function SpeakerDot({ number }: { number: number }) {
  const tone = speakerColors[(number - 1) % speakerColors.length]
  return <span aria-hidden className="size-1.5 shrink-0 rounded-full"
    style={{ backgroundColor: 'color-mix(in oklab, var(' + tone + ') 80%, var(--foreground))' }} />
}

export function SpeakerTag({ number, name, render }: { number?: number; name: string; render?: BadgeProps['render'] }) {
  return <Badge variant="outline" className={cn('record-chip', render && 'cursor-pointer hover:bg-accent')} render={render}>
    {number && <SpeakerDot number={number} />}
    <span className="max-w-40 truncate">{name}</span>
  </Badge>
}

export function CaptionTime({ ms, time, onSeek }: { ms: number; time: string; onSeek?: () => void }) {
  if (!Number.isFinite(ms)) return null
  return <Badge variant="outline" className="record-time tabular-nums"
    render={onSeek ? <button type="button" className="cursor-pointer hover:bg-accent" onClick={onSeek} />
      : <time dateTime={'PT' + ms / 1000 + 'S'} />}>
    {time}
  </Badge>
}

export function speakerId(row: CaptionSegment) {
  return row.speakerId || (row.speakerNumber ? '#' + row.speakerNumber : row.speakerName?.trim() || undefined)
}

export function speakerKey(row: CaptionSegment) {
  const key = speakerId(row)
  return key ? [row.direction, key].join(':') : ''
}

export type SpeakerOption = { row: CaptionSegment; number: number; label: string }

export type SpeakerAssignment = Extract<RecordEdit, { kind: 'assign' }>

export function useSpeakerList(all: readonly CaptionSegment[], identified = false) {
  const copy = useMeetingCopy()
  const { t } = useI18n()
  const entries = useMemo(() => {
    const entries = new Map<string, { row: CaptionSegment; number: number }>()
    const reserved = new Set(all.map(row => row.speakerNumber))
    let next = 1
    for (const row of all) {
      const key = speakerKey(row)
      if (!key || entries.has(key)) continue
      while (reserved.has(next)) next++
      entries.set(key, { row, number: row.speakerNumber || next++ })
    }
    return entries
  }, [all])
  const mine = copy('mine')
  const other = copy('other')
  const showSpeakers = entries.size > 0 || identified
  const unidentified = showSpeakers ? copy('unidentified') : ''
  const labels = useMemo<[string, string, string, string]>(() =>
    [mine, other, t('meeting.speaker'), unidentified], [t, mine, other, unidentified])
  const speakerOptions = useMemo(() => Array.from(entries.values(), ({ row, number }) => ({
    row, number, label: speakerLabel({ ...row, speakerNumber: number }, labels),
  })).sort((a, b) => a.number - b.number), [entries, labels])
  const speakers = useMemo(() => new Map(speakerOptions.map(option => [speakerKey(option.row), option])), [speakerOptions])
  return { speakers, labels, speakerOptions }
}

export function SpeakerPicker({ row, speakers, onAssign }: {
  row: CaptionSegment; speakers: ReadonlyMap<string, SpeakerOption>; onAssign: (edit: SpeakerAssignment) => void
}) {
  const copy = useMeetingCopy()
  const [open, setOpen] = useState(false)
  const selected = speakers.get(speakerKey(row))
  const options = open ? Array.from(speakers.values()) : []
  function choose(option?: SpeakerOption) {
    setOpen(false)
    if (option && speakerKey(option.row) === speakerKey(row)) return
    onAssign({
      kind: 'assign', ids: [row.segmentId],
      speaker: option ? speakerId(option.row)! : crypto.randomUUID(),
      number: option?.number ?? (options.at(-1)?.number ?? 0) + 1,
      name: option?.row.speakerName || undefined,
    })
  }
  return <Popover open={open} onOpenChange={setOpen}>
    <SpeakerTag number={selected?.number} name={selected?.label || copy('chooseSpeaker')} render={<PopoverTrigger />} />
    <PopoverContent align="start" aria-label={copy('chooseSpeaker')} className="w-48 gap-1 p-1">
      {open && <div className="nola-scrollbar max-h-56 overflow-y-auto empty:hidden">
        {options.filter(option => option.row.direction === row.direction).map(option => {
          const key = speakerKey(option.row)
          const current = key === speakerKey(row)
          return <Button key={key} variant="bare" size="sm" className="w-full justify-start"
            aria-pressed={current} onClick={() => choose(option)}>
            <SpeakerDot number={option.number} />
            <span className="truncate">{option.label}</span>
            {current && <Check className="ms-auto" aria-hidden />}
          </Button>
        })}
      </div>}
      <Button variant="bare" size="sm" className="justify-start" onClick={() => choose()}>
        <Plus aria-hidden />{copy('addSpeaker')}
      </Button>
    </PopoverContent>
  </Popover>
}
