import { useState } from 'react'
import { z } from 'zod'
import { NotebookText } from 'lucide-react'
import type { AvailableModel } from '@/available-models'
import type { CaptionSegment, MeetingMeta } from '@/bridge'
import { notifyError } from '@/components/primitives/notify'
import { EmptyState } from '@/components/ui/empty'
import { pathOf, useRoute } from '@/routes'
import { useI18n } from '@/i18n'
import { actions, getBridge, stores, useStore } from '@/store'
import { meetingMinutes, minuteSections, type MeetingMinutes } from '../../../shared/meeting-record'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { sceneModelBinding } from '../../../shared/model-policy'

const items = z.array(z.string()).default([])
const response = z.object({
  overview: z.string(),
  decisions: items,
  tasks: items,
  questions: items,
})

function batches(rows: CaptionSegment[]) {
  const chunks: string[] = []
  let input = ''
  for (const row of rows) {
    if (!row.sourceText.trim()) continue
    const item = JSON.stringify({ speaker: row.speakerName || row.speakerNumber,
      side: row.direction, text: row.sourceText })
    if (input && input.length + item.length + 3 > 16000) {
      chunks.push('[' + input + ']')
      input = ''
    }
    if (item.length + 2 > 16000) throw new Error('MEETING_LINE_TOO_LONG')
    input += (input ? ',' : '') + item
  }
  if (input) chunks.push('[' + input + ']')
  return chunks
}

export function useMinutesModel(models: AvailableModel[]) {
  const binding = useStore(stores.settings, state => state.settings && sceneModelBinding(state.settings, 'llm'))
  return models.find(item => item.binding === binding) ?? models[0]
}

export async function generateRecordMinutes(meta: MeetingMeta, rows: CaptionSegment[], model: string, onProgress: (current: number, total: number) => void) {
  const draft = getBridge()?.meetings.draft
  if (!draft) throw new Error('MEETING_UNAVAILABLE')
  const chunks = batches(rows)
  const result: MeetingMinutes = []
  for (const [index, chunk] of chunks.entries()) {
    onProgress(index + 1, chunks.length)
    const raw = await draft(model, chunk)
    const json = raw.replace(/^[\s\S]*?<\/think>/i, '').trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')
    const parsed = response.parse(JSON.parse(json))
    for (const section of minuteSections) {
      const values = section === 'overview' ? [parsed.overview] : parsed[section]
      for (const value of values) {
        const text = value.trim().replace(/^\d+[.、]\s*/, '')
        if (text && !result.some(item => item.section === section && item.text === text)) result.push({ section, text })
      }
    }
  }
  await actions.meetings.saveMinutes(meta.meetingId, meetingMinutes.parse(result), meta.transcriptRevision ?? 0)
}

export function useMinutesGeneration(meta: MeetingMeta | undefined, rows: CaptionSegment[], models: AvailableModel[]) {
  const copy = useMeetingCopy()
  const { t } = useI18n()
  const { navigate } = useRoute()
  const model = useMinutesModel(models)
  const [progress, setProgress] = useState('')

  async function generate() {
    if (!meta || !rows.length || progress) return
    if (!model) {
      notifyError(copy('noChat'), { action: { label: t('nav.models'), onPress: () => navigate(pathOf('models')) } })
      return
    }
    try {
      await generateRecordMinutes(meta, rows, model.binding, (current, total) => {
        setProgress(copy('working') + (total > 1 ? ` ${current}/${total}` : ''))
      })
    } catch (cause) {
      notifyError(t('workbench.taskFailed'), { cause })
    } finally {
      setProgress('')
    }
  }

  return { generate, progress, tooltip: model?.origin === 'cloud' ? copy('cloudMinutes') : undefined }
}

export function RecordMinutes({ points }: { points: MeetingMinutes }) {
  const copy = useMeetingCopy()
  const { language } = useI18n()
  if (!points.length) return <EmptyState icon={NotebookText} label={copy('noMinutes')} />
  const sections = minuteSections.filter(key => points.some(point => point.section === key))
  return <div className="nola-scrollbar min-h-0 flex-1 overflow-y-auto px-(--nola-page-padding) py-4">
    <div className="type-body flex max-w-3xl flex-col gap-4 wrap-anywhere select-text">
      {sections.map((section, index) => {
        const items = points.filter(point => point.section === section)
        return <section key={section} className="flex flex-col gap-2">
          <h3 className="type-body font-medium">{language.startsWith('zh') ? '一二三四'[index] + '、' : (index + 1) + '. '}{copy(section)}</h3>
          {items.map((point, i) => <p key={i} className="whitespace-pre-wrap">
            {items.length > 1 && section !== 'overview' && (i + 1) + '. '}{point.text}
          </p>)}
        </section>
      })}
    </div>
  </div>
}
