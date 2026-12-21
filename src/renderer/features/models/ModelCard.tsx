import { Spinner } from '@/components/ui/spinner'
import { Progress } from '@base-ui/react/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card'
import { configurationOf } from '../../../shared/model-capabilities'
import { modelEngines, type InferenceEngine } from '../../../shared/model-engines'
import { modelImportEntry } from '../../../shared/model-import-catalog'

import type { ReactNode } from 'react'
import { Download, X } from 'lucide-react'

import { resourceStateOf } from '@/bridge'
import type { ResourceRecord, ResourceState } from '@/bridge'
import { StatusPill } from '@/components/primitives'
import { useI18n } from '@/i18n'
import type { TranslationKey } from '@/i18n'
import { visualModelName, visualModelDescription } from './visual-model-display'
import { hasModelMark, ModelMark } from './modelBrand'

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

export const BUILTIN_DESCRIPTION_KEYS: Readonly<Record<string, TranslationKey>> = {
  'pp-ocrv5-mobile-onnx': 'screen.ocrDescription',
  'qwen3-asr-1.7b-hf': 'models.descriptions.qwenAsr17',
  'qwen3-asr-0.6b-hf': 'models.descriptions.qwenAsr06',
  'sensevoice-small': 'models.descriptions.senseVoice',
  'hy-mt2-1.8b-q4-k-m': 'models.descriptions.hyMt2Q4',
  'hy-mt2-1.8b-q3-k-m': 'models.descriptions.hyMt2Q3',
  'hy-mt2-1.8b-iq2-m': 'models.descriptions.hyMt2Iq2',
  'hy-mt2-7b-q4-k-m': 'models.descriptions.hyMt2SevenB',
  'index-translate-2b-q4-k-m': 'models.descriptions.indexTranslate2b',
  'index-translate-2b-bf16': 'models.descriptions.indexTranslate2bBf16',
  'index-translate-2b-fp8': 'models.descriptions.indexTranslate2bFp8',
  'index-translate-2b-fp4': 'models.descriptions.indexTranslate2bFp4',
  'index-translate-9b-q4-k-m': 'models.descriptions.indexTranslate9b',
  'index-translate-35b-a3b-q4-k-m': 'models.descriptions.indexTranslate35b',
  'tts-kokoro-crisp-q8-0': 'models.descriptions.kokoroTts',
  'tts-piper-crisp-en-gb-cori-medium': 'models.descriptions.piperTts',
  'tts-cosyvoice3-crisp-0.5b-q4-k': 'models.descriptions.cosyvoice3Tts',
}

export function descriptionKeyOf(record: ResourceRecord): TranslationKey | undefined {
  if (record.resourceId === 'python-opencv') return 'models.opencvDownloadHint'
  if (record.kind === 'detectModel') return 'suite.comicDetectorDescription'
  if (record.kind === 'inpaintModel') return 'suite.inpaintDescription'
  if (record.kind === 'ocrModel') return 'screen.ocrDescription'
  if (record.resourceId.startsWith('qwen35-')) return 'models.descriptions.qwen35Small'
  const builtIn = BUILTIN_DESCRIPTION_KEYS[record.resourceId]
  if (builtIn) return builtIn
  if (record.kind !== 'ttsModel') return undefined
  if (record.resourceId.includes('customvoice')) return 'models.descriptions.qwenTtsCustomVoice'
  if (record.resourceId.includes('voicedesign')) return 'models.descriptions.qwenTtsVoiceDesign'
  return 'models.descriptions.qwenTtsBase'
}

/**
 * Byte counts for humans. A space between number and unit keeps the two readable as
 * separate tokens.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${BYTE_UNITS[0]}`
  const exponent = Math.min(
    BYTE_UNITS.length - 1,
    Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024))),
  )
  const value = bytes / 1024 ** exponent
  const digits = exponent === 0 ? 0 : value >= 100 ? 0 : 1
  return `${value.toFixed(digits)} ${BYTE_UNITS[exponent]}`
}

const PARAMETER_COUNTS = [
  ['haas-ja-', '600M'],
  ['whisper-tiny', '39M'],
  ['whisper-base', '74M'],
  ['whisper-small', '244M'],
  ['whisper-medium', '769M'],
  ['whisper-large-v3-turbo', '809M'],
  ['whisper-large-v3', '1.55B'],
  ['hunyuan-ocr-', '1B'],
  ['hy-mt3-30b-a3b-', '30B'],
  ['sensevoice-small', '234M'],
  ['fun-asr-nano-', '800M'],
  ['fun-asr-mlt-nano-', '800M'],
  ['vibevoice-asr-8b-', '8B'],
  ['vibevoice-asr-', '7B'],
  ['mimo-v2.5-asr-', '7.5B'],
] as const

export function paramsOf(record: ResourceRecord): string | null {
  if (record.resourceId === 'paddleocr-vl-1.6-onnx') return '0.9B'
  const publishedCount = PARAMETER_COUNTS.find(([prefix]) => record.resourceId.startsWith(prefix))
  if (publishedCount) return publishedCount[1]
  const entry = modelImportEntry(record.resourceId)
  if (!entry) return null
  const match = /(?:^|[^0-9A-Za-z])(\d+(?:\.\d+)?[BM](?:-A\d+(?:\.\d+)?[BM])?)(?![0-9A-Za-z])/i.exec(entry.name)
  return match?.[1].toUpperCase() ?? null
}

/** Quantisation tier read from the trusted catalog identifier. */
export function quantizationOf(record: ResourceRecord): string | null {
  const id = record.resourceId.toLowerCase()
  if (id === 'haas-ja-v1.0-crisp-q3-mixed') return 'Q3_K / Q2_K'
  if (id === 'haas-ja-v1.0-pytorch') return 'BF16'
  if (id === 'haas-ja-v1.0-onnx-fp32') return 'FP32'
  if (id.includes('iq2-m')) return 'UD-IQ2_M'
  if (id.endsWith('-iq2')) return 'IQ2'
  const quantizations = [
    ['iq4-nl', 'IQ4_NL'], ['iq4-xs', 'IQ4_XS'],
    ['q2-k', 'Q2_K'],
    ['q3-k-l', 'Q3_K_L'], ['q3-k-m', 'Q3_K_M'], ['q3-k-s', 'Q3_K_S'],
    ['q4-k-m', 'Q4_K_M'], ['q4-k-s', 'Q4_K_S'], ['q4-0', 'Q4_0'], ['q4-1', 'Q4_1'],
    ['q5-k-m', 'Q5_K_M'], ['q5-k-s', 'Q5_K_S'], ['q6-k', 'Q6_K'],
    ['q8-0', 'Q8_0'], ['q4-k', 'Q4_K'],
  ] as const
  const quantization = quantizations.find(([token]) => id.includes(token))
  if (quantization) return quantization[1]
  if (id.includes('nf4')) return 'NF4'
  if (id.includes('int4')) return 'INT4'
  if (id.includes('int8')) return 'INT8'
  if (id.includes('bf16')) return 'BF16'
  if (id.includes('f16')) return 'F16'
  if (id.includes('fp8')) return 'FP8'
  if (id.includes('fp4')) return 'FP4'
  if (id.includes('qwen3-asr') && record.provider === 'qwen3-asr') return 'NF4'
  return null
}

/** The card's meta line: size first, then parameters and quantisation when the id states them. */
export function factsOf(record: ResourceRecord): string[] {
  const facts: string[] = [formatBytes(record.downloadBytes ?? record.installedBytes)]
  const params = paramsOf(record)
  if (params) facts.push(params)
  const quant = quantizationOf(record)
  if (quant) facts.push(quant)
  return facts
}

function isOneOf(value: string, allowed: readonly string[]): boolean {
  return allowed.some((item) => item === value)
}

/** Shared catalog card. A `ResourceRecord` carries no verdict field, so installability is the caller's call. */
export interface ModelCardProps {
  record: ResourceRecord
  /** The engine is installing, removing or cancelling this record. */
  busy: boolean
  /** Hub result: whether it can be installed. False disables the install button. */
  installable?: boolean
  onInstall: () => void
  onCancel: () => void
  /** Secondary action for the whole card (the hub result's "view details"). */
  footer?: ReactNode
  className?: string
  metadata?: ReactNode
  descriptionLoading?: boolean
  descriptionFallback?: string
  supportedEngines?: InferenceEngine[]
}

export function ModelCard({
  record,
  busy,
  installable = true,
  onInstall,
  onCancel,
  footer,
  className = '',
  metadata,
  descriptionLoading = false,
  descriptionFallback = '',
  supportedEngines,
}: ModelCardProps) {
  const { t, language } = useI18n()
  const state: ResourceState = resourceStateOf(record)
  const removal = record.phase === 'remove' && (state === 'removing' || state === 'failed')
  const inFlight = state === 'queued' || state === 'downloading' || state === 'verifying'
  const descriptionKey = descriptionKeyOf(record)
  const description = visualModelDescription(record, language) ?? (descriptionKey ? t(descriptionKey) : record.description || descriptionFallback)

  return <Card className={`models-card h-full ${className}`}>
      {/*
       * The status pills get a row of their own rather than sharing the title's width: the model
       * name is the first thing on the card to be read, and state is the secondary fact.
       */}
      <CardHeader>
        {hasModelMark(record) && <CardAction><span aria-hidden="true" className={`models-card__icon models-card__icon--${record.kind === 'translationModel' ? 'translation' : 'recognition'}`}>
          <ModelMark record={record} kind={record.kind} />
        </span></CardAction>}
          <CardTitle compact>{visualModelName(record)}</CardTitle>
          {descriptionLoading ? <div className="models-card__description-loading" aria-hidden="true">
            <Skeleton className="h-3 w-full rounded-[6px]" />
            <Skeleton className="h-3 w-3/4 rounded-[6px]" />
          </div> : <CardDescription className="card__description">{description}</CardDescription>}
          <span className="models-card__meta tabular">{metadata ?? factsOf(record).join(' · ')}</span>
    </CardHeader>
      <CardContent className="card__content">
      <div className="models-card__status">
        <Badge>{t('modelsSettingsUi.localModels')}</Badge>
        {removal && state === 'removing' ? <StatusPill label={t('modelsSettingsUi.removing')} tone="accent" /> : (record.kind === 'recognitionModel' || record.kind === 'translationModel') && record.installed && !configurationOf(record) ? <StatusPill label={t('modelConfig.pending')} tone="warning" /> : <StatePill state={state} installed={record.installed} />}
        {(supportedEngines ?? modelEngines(record)).map(engine => <Badge key={engine} >{engine === 'pytorch' ? 'PyTorch' : engine === 'crisp' ? 'CrispASR' : engine === 'onnx' ? 'ONNX' : 'llama.cpp'}</Badge>)}
        {record.resourceId.startsWith('hub:local/') ? <Badge >{t('modelsSettingsUi.localImport')}</Badge> : null}
      </div>

      {inFlight ? <ProgressLine record={record} state={state} /> : null}
      </CardContent>

      <CardFooter className="card__footer">
        <Actions
          state={state}
          removal={removal}
          busy={busy}
          installable={installable}
          cancellable={record.cancellable}
          onInstall={onInstall}
          onCancel={onCancel}
        />
        {footer && !removal ? <div className="models-card__details">{footer}</div> : null}
      </CardFooter>
    </Card>

}

/**
 * The state the card shows. A failure is not one of them: the notice tells the user what
 * went wrong, and the card keeps saying what is true about the model. A removal that
 * failed leaves the model in place, so it still counts as installed.
 */
function StatePill({ state, installed }: { state: ResourceState; installed: boolean }) {
  const { t } = useI18n()
  if (state === 'installed') return <Badge variant="success">{t('models.installed')}</Badge>
  if (state === 'failed') return installed
    ? <Badge variant="success">{t('models.installed')}</Badge>
    : <StatusPill label={t('models.notInstalled')} />
  if (state === 'verifying') return <StatusPill label={t('models.verifying')} tone="accent" live />
  if (state === 'queued') return <StatusPill label={t('models.queued')} tone="warning" />
  if (state === 'downloading') return <StatusPill label={t('status.downloading')} tone="accent" live />
  return <StatusPill label={t('models.notInstalled')} />
}

/**
 * Progress bar plus percentage. A queued task has no progress to report yet and renders as 0;
 * everything else uses `progress`, which may arrive as a fraction or already as a percentage.
 */
function ProgressLine({ record, state }: { record: ResourceRecord; state: ResourceState }) {
  const { t } = useI18n()
  const raw = record.progress ?? 0
  const value = state === 'queued' ? 0 : Math.min(1, Math.max(0, raw > 1 ? raw / 100 : raw))

  return (
    <div className="flex flex-col gap-1">
      <Progress.Root
        value={value}
        max={1}
        className="w-full"
        aria-label={t('models.stateLabel')}
      >
        <Progress.Track className="relative h-2 w-full overflow-hidden rounded-sm bg-default">
          <Progress.Indicator className="h-full rounded-sm bg-primary transition-[width] duration-[var(--dur-enter)]" />
        </Progress.Track>
      </Progress.Root>
      <span className="type-muted text-muted tabular">
        {t('models.progress', { percent: Math.round(value * 100) })}
      </span>
    </div>
  )
}

interface ActionsProps {
  state: ResourceState
  removal: boolean
  busy: boolean
  installable: boolean
  cancellable: boolean
  onInstall: () => void
  onCancel: () => void
}

function Actions({
  state,
  removal,
  busy,
  installable,
  cancellable,
  onInstall,
  onCancel,
}: ActionsProps) {
  const { t } = useI18n()

  if (removal) return null

  if (state === 'failed') {
    return (
      <Button disabled={busy} aria-busy={busy}
        variant="default"
        size="sm"

        onClick={onInstall}
      >{busy ? <Spinner /> : null}
        {t('models.retry')}
      </Button>
    )
  }

  if (state === 'queued' || state === 'downloading' || state === 'verifying') {
    return (
      <Button
        variant="secondary"
        size="sm"

        disabled={!cancellable}
        onClick={onCancel}
      >
        <X aria-hidden="true" className="size-4" />
        {t('models.cancel')}
      </Button>
    )
  }

  if (state === 'installed') {
    return null
  }

  return (
    <Button
      variant="default"
      size="sm"

      disabled={(!installable) || (busy)} aria-busy={busy}

      onClick={onInstall}
    >{busy ? <Spinner /> : null}
      <Download aria-hidden="true" className="size-4" />
      {t('models.install')}
    </Button>
  )
}

/**
 * Skeleton. Its geometry has to match the real card or the layout jumps when data lands: a 56px
 * icon block, four text lines, then a full-width button.
 */
export function ModelCardSkeleton({ withDetails = false }: { withDetails?: boolean }) {
  return (
    <Card className={`models-card h-full ${withDetails ? 'models-card--hub' : ''}`}>
      <CardHeader>
        <CardAction><Skeleton className="size-10 rounded-lg" /></CardAction>
        <div className="flex min-w-0 flex-col gap-2">
          <Skeleton className="h-4 w-3/4 rounded-[6px]" />
          <Skeleton className="h-3 w-1/2 rounded-[6px]" />
          <Skeleton className="h-3 w-full rounded-[6px]" />
          <Skeleton className="h-3 w-3/4 rounded-[6px]" />
        </div>
      </CardHeader>
      <CardContent><Skeleton className="h-5 w-16 rounded-md" /></CardContent>
      <CardFooter className="mt-auto flex-col">
        <Skeleton className="h-10 w-full rounded-xl" />
        {withDetails ? <Skeleton className="h-8 w-full rounded-[6px]" /> : null}
      </CardFooter>
    </Card>
  )
}
