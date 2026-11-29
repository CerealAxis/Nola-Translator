import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as store from '@/store'
import * as notices from '@/components/primitives/notify'
import type { NolaBridge } from '@/bridge'
import type { GameSnapshot } from '../../../shared/game-translation'
import { GameTranslationPage, gameIssueKey } from './GameTranslationPage'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const snapshot: GameSnapshot = { version: 1, revision: 9, profiles: [{ id: 'game', name: 'Visual novel', sourceLanguage: 'ja', targetLanguage: 'zh', source: 'clipboard', strategy: 'auto', glossarySelection: { mode: 'auto' } }], status: 'idle', lines: [], hookAvailable: false }
it('explains the desktop requirement when game translation is unavailable', () => {
  vi.spyOn(store, 'getBridge').mockReturnValue({} as NolaBridge)
  render(<GameTranslationPage />)
  expect(screen.getByRole('heading', { name: '游戏翻译' })).toBeInTheDocument()
  expect(screen.getByText('游戏取字和翻译需要桌面版。')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
})
it('reports an initial snapshot failure only through a retryable Toast', async () => {
  const failure = new Error('snapshot unavailable')
  const read = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(snapshot)
  const notify = vi.spyOn(notices, 'notifyError').mockReturnValue('game-snapshot-failure')
  vi.spyOn(store, 'getBridge').mockReturnValue({
    gameTranslation: { snapshot: read, onChanged: () => () => {} },
  } as unknown as NolaBridge)

  render(<GameTranslationPage />)

  await waitFor(() => expect(notify).toHaveBeenCalledWith('操作失败，请重试。', expect.objectContaining({
    cause: failure,
    action: expect.objectContaining({ label: '重试', onPress: expect.any(Function) }),
  })))
  expect(screen.queryByText('操作失败，请重试。')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()

  const retry = notify.mock.calls.at(-1)?.[1]?.action?.onPress
  retry?.()
  expect(await screen.findByText('Visual novel')).toBeInTheDocument()
  expect(read).toHaveBeenCalledTimes(2)
})
it('reports a running game failure through Toast without duplicating it in the page', async () => {
  const notify = vi.spyOn(notices, 'notifyError').mockReturnValue('game-runtime-failure')
  vi.spyOn(store, 'getBridge').mockReturnValue({
    gameTranslation: {
      snapshot: async () => ({ ...snapshot, activeGameId: 'game', status: 'error', error: 'translationModelNotReady' }),
      sources: async () => [],
      onChanged: () => () => {},
    },
  } as unknown as NolaBridge)

  render(<GameTranslationPage gameId="game" />)

  await waitFor(() => expect(notify).toHaveBeenCalledWith('请在模型网关中启用翻译模型', { cause: 'translationModelNotReady' }))
  expect(screen.queryByText('请在模型网关中启用翻译模型')).not.toBeInTheDocument()
})
it('keeps typed profile edits through unrelated snapshots and advances their save revision', async () => {
  let changed!: (value: GameSnapshot) => void
  const command = vi.fn(async () => ({ ...snapshot, revision: 11 }))
  vi.spyOn(store, 'getBridge').mockReturnValue({ gameTranslation: { snapshot: async () => snapshot, command, sources: async () => [], onChanged: (callback: typeof changed) => { changed = callback; return () => {} } } } as unknown as NolaBridge)
  render(<GameTranslationPage gameId="game" />)
  const name = await screen.findByDisplayValue('Visual novel')
  fireEvent.change(name, { target: { value: 'My draft' } })
  act(() => changed({ ...snapshot, revision: 10, profiles: structuredClone(snapshot.profiles) }))
  expect(name).toHaveValue('My draft')
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(command).toHaveBeenCalledWith(expect.objectContaining({ action: 'saveProfile', expectedRevision: 10, profile: expect.objectContaining({ name: 'My draft' }) })))
})
it('names the game recovery action for known runtime and wrapped command failures', () => {
  expect(gameIssueKey(new Error("Error invoking remote method 'game:command': Error: permissionDenied"))).toBe('suite.gamePermissionDenied')
  expect(gameIssueKey('translationModelNotReady')).toBe('suite.modelsNeeded')
  expect(gameIssueKey('textTooLong')).toBe('errors.translationInputTooLong')
  expect(gameIssueKey('targetUnavailable')).toBe('suite.gameSessionEnded')
  expect(gameIssueKey('untrusted provider details')).toBe('suite.actionFailed')
})
it('adds games through the native picker command without accepting a renderer path', async () => {
  const command = vi.fn(async () => snapshot)
  vi.spyOn(store, 'getBridge').mockReturnValue({ gameTranslation: { snapshot: async () => ({ ...snapshot, profiles: [] }), command, onChanged: () => () => {} } } as unknown as NolaBridge)
  render(<GameTranslationPage />)
  fireEvent.click((await screen.findAllByRole('button', { name: '添加游戏' }))[0])
  await waitFor(() => expect(command).toHaveBeenCalledExactlyOnceWith({ action: 'add' }))
})
it('requires explicit clipboard selection and saves its profile revision before connecting', async () => {
  const command = vi.fn(async (_command: unknown) => ({ ...snapshot, revision: 10 }))
  vi.spyOn(store, 'getBridge').mockReturnValue({ gameTranslation: { snapshot: async () => snapshot, command, sources: async () => [], onChanged: () => () => {} } } as unknown as NolaBridge)
  render(<GameTranslationPage gameId="game" />)
  const connect = await screen.findByRole('button', { name: '连接游戏' })
  expect(screen.queryByRole('combobox', { name: '选择窗口' })).toBeNull()
  fireEvent.click(connect)
  await waitFor(() => expect(command.mock.calls).toHaveLength(2))
  expect(command.mock.calls[0][0]).toMatchObject({ action: 'saveProfile', expectedRevision: 9, profile: { source: 'clipboard' } })
  expect(command.mock.calls[1][0]).toEqual({ action: 'connect', id: 'game', sourceId: undefined })
})
it('shows real hook candidates and only sends the selected session and thread IDs', async () => {
  const command = vi.fn(async (_command: unknown) => snapshot)
  vi.spyOn(store, 'getBridge').mockReturnValue({ gameTranslation: { snapshot: async () => ({ ...snapshot, activeGameId: 'game', source: 'hook', sessionId: 'session', status: 'running', threads: [{ id: 'thread-1', name: 'Dialogue', code: '/HS@1234', preview: 'Real game text', selected: false, embedSupported: false }] }), command, sources: async () => [], onChanged: () => () => {} } } as unknown as NolaBridge)
  render(<GameTranslationPage gameId="game" />)
  expect(await screen.findByText('Real game text')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('switch', { name: '启用 Dialogue' }))
  await waitFor(() => expect(command).toHaveBeenCalledWith({ action: 'selectThreads', sessionId: 'session', ids: ['thread-1'] }))
})

it('opens only this game’s saved records from its reading log while disconnected', async () => {
  vi.spyOn(store, 'getBridge').mockReturnValue({
    gameTranslation: { snapshot: async () => snapshot, sources: async () => [], onChanged: () => () => {} },
    meetings: { list: async () => [{ sourceKind: 'game', gameId: 'game', meetingId: 'saved-record', startedAtMs: 0 },
      { sourceKind: 'game', gameId: 'other', meetingId: 'other-record', startedAtMs: 100 }] },
  } as unknown as NolaBridge)
  render(<GameTranslationPage gameId="game" />)
  await waitFor(() => expect(document.querySelector('a[href="#/records/saved-record"]')).toBeInTheDocument())
  expect(document.querySelector('a[href="#/records/other-record"]')).toBeNull()
})

it('paginates large Hook thread lists without losing the selected IDs on another page', async () => {
  const threads = Array.from({ length: 14 }, (_, index) => ({ id: String(index), name: 'Thread ' + index, preview: '', code: 'HQ4@10:game.exe', selected: index === 0, embedSupported: false }))
  const value = { ...snapshot, activeGameId: 'game', sessionId: 'session', source: 'hook', status: 'running', threads }
  const command = vi.fn(async () => value)
  vi.spyOn(store, 'getBridge').mockReturnValue({ gameTranslation: { snapshot: async () => value, command, sources: async () => [], onChanged: () => () => {} } } as unknown as NolaBridge)
  render(<GameTranslationPage gameId="game" />)
  expect(await screen.findByText('Thread 0')).toBeInTheDocument()
  expect(screen.queryByText('Thread 13')).toBeNull()
  fireEvent.click(screen.getByText('2', { selector: 'button' }))
  fireEvent.click(screen.getByRole('switch', { name: '启用 Thread 13' }))
  await waitFor(() => expect(command).toHaveBeenCalledWith({ action: 'selectThreads', sessionId: 'session', ids: ['0', '13'] }))
})
