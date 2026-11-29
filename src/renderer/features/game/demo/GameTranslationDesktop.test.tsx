import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as store from '@/store'
import * as notify from '@/components/primitives/notify'
import type { NolaBridge } from '@/bridge/contract'
import { screenConfigSchema, type ScreenSnapshot } from '../../../../shared/screen-translation'
import type { GameCommand, GameSnapshot } from '../../../../shared/game-translation'
import type { GameUnitySnapshot, UnityControl } from '../../../../shared/game-unity'
import { GameUnityNotice } from '../GameUnityNotice'
import GameTranslationDemoPage from './GameTranslationDemoPage'

beforeEach(() => {
  localStorage.removeItem('nola:game-preview-settings:v1')
  localStorage.removeItem('nola:game-area-presets:v1')
  localStorage.removeItem('nola:game-unity-preview:v1')
})
afterEach(() => vi.restoreAllMocks())

function desktop(hookEncodingAvailable = false) {
  let current: GameSnapshot = { version: 1, revision: 0, profiles: [], status: 'idle', lines: [], hookAvailable: true, hookEncodingAvailable }
  let listener: (value: GameSnapshot) => void = () => {}
  const sessionId = '211024d4-b340-4d59-a516-bf9e08337670'
  const thread = { id: 'thread:1', name: 'Game dialogue', code: 'H-code', preview: '实际游戏文本', selected: false, embedSupported: false }
  const command = vi.fn(async (request: GameCommand) => {
    if (request.action === 'openHook') current = { ...current, source: 'hook', status: 'running', discovery: true, sessionId, threads: [thread] }
    if (request.action === 'selectThreads') current = { ...current, threads: [{ ...thread, selected: true }] }
    if (request.action === 'startHook') current = { ...current, discovery: false }
    if (request.action === 'pause') current = { ...current, status: 'paused' }
    if (request.action === 'resume') current = { ...current, status: 'running' }
    if (request.action === 'stop') current = { ...current, status: 'idle', discovery: false, sessionId: undefined }
    if (request.action === 'editOcr') current = { ...current, source: 'ocr', status: 'running', screen: {
      status: 'editing', config: request.config, sessionId, epoch: 1, blocks: [], shortcutError: false, frames: 0, ocrMs: 0, translationMs: 0,
    } }
    return current
  })
  const bridge = { snapshot: vi.fn(async () => current), sources: vi.fn(async () => [
    { id: 'window:12:0', name: 'Actual Game', kind: 'window' as const, preview: '' },
  ]), command, onChanged: vi.fn((callback: (value: GameSnapshot) => void) => { listener = callback; return () => {} }) }
  vi.spyOn(store, 'getBridge').mockReturnValue({ gameTranslation: bridge } as unknown as NolaBridge)
  return { command, emit: (next: GameSnapshot) => { current = next; listener(next) }, snapshot: () => current }
}

it('uses real windows, Hook candidates, session updates and commands', async () => {
  const api = desktop(true)
  const user = userEvent.setup()
  render(<GameTranslationDemoPage />)
  await user.click(screen.getByRole('combobox', { name: '文本编码' }))
  await user.click(await screen.findByRole('option', { name: 'Big5 (950)' }))
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument())
  await user.click(screen.getByRole('combobox', { name: '软件选择' }))
  await user.click(await screen.findByRole('option', { name: 'Actual Game' }))
  const dialog = await screen.findByRole('dialog', { name: '选择文本' })
  expect(within(dialog).queryByText('この手紙、あなた宛てです。')).not.toBeInTheDocument()
  expect(api.command).toHaveBeenCalledWith(expect.objectContaining({ action: 'openHook', sourceId: 'window:12:0', hookCodePage: 'big5' }))
  const candidate = within(dialog).getByRole('checkbox', { name: '实际游戏文本' })
  expect(candidate).not.toBeChecked()
  act(() => api.emit({ ...api.snapshot(), threads: api.snapshot().threads?.map(thread => ({ ...thread, selected: true })) }))
  expect(candidate).toBeChecked()
  fireEvent.click(within(dialog).getByRole('button', { name: '确定' }))
  await waitFor(() => expect(api.command).toHaveBeenCalledWith(expect.objectContaining({ action: 'selectThreads', ids: ['thread:1'] })))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '选择文本' })).not.toBeInTheDocument())
  fireEvent.click(screen.getByRole('button', { name: '开始翻译' }))
  await waitFor(() => expect(api.command).toHaveBeenCalledWith(expect.objectContaining({ action: 'startHook' })))
  expect(screen.queryByText('この手紙、あなた宛てです。')).not.toBeInTheDocument()
  act(() => api.emit({ ...api.snapshot(), hookQueued: 2, hookDropped: 1, lines: [{ id: 'line', text: '真实原文', translation: '真实译文', status: 'ready' }] }))
  expect(await screen.findByText('真实译文')).toBeVisible()
  expect(screen.queryByText(/2 段待译.*已跳过 1 段/)).not.toBeInTheDocument()
  await user.hover(screen.getByRole('status'))
  expect(await screen.findByRole('tooltip')).toHaveTextContent(/2 段待译.*已跳过 1 段/)
  fireEvent.click(screen.getByRole('button', { name: '暂停翻译' }))
  await waitFor(() => expect(api.command).toHaveBeenCalledWith({ action: 'pause' }))
  fireEvent.click(await screen.findByRole('button', { name: '停止' }))
  await waitFor(() => expect(api.command).toHaveBeenCalledWith({ action: 'stop' }))
})

it('opens the real OCR region editor and retains its returned regions', async () => {
  const api = desktop()
  render(<GameTranslationDemoPage />)
  fireEvent.click(screen.getByRole('button', { name: 'OCR 模式' }))
  fireEvent.click(screen.getByRole('button', { name: '开始翻译' }))
  await waitFor(() => expect(api.command).toHaveBeenCalledWith(expect.objectContaining({ action: 'editOcr', startAfterConfirm: true })))
  expect(screen.queryByRole('button', { name: '确认范围' })).not.toBeInTheDocument()
  const config = screenConfigSchema.parse({ captureMode: 'regions', regions: [{ id: '659a02b9-f1be-4a4a-b757-bdc9de81a540', x: 0.1, y: 0.1, width: 0.3, height: 0.2 }] })
  const screenState: ScreenSnapshot = { status: 'ready', config, sessionId: '', epoch: 2, blocks: [], shortcutError: false, frames: 0, ocrMs: 0, translationMs: 0 }
  act(() => api.emit({ ...api.snapshot(), status: 'idle', source: 'ocr', screen: screenState }))
  expect((await screen.findByText('1 个区域')).closest('button')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '开始翻译' }))
  await waitFor(() => expect(api.command).toHaveBeenCalledWith(expect.objectContaining({ action: 'startOcr', config: expect.objectContaining({ regions: config.regions }) })))
})

it('stops Hook discovery when the text picker is cancelled', async () => {
  const api = desktop()
  const user = userEvent.setup()
  render(<GameTranslationDemoPage />)
  await user.click(screen.getByRole('combobox', { name: '软件选择' }))
  await user.click(await screen.findByRole('option', { name: 'Actual Game' }, { timeout: 5000 }))
  const dialog = await screen.findByRole('dialog', { name: '选择文本' }, { timeout: 5000 })
  expect(api.command).toHaveBeenCalledWith(expect.objectContaining({ action: 'openHook', hookCodePage: 'auto' }))
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  await user.click(within(dialog).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(api.command).toHaveBeenCalledWith({ action: 'stop' }))
  expect(screen.getByRole('button', { name: '开始翻译' })).toBeVisible()
})

it('requires a real Unity connection before starting and confirms folder restoration', async () => {
  const path = 'D:\\Games\\Kaida'
  const success = vi.spyOn(notify, 'notifySuccess')
  const errors = vi.spyOn(notify, 'notifyError').mockReturnValue('')
  const stopFailure = { code: 'unityRestoreUnconfirmed', supportCode: 'GAM-014', correlationId: 'stop-failure' }
  let state: GameUnitySnapshot = { path, installation: { status: 'installed', conflicts: [] }, connection: 'idle', status: 'idle', showOriginal: false, translated: 0, applied: 0 }
  const listeners = new Set<(value: GameUnitySnapshot) => void>()
  const changed = (value: GameUnitySnapshot) => listeners.forEach(listener => listener(value))
  const unity = {
    snapshot: vi.fn(async () => state), prepare: vi.fn(async () => state),
    restore: vi.fn(async () => {
      state = { ...state, installation: { status: 'absent', conflicts: [] }, connection: 'idle', error: undefined, failure: undefined }
      return state
    }),
    connect: vi.fn(async () => { state = { ...state, connection: 'waiting' }; return state }),
    control: vi.fn(async (control: UnityControl) => {
      if (control.action === 'start') state = { ...state, status: 'running' }
      if (control.action === 'stop') {
        state = { ...state, status: 'idle', error: 'unityRestoreUnconfirmed', failure: stopFailure }
        changed(state)
      }
      if (control.action === 'showOriginal') state = { ...state, showOriginal: control.enabled }
      return state
    }),
    onChanged: vi.fn((listener: (value: GameUnitySnapshot) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
  }
  const game = {
    inspectUnityDirectory: vi.fn(async () => ({ status: 'recognized' as const, path, executable: path + '\\Kaida.exe', runtime: 'mono' as const, architecture: 'x64' as const, components: [] })),
    snapshot: vi.fn(async () => ({ version: 1, revision: 0, profiles: [], status: 'idle', lines: [], hookAvailable: true })),
    sources: vi.fn(async () => []), command: vi.fn(), onChanged: vi.fn(() => () => {}), unity,
  }
  vi.spyOn(store, 'getBridge').mockReturnValue({ gameTranslation: game } as unknown as NolaBridge)
  render(<><GameUnityNotice /><GameTranslationDemoPage /></>)
  fireEvent.click(screen.getByRole('button', { name: 'Unity 模式' }))
  const directory = screen.getByLabelText('游戏目录')
  fireEvent.change(directory, { target: { value: path } })
  fireEvent.blur(directory)
  fireEvent.click(await screen.findByRole('button', { name: '检查连接' }))
  await waitFor(() => expect(unity.connect).toHaveBeenCalledWith(expect.objectContaining({ path, ugui: true, textMeshPro: true, maxCharacters: 200 })))
  expect(screen.getByRole('button', { name: '开始翻译' })).toBeDisabled()
  act(() => changed({ ...state, path: 'D:\\Games\\Other', connection: 'connected' }))
  expect(screen.getByRole('button', { name: '开始翻译' })).toBeDisabled()
  act(() => { state = { ...state, connection: 'connected' }; changed(state) })
  await waitFor(() => expect(screen.getByRole('button', { name: '开始翻译' })).toBeEnabled())
  expect(success).toHaveBeenCalledWith('已连接')
  const limit = screen.getByRole('spinbutton', { name: '单条字数上限' })
  fireEvent.change(limit, { target: { value: '300' } })
  fireEvent.blur(limit)
  expect(screen.getByRole('button', { name: '开始翻译' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '检查连接' }))
  await waitFor(() => expect(unity.connect).toHaveBeenLastCalledWith(expect.objectContaining({ path, maxCharacters: 300 })))
  act(() => { state = { ...state, connection: 'connected' }; changed(state) })
  await waitFor(() => expect(screen.getByRole('button', { name: '开始翻译' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: '开始翻译' }))
  await waitFor(() => expect(unity.control).toHaveBeenCalledWith({ action: 'start' }))
  expect(screen.getByLabelText('游戏目录')).toBeDisabled()
  fireEvent.click(screen.getByRole('switch', { name: '显示原文' }))
  await waitFor(() => expect(unity.control).toHaveBeenCalledWith({ action: 'showOriginal', enabled: true }))
  fireEvent.click(screen.getByRole('button', { name: '停止' }))
  await waitFor(() => expect(unity.control).toHaveBeenCalledWith({ action: 'stop' }))
  await waitFor(() => expect(errors).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('原文状态未确认'), { cause: stopFailure }))
  fireEvent.click(await screen.findByRole('button', { name: '还原组件' }))
  let dialog = await screen.findByRole('alertdialog', { name: '还原组件' })
  const cancel = within(dialog).getByRole('button', { name: '取消' })
  await waitFor(() => expect(cancel).toHaveFocus())
  fireEvent.click(cancel)
  expect(unity.restore).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '还原组件' }))
  dialog = await screen.findByRole('alertdialog', { name: '还原组件' })
  fireEvent.click(within(dialog).getByRole('button', { name: '确认还原' }))
  await waitFor(() => expect(unity.restore).toHaveBeenCalledWith(path))
  expect(await screen.findByRole('button', { name: '准备组件' })).toBeVisible()
  expect(success).toHaveBeenCalledWith('组件已还原')
  act(() => { state = { ...state, installation: { status: 'partial', conflicts: [] } }; changed(state) })
  expect(await screen.findByText('组件状态不完整')).toBeVisible()
  expect(screen.getByRole('button', { name: '还原组件' })).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'OCR 模式' }))
  const backgroundFailure = { code: 'unityConnectionLost', supportCode: 'GAM-007', correlationId: 'background-failure' }
  act(() => changed({ ...state, installation: { status: 'installed', conflicts: [] }, connection: 'waiting', failure: backgroundFailure }))
  expect(errors).toHaveBeenCalledTimes(2)
  expect(errors).toHaveBeenLastCalledWith(expect.any(String), { cause: backgroundFailure })
})
