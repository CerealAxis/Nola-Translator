import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { stores } from '@/store'
import { DEFAULT_COMPUTE_SETTINGS, type ComputeSnapshot, type RuntimeSnapshot } from '../../../../shared/compute'
import type { ResourceRecord } from '../../../../shared/contracts'
import { QWEN35_MODEL_IDS } from '../../../../shared/qwen35'
import { localModelFamilies, previewEngine } from './local-preview-catalog'
import { modelFit } from '../model-fit'
import { LocalDetails, LocalDownloadDialog } from './LocalPreview'

vi.mock('@lobehub/icons/es/features/IconAvatar', () => ({ default: () => null }))
afterEach(() => {
  cleanup()
  stores.settings.setState({ computeSnapshot: null, runtimes: null })
})

const families = localModelFamilies([
  { resourceId: 'hy-mt2-7b-q4-k-m', kind: 'translationModel', provider: 'hymt2', name: 'Hy-MT2 7B Q4_K_M' },
  { resourceId: 'hy-mt2-1.8b-q4-k-m', kind: 'translationModel', provider: 'hymt2', name: 'Hy-MT2 1.8B Q4_K_M' },
  { resourceId: 'hy-mt3-1.8b-q4-k-m', kind: 'translationModel', provider: 'hymt3', name: 'Hy-MT3 1.8B Q4_K_M' },
  { resourceId: 'hy-mt3-7b-q4-k-m', kind: 'translationModel', provider: 'hymt3', name: 'Hy-MT3 7B Q4_K_M' },
  { resourceId: 'hy-mt3-30b-a3b-q4-k-m', kind: 'translationModel', provider: 'hymt3', name: 'Hy-MT3 30B-A3B Q4_K_M' },
  { resourceId: 'hy-mt3-1.8b-bf16', kind: 'translationModel', provider: 'transformers-causal', name: 'Hy-MT3 1.8B BF16' },
  { resourceId: 'hy-mt3-7b-bf16', kind: 'translationModel', provider: 'transformers-causal', name: 'Hy-MT3 7B BF16' },
  { resourceId: 'hy-mt3-30b-a3b-bf16', kind: 'translationModel', provider: 'transformers-causal', name: 'Hy-MT3 30B-A3B BF16' },
  { resourceId: 'index-translate-2b-q4-k-m', kind: 'translationModel', provider: 'index-translate', name: 'Index-Translate 2B Q4_K_M' },
  ...QWEN35_MODEL_IDS.map(resourceId => ({
    resourceId, kind: 'translationModel', provider: 'llama.cpp',
    name: resourceId === 'qwen35-0.8b-q4-k-m' ? 'Qwen3.5 0.8B Q4_K_M' : resourceId,
  })),
  { resourceId: 'sensevoice-small', kind: 'recognitionModel', provider: 'sensevoice', name: 'SenseVoiceSmall' },
  { resourceId: 'pp-ocrv5-mobile-korean-onnx', kind: 'ocrModel', provider: 'pp-ocrv5', name: 'PP-OCRv5 mobile Korean', languages: ['ko'] },
  { resourceId: 'pp-ocrv5-mobile-latin-onnx', kind: 'ocrModel', provider: 'pp-ocrv5', name: 'PP-OCRv5 mobile Latin' },
  { resourceId: 'pp-ocrv6-medium-onnx', kind: 'ocrModel', provider: 'pp-ocrv6', name: 'PP-OCRv6 Medium' },
  { resourceId: 'pp-ocrv6-tiny-onnx', kind: 'ocrModel', provider: 'pp-ocrv6', name: 'PP-OCRv6 Tiny' },
  { resourceId: 'pp-ocrv6-tiny-pytorch', kind: 'ocrModel', provider: 'pp-ocrv6-pytorch', name: 'PP-OCRv6 Tiny' },
  { resourceId: 'comic-lama-onnx', kind: 'inpaintModel', provider: 'lama-onnx', name: 'LaMa (ONNX)' },
  { resourceId: 'comic-lama-manga-onnx', kind: 'inpaintModel', provider: 'lama-manga-onnx', name: 'LaMa Manga (ONNX)' },
  { resourceId: 'lama-manga', kind: 'inpaintModel', provider: 'lama', name: 'LaMA Manga' },
  { resourceId: 'tts-kokoro-crisp-q8-0', kind: 'ttsModel', provider: 'crisp-tts', name: 'Kokoro-82M Q8_0' },
  { resourceId: 'tts-piper-onnx-en-gb-cori-medium', kind: 'ttsModel', provider: 'piper-onnx', name: 'Piper Cori Medium' },
].map((record): ResourceRecord => ({
  description: '', languages: [], installed: false, installedBytes: 0, state: 'idle', cancellable: false,
  ...record, kind: record.kind as ResourceRecord['kind'],
})))

it('shows only installed variants in the family and adds models through a separate action', async () => {
  const user = userEvent.setup()
  const family = families.find(item => item.key === 'hymt2')!
  const installed = new Set(['hy-mt2-7b-q4-k-m'])
  const onAdd = vi.fn()
  render(<LocalDetails family={family} installed={installed} onAdd={onAdd} onRemove={vi.fn()} />)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '已安装的模型' })).toBeVisible()
  expect(screen.getByText('Hy-MT2 7B Q4_K_M')).toBeVisible()
  expect(screen.queryByText('Hy-MT2 1.8B Q4_K_M')).toBeNull()
  await user.click(screen.getByRole('button', { name: '添加模型' }))
  expect(onAdd).toHaveBeenCalledOnce()
})

it('confirms removal in the selected model row and leaves cancelled models installed', async () => {
  const user = userEvent.setup()
  const family = families.find(item => item.key === 'hymt2')!
  const onRemove = vi.fn()
  render(<LocalDetails family={family} installed={new Set(['hy-mt2-7b-q4-k-m', 'hy-mt2-1.8b-q4-k-m'])} onAdd={vi.fn()} onRemove={onRemove} />)

  await user.click(screen.getByRole('button', { name: '删除模型 Hy-MT2 1.8B Q4_K_M' }))
  const secondRow = screen.getByText('Hy-MT2 1.8B Q4_K_M').closest('li')!
  expect(within(secondRow).getByText('移除这个模型？')).toBeVisible()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(onRemove).not.toHaveBeenCalled()
  await user.click(within(secondRow).getByRole('button', { name: '取消' }))
  expect(onRemove).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: '删除模型 Hy-MT2 7B Q4_K_M' }))
  const firstRow = screen.getByText('Hy-MT2 7B Q4_K_M').closest('li')!
  await user.click(within(firstRow).getByRole('button', { name: '确定' }))
  expect(onRemove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ resourceId: 'hy-mt2-7b-q4-k-m' }))
})

it('chooses an uninstalled variant and its mirror in the download dialog', async () => {
  const user = userEvent.setup()
  const family = families.find(item => item.key === 'hymt2')!
  const onInstall = vi.fn()
  render(<LocalDownloadDialog family={family} installed={new Set()} onClose={vi.fn()} onInstall={onInstall} />)
  const dialog = within(screen.getByRole('dialog'))
  await user.click(dialog.getByRole('tab', { name: '1.8B' }))
  expect(dialog.getByRole('combobox', { name: '模型' })).toBeVisible()
  const mirror = dialog.getByRole('tab', { name: /镜像站/ })
  expect(mirror).toHaveAttribute('aria-selected', 'true')
  expect(dialog.queryByText(/下载文件/)).toBeNull()
  await user.click(dialog.getByRole('button', { name: '安装' }))
  expect(onInstall).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ resourceId: 'hy-mt2-1.8b-q4-k-m' }), 'hf-mirror')
})

it('offers both HY-MT3 loaders and every published parameter scale', async () => {
  const user = userEvent.setup()
  const family = families.find(item => item.key === 'hymt3')!
  render(<LocalDownloadDialog family={family} installed={new Set()} onClose={vi.fn()} onInstall={vi.fn()} />)
  const dialog = within(screen.getByRole('dialog'))

  expect(family.engines).toEqual(['llama', 'pytorch'])
  expect(dialog.getByRole('tab', { name: 'llama.cpp' })).toBeVisible()
  expect(dialog.getByRole('tab', { name: 'PyTorch' })).toBeVisible()
  for (const scale of ['1.8B', '7B', '30B']) {
    expect(dialog.getByRole('tab', { name: scale })).toBeVisible()
  }

  await user.click(dialog.getByRole('tab', { name: 'PyTorch' }))
  for (const scale of ['1.8B', '7B', '30B']) {
    expect(dialog.getByRole('tab', { name: scale })).toBeVisible()
  }
  expect(dialog.getByRole('tab', { name: /镜像站/ })).toHaveAttribute('aria-selected', 'true')
})

it('shows the device fit verdict for TTS loader choices', () => {
  const record: ResourceRecord = {
    resourceId: 'tts-qwen3-tts-crisp-0.6b-base-q8-0', kind: 'ttsModel', provider: 'crisp-asr',
    name: 'Qwen3-TTS 0.6B Base Q8_0', description: '', languages: ['zh', 'en'],
    installed: false, installedBytes: 0, downloadBytes: 1_000_000_000, state: 'idle', cancellable: false,
  }
  const [family] = localModelFamilies([record])
  render(<LocalDownloadDialog family={family} installed={new Set()} onClose={vi.fn()} onInstall={vi.fn()} />)
  expect(within(screen.getByRole('dialog')).getByText('可试用')).toBeVisible()
})

it('orders local translation families with HY-MT3 and HY-MT2 first', () => {
  expect(families.filter(item => item.category === 'MT').slice(0, 3).map(item => item.key))
    .toEqual(['hymt3', 'hymt2', 'index'])
})

it('groups every Qwen3.5 scale and quantization under the local LLM family', () => {
  const family = families.find(item => item.key === 'qwen35')
  expect(family?.category).toBe('LLM')
  expect(family?.engines).toEqual(['llama'])
  expect(family?.records).toHaveLength(QWEN35_MODEL_IDS.length)
  expect(family?.records.map(record => record.resourceId)).toEqual(expect.arrayContaining([...QWEN35_MODEL_IDS]))
})

it('keeps supported local TTS downloads visible before installation', () => {
  expect(families.find(item => item.key === 'kokoro')?.engines).toEqual(['crisp'])
  expect(families.find(item => item.key === 'piper')?.engines).toEqual(['onnx'])
})

it('uses the detected runtime state for the download recommendation', () => {
  const computeSnapshot: ComputeSnapshot = {
    devices: [{
      id: 'cpu', name: 'CPU', backend: 'cpu', torchDevice: 'cpu', llamaDevice: null,
      totalMemoryMb: 32768, freeMemoryMb: 24000, integrated: false, stableId: true,
      recognition: true, translation: true, reason: '', score: 0,
    }],
    notes: [], torchVersion: '', activePlan: null,
  }
  const component = { path: '', status: 'ready' as const, backend: 'cpu', version: 'test', gpuAvailable: false, reason: '' }
  const runtimes: RuntimeSnapshot = {
    packages: [], recipes: [], hardware: { adapters: [], nvidiaDriver: null, notes: [] },
    recommendation: { engineId: null, llamaId: null, reasons: [] },
    local: { engine: component, llama: { ...component, status: 'missing' }, crisp: component, onnx: component },
    operation: null, lastError: null, directory: '',
  }
  stores.settings.setState({ computeSnapshot, runtimes })

  const family = families.find(item => item.key === 'hymt2')!
  render(<LocalDownloadDialog family={family} installed={new Set()} onClose={vi.fn()} onInstall={vi.fn()} />)

  expect(within(screen.getByRole('dialog')).getByText('不推荐')).toBeVisible()
})

it.each([
  ['hy-mt2-7b-q4-k-m', 'Hy-MT2 7B Q4_K_M', '支持的目标语言', '英语'],
  ['sensevoice-small', 'SenseVoiceSmall', '支持的识别语言', '粤语'],
  ['pp-ocrv5-mobile-korean-onnx', 'PP-OCRv5 Mobile Korean', '支持语言', '韩语'],
] as const)('opens the languages for installed local model %s', (id, name, label, chip) => {
  const family = families.find(item => item.records.some(record => record.resourceId === id))!
  render(<LocalDetails family={family} installed={new Set([id])} onAdd={vi.fn()} onRemove={vi.fn()} />)
  expect(screen.queryByText(label, { exact: true })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '编辑模型 ' + name }))
  const popup = screen.getByRole('dialog')
  expect(popup).toHaveClass('model-editor')
  expect(popup).not.toHaveClass('modal__dialog--lg')
  const dialog = within(popup)
  expect(dialog.getByText(label, { exact: true })).toBeVisible()
  expect(dialog.getAllByText(chip, { exact: true })[0]).toBeVisible()
  expect(dialog.queryByText('运行引擎')).toBeNull()
})

it('does not show language settings for installed local chat models', () => {
  const id = 'qwen35-0.8b-q4-k-m'
  const family = families.find(item => item.records.some(record => record.resourceId === id))!
  render(<LocalDetails family={family} installed={new Set([id])} onAdd={vi.fn()} onRemove={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: '编辑模型 Qwen3.5 0.8B Q4_K_M' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.queryByText('支持的源语言')).toBeNull()
  expect(dialog.queryByText('支持的目标语言')).toBeNull()
  expect(dialog.getByRole('textbox', { name: '推理等级（从低到高） 1' })).toHaveValue('disabled')
})


it('groups LaMa variants while retaining each runtime', () => {
  const family = families.find(item => item.category === 'inpaint')
  expect(families.filter(item => item.category === 'inpaint')).toHaveLength(1)
  expect(family?.name).toBe('LaMa')
  expect(family?.engines).toEqual(['onnx', 'pytorch'])
})

it('does not recommend LaMa ONNX when the ONNX runtime is missing', () => {
  const record = families.flatMap(item => item.records)
    .find(item => item.resourceId === 'comic-lama-onnx')!
  const engine = previewEngine(record)
  const computeSnapshot: ComputeSnapshot = {
    devices: [{
      id: 'cpu', name: 'CPU', backend: 'cpu', torchDevice: 'cpu', llamaDevice: null,
      totalMemoryMb: 32768, freeMemoryMb: 24000, integrated: false, stableId: true,
      recognition: true, translation: true, reason: '', score: 0,
    }],
    notes: [], torchVersion: '', activePlan: null,
  }
  const ready = { path: '', status: 'ready' as const, backend: 'cpu', version: 'test', gpuAvailable: false, reason: '' }
  const runtimes: RuntimeSnapshot['local'] = {
    engine: ready, llama: ready, crisp: ready,
    onnx: { ...ready, status: 'missing' },
  }

  expect(engine).toBe('onnx')
  expect(modelFit(record, engine!, DEFAULT_COMPUTE_SETTINGS, computeSnapshot, runtimes)).toBe('notRecommended')
})

it('groups PP-OCR versions and installs the selected variant from the selected source', async () => {
  const family = families.find(item => item.category === 'OCR')!
  expect(families.filter(item => item.category === 'OCR')).toHaveLength(1)
  expect(family.records.map(record => record.resourceId)).toContain('pp-ocrv6-medium-onnx')
  expect(family.engines).toEqual(['onnx', 'pytorch'])
  const onInstall = vi.fn()
  const user = userEvent.setup()
  render(<LocalDownloadDialog family={family} installed={new Set()} onClose={vi.fn()} onInstall={onInstall} />)
  expect(screen.getByRole('button', { name: '另存为' })).toBeVisible()
  expect(screen.getByRole('tab', { name: 'PyTorch' })).toBeVisible()
  expect(screen.getByRole('tab', { name: /镜像站/ })).toHaveAttribute('aria-selected', 'true')
  await user.click(screen.getByRole('button', { name: '安装' }))
  expect(onInstall).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ resourceId: 'pp-ocrv5-mobile-korean-onnx' }), 'hf-mirror')
})

it('prefills local Qwen CustomVoice voices and opens the shared language and default switch editor', async () => {
  const user = userEvent.setup()
  const record: ResourceRecord = { resourceId: 'qwen3-tts-1.7b-customvoice', kind: 'ttsModel', provider: 'transformers-tts', name: 'Qwen3 TTS CustomVoice', description: '', languages: ['zh', 'en'], installed: true, installedBytes: 0, state: 'idle', cancellable: false }
  const [family] = localModelFamilies([record])
  render(<LocalDetails family={family} installed={new Set([record.resourceId])} onAdd={vi.fn()} onRemove={vi.fn()} />)
  await user.click(screen.getByRole('button', { name: /编辑模型/ }))
  const editor = within(screen.getByRole('dialog', { name: '编辑模型' }))
  expect(editor.getByDisplayValue('vivian')).toBeVisible()
  expect(editor.getByDisplayValue('sohee')).toBeVisible()
  expect(editor.getByRole('combobox', { name: '默认音色' })).toHaveTextContent('vivian')
  await user.click(editor.getByRole('button', { name: '详细设置 vivian' }))
  const detail = within(screen.getByRole('dialog', { name: '音色配置' }))
  expect(detail.getByText('中文', { exact: true })).toBeVisible()
  expect(detail.queryByText('中文（简体）')).not.toBeInTheDocument()
  expect(detail.queryByRole('switch', { name: '默认音色' })).not.toBeInTheDocument()
})
