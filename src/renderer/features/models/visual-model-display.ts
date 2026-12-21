import type { UiLanguage } from '@/i18n'
import type { ResourceRecord } from '../../../shared/contracts'
import { desktopText } from '../../../shared/i18n/desktop'

const series = {
  'hunyuan-ocr-q8-0': 'HunyuanOCR',
  'pp-ocrv5': 'PP-OCR',
  'manga-ocr-onnx': 'Manga OCR',
  'baberu-ocr-onnx': 'Baberu OCR',
  'paddleocr-vl-1.6-onnx': 'PaddleOCR-VL',
  'comic-rtdetr-onnx': 'RT-DETR v2',
  'comic-rfdetr-seg-onnx': 'Koharu Layout',
  'comic-anglenet-onnx': 'AngleNet',
  'comic-font-classifier-onnx': 'Storia Font',
  'comic-yuzu-font-onnx': 'YuzuMarker Font',
  'lama-manga': 'LaMa',
  'python-opencv': 'OpenCV',
} as const

type Series = keyof typeof series

export function visualSeriesOf(record: Pick<ResourceRecord, 'resourceId' | 'provider'>) {
  const id = record.resourceId
  const key = record.provider === 'pp-ocrv5' || id.startsWith('pp-ocrv6-') ? 'pp-ocrv5'
    : id.startsWith('hunyuan-ocr-') ? 'hunyuan-ocr-q8-0'
    : id.startsWith('manga-ocr-') ? 'manga-ocr-onnx'
    : id.startsWith('baberu-ocr-') ? 'baberu-ocr-onnx'
    : id.startsWith('comic-rtdetr-') ? 'comic-rtdetr-onnx'
    : id.startsWith('comic-rfdetr-seg-') ? 'comic-rfdetr-seg-onnx'
    : id === 'comic-lama-onnx' || id === 'comic-lama-manga-onnx' ? 'lama-manga' : id
  if (!Object.hasOwn(series, key)) return undefined
  return { key: key as Series, name: series[key as Series] }
}

export function visualModelName(record: ResourceRecord): string {
  const family = visualSeriesOf(record)
  if (!family) return record.name
  switch (record.resourceId) {
    case 'hunyuan-ocr-pytorch':
    case 'pp-ocrv6-tiny-det-onnx':
    case 'pp-ocrv6-small-det-onnx':
    case 'hunyuan-ocr-q8-0':
    case 'hunyuan-ocr-bf16': return record.name
    case 'pp-ocrv6-tiny-onnx':
    case 'pp-ocrv6-tiny-pytorch': return 'PP-OCRv6 Tiny'
    case 'pp-ocrv6-small-onnx':
    case 'pp-ocrv6-small-pytorch': return 'PP-OCRv6 Small'
    case 'pp-ocrv6-medium-onnx': return 'PP-OCRv6 Medium'
    case 'pp-ocrv6-medium-pytorch': return 'PP-OCRv6 Medium'
    case 'baberu-ocr-onnx': return 'Baberu OCR INT4'
    case 'baberu-ocr-onnx-fp16': return 'Baberu OCR FP16'
    case 'comic-rtdetr-onnx': return 'RT-DETR v2 FP32'
    case 'comic-rtdetr-onnx-fp16': return 'RT-DETR v2 FP16'
    case 'comic-rtdetr-onnx-int8': return 'RT-DETR v2 INT8'
    case 'comic-rfdetr-seg-onnx': return 'Koharu RF-DETR 2XL FP16'
    case 'comic-rfdetr-seg-onnx-fp32': return 'Koharu RF-DETR 2XL FP32'
    case 'paddleocr-vl-1.6-onnx': return 'PaddleOCR-VL 1.6'
    case 'lama-manga':
    case 'comic-lama-manga-onnx': return 'LaMa Manga'
    case 'comic-lama-onnx': return 'LaMa'
  }
  if (record.provider === 'pp-ocrv5') {
    if (record.resourceId === 'pp-ocrv5-mobile-ch-onnx') return 'PP-OCRv5 Mobile (ZH, EN, JA)'
    return record.name.replace('mobile', 'Mobile')
  }
  return family.name
}

export function visualModelDescription(record: ResourceRecord, language: UiLanguage) {
  if (record.resourceId === 'python-opencv') return desktopText(language, 'models.opencvDownloadHint')
  const family = visualSeriesOf(record)
  return family ? desktopText(language, `visualModelDescriptions.${family.key}`) : undefined
}
