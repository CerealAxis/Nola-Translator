import { TruncatedText } from '@/components/ui/tooltip'
import { Label } from '@/components/ui/label'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import QwenAvatar from '@lobehub/icons/es/Qwen/components/Avatar'
import AlibabaAvatar from '@lobehub/icons/es/Alibaba/components/Avatar'
import HunyuanAvatar from '@lobehub/icons/es/Hunyuan/components/Avatar'
import UnslothAvatar from '@lobehub/icons/es/Unsloth/components/Avatar'
import BilibiliAvatar from '@lobehub/icons/es/Bilibili/components/Avatar'
import MetaAvatar from '@lobehub/icons/es/Meta/components/Avatar'

import type { ResourceRecord } from '@/bridge'
import { useI18n } from '@/i18n'
import { modelImportEntry } from '../../../shared/model-import-catalog'
import type { ComputeSettings, ComputeSnapshot, RuntimeSnapshot } from '../../../shared/compute'
import { formatBytes } from './ModelCard'
import { modelFit, type ModelFitEngine } from './model-fit'
import { visualModelName, visualSeriesOf } from './visual-model-display'
import { hasModelMark, ModelMark } from './modelBrand'

function repositoryName(record: ResourceRecord): string {
  const url = modelImportEntry(record.resourceId)?.sources.huggingface?.repositoryUrl
  if (!url) return record.name
  const path = new URL(url).pathname.split('/').filter(Boolean)
  return path.length >= 2 ? `${path[0]}/${path[1]}` : record.name
}

function modelDisplayName(record: ResourceRecord): string {
  if (visualSeriesOf(record)) return visualModelName(record)
  if (record.resourceId.startsWith('haas-ja-') || record.resourceId.startsWith('whisper-') || record.resourceId.startsWith('translategemma-')
    || record.resourceId.startsWith('moss-transcribe-diarize-') || record.resourceId.startsWith('tts-moss-tts-')) return record.name
  const files = modelImportEntry(record.resourceId)?.sources.huggingface?.files ?? []
  const gguf = files.find(file => file.path.toLowerCase().endsWith('.gguf') && !file.path.toLowerCase().includes('mmproj'))
  return gguf ? `${repositoryName(record)}/${gguf.path.split('/').at(-1)}` : repositoryName(record)
}

function PublisherAvatar({ record }: { record: ResourceRecord }) {
  if (!hasModelMark(record)) return null
  const publisher = repositoryName(record).split('/')[0]?.toLowerCase()
  const AvatarIcon = publisher === 'qwen' ? QwenAvatar
    : publisher === 'funaudiollm' ? AlibabaAvatar
      : publisher === 'tencent' ? HunyuanAvatar
        : publisher === 'unsloth' || publisher === 'unslothai' ? UnslothAvatar
          : publisher === 'indexteam' ? BilibiliAvatar
            : publisher === 'facebook' ? MetaAvatar : null
  return <span className="models-family-dialog__publisher" aria-hidden="true">{AvatarIcon ? <AvatarIcon size={26} /> : <ModelMark record={record} kind={record.kind} size={22} brandColors />}</span>
}

export function FamilyModelSelect({ selected, records, installedIds, engine, compute, computeSnapshot, runtimes, onChange }: {
  selected: ResourceRecord
  records: readonly ResourceRecord[]
  installedIds?: ReadonlySet<string>
  engine?: ModelFitEngine
  compute: ComputeSettings
  computeSnapshot?: ComputeSnapshot | null
  runtimes?: RuntimeSnapshot['local'] | null
  onChange: (resourceId: string) => void
}) {
  const { t } = useI18n()
  const label = t('offline.modelChoice')
  const isInstalled = (record: ResourceRecord) => installedIds?.has(record.resourceId) ?? record.installed
  const badges = (record: ResourceRecord, className: string) => {
    const installed = isInstalled(record)
    const fit = engine ? modelFit(record, engine, compute, computeSnapshot, runtimes) : null
    if (!installed && !fit) return null
    return <span className={className}>
      {installed && <Badge variant="success">{t('models.installed')}</Badge>}
      {fit && <Badge variant={fit === 'recommended' ? 'success' : 'secondary'} aria-label={t(`models.${fit}`)}>{t(`models.${fit}`)}</Badge>}
    </span>
  }
  return <div className="select models-family-dialog__model-select">
    <Select value={selected.resourceId} aria-label={label} onValueChange={key => { if (typeof key === 'string') onChange(key) }}>
      <Label>{label}</Label>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue>
          <span className="models-family-dialog__selected-model">
            <PublisherAvatar record={selected} />
            <TruncatedText>{modelDisplayName(selected)}</TruncatedText>
            <small>{formatBytes(selected.downloadBytes ?? selected.installedBytes)}</small>
            {badges(selected, 'models-family-dialog__selected-model-badges')}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        <SelectGroup className="models-family-dialog__model-list">
          {records.map(record => <SelectItem key={record.resourceId} value={record.resourceId} disabled={isInstalled(record)} label={modelDisplayName(record)}>
            <PublisherAvatar record={record} />
            <span className="models-family-dialog__model-text">
              <TruncatedText detail={isInstalled(record) ? t('models.installed') : undefined}>{modelDisplayName(record)}</TruncatedText>
              <small>{formatBytes(record.downloadBytes ?? record.installedBytes)}</small>
            </span>
            {badges(record, 'models-family-dialog__model-badges')}
          </SelectItem>)}
        </SelectGroup>
      </SelectContent>
    </Select>
  </div>
}
