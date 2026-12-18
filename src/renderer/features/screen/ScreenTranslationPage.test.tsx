import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as store from '@/store'
import type { NolaBridge } from '@/bridge'
import type { AvailableModel } from '@/available-models'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { screenConfigSchema, type ScreenSnapshot } from '../../../shared/screen-translation'
import { ScreenTranslationPage } from './ScreenTranslationPage'
import userEvent from '@testing-library/user-event'

const fixture = vi.hoisted(() => ({ ocr: [] as AvailableModel[], mt: [] as AvailableModel[], gateway: 'running' }))
vi.mock('@/available-models', async original => ({
  ...await original<typeof import('@/available-models')>(),
  useGatewaySnapshot: () => ({ state: fixture.gateway }),
  useAvailableModels: () => ({ mt: fixture.mt, ocr: fixture.ocr }),
}))
const initial = store.stores.settings.getState()
const initialModels = store.stores.models.getState()
const snapshot: ScreenSnapshot = { status: 'ready', config: screenConfigSchema.parse({ fontSize: 18, showSource: true, opacity: 0.92, sourceId: 'screen:1:0', sourceName: 'Display', model: 'cloud:mymemory', processingMode: 'cascade', captureMode: 'regions',
  regions: [{ id: '8ddba01d-f7dd-4ea2-b24e-0a3220212420', x: 0, y: 0, width: 1, height: 1 }] }),
  sessionId: 'session', epoch: 0, shortcutError: false, frames: 0, ocrMs: 0, translationMs: 0,
  blocks: [{ id: 'block', regionId: 'region', text: 'Foreign screen text', translation: 'Translated screen text', revision: 1,
    x: 0, y: 0, width: 0.2, height: 0.1, angle: 0, status: 'ready' }] }
let command: ReturnType<typeof vi.fn>
const listeners = new Set<(value: ScreenSnapshot) => void>()

const onChanged = (listener: (value: ScreenSnapshot) => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

beforeEach(() => {
  vi.stubGlobal('CSS', { ...globalThis.CSS, supports: () => false })
  fixture.gateway = 'running'
  fixture.ocr = []
  fixture.mt = [{ binding: 'cloud:mymemory', name: 'MyMemory', kind: 'mt', origin: 'cloud', free: true, sourceLanguages: ['en', 'zh'], targetLanguages: ['zh', 'en'] }]
  store.stores.models.setState({ resources: [] })
  store.stores.settings.setState({ settings: { ...DEFAULT_SETTINGS, uiLanguage: 'zh-CN' } })
  let current = structuredClone(snapshot)
  // The running desktop host can still send the previous config after a renderer reload.
  Reflect.deleteProperty(current.config, 'fontFamily')
  command = vi.fn(async value => {
    if (value.action === 'configure') current = { ...current, config: value.config }
    return current
  })
  vi.spyOn(store, 'getBridge').mockReturnValue({ settings: { listInstalledFonts: async () => ['Arial'] }, screenTranslation: { snapshot: async () => current,
    sources: async () => [{ id: 'screen:1:0', name: 'Display', kind: 'screen', preview: '' }],
    command, onChanged,
  } } as unknown as NolaBridge)
})
afterEach(() => { cleanup(); store.stores.settings.setState(initial); store.stores.models.setState(initialModels); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('starts a continuous cloud translation session with on-demand OCR and the public gateway stopped', async () => {
  fixture.gateway = 'stopped'
  fixture.ocr = [{ binding: 'resource:pp-ocrv5-mobile-onnx', name: 'PP-OCRv5 mobile', kind: 'ocr', origin: 'gateway', free: true, sourceLanguages: ['auto', 'en', 'zh'] }]
  render(<ScreenTranslationPage />)
  const start = await screen.findByRole('button', { name: '启动' })
  await waitFor(() => expect(start).toBeEnabled())
  fireEvent.click(start)
  await waitFor(() => expect(command).toHaveBeenCalledWith({ action: 'start' }))
  expect(command.mock.calls.map(([value]) => value.action)).toEqual(['configure', 'start'])
})

it('saves the OCR interval and translation font with automatic styling', async () => {
  render(<ScreenTranslationPage />)
  const interval = await screen.findByRole('spinbutton', { name: '识别间隔' })
  const font = screen.getByRole('combobox', { name: '译文字体' })
  expect(font).toHaveTextContent('系统默认')
  expect(snapshot.config).not.toHaveProperty('fontSize')
  expect(snapshot.config).not.toHaveProperty('showSource')
  expect(snapshot.config).not.toHaveProperty('opacity')
  expect(screen.queryByText('字号')).toBeNull()
  expect(screen.queryByText('显示原文')).toBeNull()
  expect(screen.queryByText('遮罩不透明度')).toBeNull()
  await waitFor(() => expect(interval).toBeEnabled())
  expect(interval).toHaveAccessibleDescription('ms')

  fireEvent.change(interval, { target: { value: '900' } })
  await waitFor(() => expect(command).toHaveBeenCalledWith(expect.objectContaining({
    action: 'configure',
    config: expect.objectContaining({ intervalMs: 900 }),
  })))
  const user = userEvent.setup()
  await user.click(font)
  await user.click(await screen.findByRole('option', { name: 'Arial' }))
  await waitFor(() => expect(command).toHaveBeenCalledWith(expect.objectContaining({
    action: 'configure',
    config: expect.objectContaining({ fontFamily: 'Arial' }),
  })))
})


it('opens the named area save dialog from the preset menu', async () => {
  const { default: userEvent } = await import('@testing-library/user-event')
  const user = userEvent.setup()
  render(<ScreenTranslationPage />)
  const choose = await screen.findByRole('button', { name: '选择区域' })
  expect(choose).toHaveTextContent('')
  expect(document.querySelector('#screen-source, .screen-source-preview')).toBeNull()
  screen.getByRole('button', { name: '管理区域方案' }).focus()
  await user.keyboard('{Enter}')
  await user.click(await screen.findByRole('menuitem', { name: '保存区域方案' }))
  await user.type(screen.getByRole('textbox', { name: '方案名称' }), 'Reading')
  const { within } = await import('@testing-library/react')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存区域方案' }))
  await waitFor(() => expect(command).toHaveBeenCalledWith({ action: 'savePreset', name: 'Reading', id: undefined }))
})
