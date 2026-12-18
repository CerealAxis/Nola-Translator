import { beforeEach, expect, it, vi } from 'vitest'
import { gameInvoke } from '../../../src/bridge/game'

const { desktop } = vi.hoisted(() => ({ desktop: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }))
vi.mock('../../../src/bridge/screen', () => ({
  desktop,
  screenController: async () => ({ subscribe: vi.fn() }),
}))

const invoke = vi.fn()
const path = 'C:/Games/Game'
const run = (channel: string, value: unknown) => gameInvoke(channel, [value], invoke)

// Native receipt, conflict and rollback coverage lives beside Installation in game/unity/install.rs.
beforeEach(async () => {
  desktop.mockReset()
  await gameInvoke('game:snapshot', [], invoke)
  desktop.mockClear()
})

it('sends only a validated Unity test-copy path to the installer', async () => {
  const installed = { path, installation: { status: 'installed', conflicts: [] } }
  desktop.mockResolvedValue(installed)
  for (const channel of ['game:unity-prepare', 'game:unity-snapshot', 'game:inspect-unity-directory']) {
    await expect(run(channel, ' ' + path + ' ')).resolves.toEqual(installed)
    expect(desktop).toHaveBeenLastCalledWith(channel, path)
    await expect(run(channel, '')).rejects.toThrow()
    await expect(run(channel, { path, executable: 'unexpected' })).rejects.toThrow()
  }
  expect(desktop).toHaveBeenCalledTimes(3)
})

it('propagates restore conflicts and refuses an invalid session before native operations', async () => {
  const partial = { path, installation: { status: 'partial', conflicts: ['.nola-unity/session.json', 'winhttp.dll'] } }
  desktop.mockResolvedValue(partial)
  await expect(run('game:unity-restore', path)).resolves.toEqual(partial)
  expect(desktop).toHaveBeenCalledWith('game:unity-restore', path)
  await expect(run('game:unity-connect', {
    path, sourceLanguage: 'ja', targetLanguage: 'zh', ugui: false, textMeshPro: false, maxCharacters: 100,
  })).rejects.toThrow()
  expect(desktop).toHaveBeenCalledOnce()
})
