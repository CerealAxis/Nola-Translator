import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'

import type { ResourceRecord } from '@/bridge'
import { I18nProvider } from '@/i18n'
import { ModelCard, descriptionKeyOf, formatBytes, paramsOf, quantizationOf } from './ModelCard'

function record(partial: Partial<ResourceRecord> & Pick<ResourceRecord, 'resourceId'>): ResourceRecord {
  return {
    kind: 'recognitionModel',
    provider: 'qwen3-asr',
    name: partial.resourceId,
    description: '',
    languages: [],
    installed: false,
    installedBytes: 0,
    state: 'idle',
    cancellable: false,
    ...partial,
  }
}

const originalLanguage = Object.getOwnPropertyDescriptor(navigator, 'language')

beforeEach(() => {
  Object.defineProperty(navigator, 'language', { configurable: true, value: 'zh-CN' })
})

afterEach(() => {
  if (originalLanguage) Object.defineProperty(navigator, 'language', originalLanguage)
  else Reflect.deleteProperty(navigator, 'language')
})

function renderWithI18n(node: ReactElement) {
  return render(<I18nProvider>{node}</I18nProvider>)
}

const noop = () => undefined

it('shows an installed OCR model without requesting a speech configuration', () => {
  renderWithI18n(<ModelCard record={record({ resourceId: 'pp-ocrv5-mobile-onnx', kind: 'ocrModel', installed: true })} busy={false} onInstall={noop} onCancel={noop} />)
  expect(screen.getByText('已安装')).toBeInTheDocument()
  expect(screen.queryByText('待配置')).not.toBeInTheDocument()
})

describe('事实格式化（只写事实，不写形容词）', () => {
  it('字节数带单位，且单位随量级走', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1_133_080_448)).toBe('1.1 GB')
  })

  it('读得到参数量与量化档，读不到就返回 null 而不是编一个', () => {
    const asr = record({ resourceId: 'qwen3-asr-1.7b-hf', name: 'Qwen3-ASR 1.7B' })
    expect(paramsOf(asr)).toBe('1.7B')
    expect(quantizationOf(asr)).toBe('NF4')

    const mt = record({ resourceId: 'hy-mt2-1.8b-q3-k-m', kind: 'translationModel', name: 'Hy-MT2 1.8B Q3_K_M' })
    expect(quantizationOf(mt)).toBe('Q3_K_M')
    expect(quantizationOf(record({ resourceId: 'hy-mt3-7b-iq2', kind: 'translationModel' }))).toBe('IQ2')

    expect(paramsOf(record({ resourceId: 'sensevoice-small', name: 'SenseVoiceSmall' }))).toBe('234M')
    expect(paramsOf(record({ resourceId: 'sensevoice-small-crisp-q4-k', name: 'SenseVoiceSmall Q4_K' }))).toBe('234M')
    expect(paramsOf(record({ resourceId: 'hy-mt3-30b-a3b-q4-k-m', kind: 'translationModel' }))).toBe('30B')
    expect(paramsOf(record({ resourceId: 'index-translate-35b-a3b-q4-k-m', kind: 'translationModel' }))).toBe('35B-A3B')
    expect(paramsOf(record({ resourceId: 'tts-piper-crisp-en-gb-cori-medium', kind: 'ttsModel' }))).toBeNull()
    expect(paramsOf(record({ resourceId: 'hub:custom-7b', name: 'Custom 7B' }))).toBeNull()

    expect(paramsOf(record({
      resourceId: 'tts-qwen3-tts-crisp-0.6b-base-q8-0',
      kind: 'ttsModel',
      name: 'Qwen3-TTS 0.6B Base Q8_0 · CrispASR',
    }))).toBe('0.6B')
  })

  it.each([
    ['hy-mt2-1.8b-iq4-xs', 'IQ4_XS'],
    ['hy-mt2-1.8b-iq4-nl', 'IQ4_NL'],
    ['hy-mt3-1.8b-q2-k', 'Q2_K'],
    ['hy-mt3-1.8b-q3-k-l', 'Q3_K_L'],
    ['hy-mt3-1.8b-q3-k-s', 'Q3_K_S'],
    ['hy-mt3-1.8b-q4-k-s', 'Q4_K_S'],
    ['hy-mt3-1.8b-q5-k-m', 'Q5_K_M'],
    ['hy-mt3-1.8b-q5-k-s', 'Q5_K_S'],
    ['hy-mt3-1.8b-q6-k', 'Q6_K'],
    ['hy-mt2-1.8b-q4-0', 'Q4_0'],
    ['hy-mt2-1.8b-q4-1', 'Q4_1'],
    ['hy-mt3-1.8b-f16', 'F16'],
    ['hy-mt2-1.8b-bf16-gguf', 'BF16'],
  ])('从目录 id %s 显示量化标识 %s', (resourceId, quantization) => {
    expect(quantizationOf(record({ resourceId, kind: 'translationModel' }))).toBe(quantization)
  })

  it('uses one factual description for every Qwen3.5 scale and quantization', () => {
    for (const resourceId of ['qwen35-0.8b-q8-0', 'qwen35-9b-q8-0', 'qwen35-27b-q5-k-m']) {
      expect(descriptionKeyOf(record({ resourceId, kind: 'translationModel' }))).toBe('models.descriptions.qwen35Small')
    }
    expect(quantizationOf(record({ resourceId: 'qwen35-27b-q5-k-m', kind: 'translationModel' }))).toBe('Q5_K_M')
    expect(quantizationOf(record({ resourceId: 'qwen35-9b-q8-0', kind: 'translationModel' }))).toBe('Q8_0')
  })
})

describe('ModelCard 三态', () => {
  it('未安装给主 CTA 安装', () => {
    renderWithI18n(
      <ModelCard
        record={record({ resourceId: 'qwen3-asr-1.7b-hf', name: 'Qwen3-ASR 1.7B', downloadBytes: 4_087_646_324 })}
        busy={false}
        onInstall={noop}
        onCancel={noop}
      />,
    )
    expect(screen.getByRole('button', { name: '安装' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '卸载' })).not.toBeInTheDocument()
  })

  it('下载中给进度与取消，没有安装', () => {
    renderWithI18n(
      <ModelCard
        record={record({
          resourceId: 'hy-mt2-1.8b-q4-k-m',
          kind: 'translationModel',
          name: 'Hy-MT2 Q4',
          state: 'running',
          phase: 'download',
          progress: 0.42,
          cancellable: true,
        })}
        busy={false}
        onInstall={noop}
        onCancel={noop}
      />,
    )
    expect(screen.getByRole('button', { name: '取消下载' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '安装' })).not.toBeInTheDocument()
    expect(screen.getByText('42%')).toBeInTheDocument()
  })

  it('已安装时保留状态，不显示默认或卸载操作', () => {
    renderWithI18n(
      <ModelCard
        record={record({ resourceId: 'sensevoice-small', name: 'SenseVoice', installed: true, installedBytes: 941_208_233 })}
        busy={false}
        onInstall={noop}
        onCancel={noop}
      />,
    )
    expect(screen.getByText('已安装')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '设为默认' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '当前使用' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '卸载' })).not.toBeInTheDocument()
  })

  it('Hub 装不了的条目：安装按钮禁用，并显示数据层带来的理由', () => {
    renderWithI18n(
      <ModelCard
        record={record({
          resourceId: 'hub:openai/whisper-large-v3',
          name: 'whisper-large-v3',
          description: '没有这个仓库的流式识别适配器。',
        })}
        busy={false}
        installable={false}
        onInstall={noop}
        onCancel={noop}
      />,
    )
    expect(screen.getByRole('button', { name: '安装' })).toBeDisabled()
    expect(screen.getByText('没有这个仓库的流式识别适配器。')).toBeInTheDocument()
  })
})



