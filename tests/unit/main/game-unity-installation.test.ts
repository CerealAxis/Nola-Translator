import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getUnityInstallation, prepareUnityInstallation, restoreUnityInstallation, writeUnitySessionConfig } from '../../../src/main/game-unity-installation'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { force: true, recursive: true })))
})

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'nola-unity-install-'))
  roots.push(root)
  const game = path.join(root, 'Game')
  const bundle = path.join(root, 'bundle')
  const variant = path.join(bundle, 'mono-x64')
  const options = { receiptsDirectory: path.join(root, 'receipts'), isRunning: vi.fn(async () => false) }
  async function put(directory: string, target: string, value: string | Buffer = '') {
    await mkdir(path.dirname(path.join(directory, target)), { recursive: true })
    await writeFile(path.join(directory, target), value)
  }
  const pe = Buffer.alloc(128 + 24 + 240 + 40)
  pe.write('MZ')
  pe.writeUInt32LE(128, 60)
  pe.writeUInt32LE(0x4550, 128)
  pe.writeUInt16LE(0x8664, 132)
  pe.writeUInt16LE(1, 134)
  pe.writeUInt16LE(240, 148)
  pe.writeUInt16LE(0x22, 150)
  pe.writeUInt16LE(0x20b, 152)
  await put(game, 'Game.exe', pe)
  await put(game, 'UnityPlayer.dll')
  await put(game, 'Game_Data/Managed/Assembly-CSharp.dll')
  await put(game, 'MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll')
  await put(game, 'save/user.sav', 'keep')
  const files = ['winhttp.dll', 'doorstop_config.ini', 'BepInEx/plugins/Nola.GameUnity.dll'].map(name => ({
    path: name, sha256: createHash('sha256').update(name).digest('hex'),
  }))
  for (const item of files) await put(variant, item.path, item.path)
  await put(variant, 'manifest.json', JSON.stringify({ version: 1, variant: 'mono-x64', files }))
  return { game, bundle, variant, options, root, put }
}

const config = { baseUrl: 'http://127.0.0.1:45678/' + 'a'.repeat(64), ugui: true, textMeshPro: false, maxCharacters: 100 }

describe.skipIf(process.platform !== 'win32')('Unity test-copy component ownership', () => {
  it('installs once, rotates only its own session config while running, and restores a clean baseline', async () => {
    const { game, bundle, options } = await fixture()
    const baseline = await readdir(game)
    const results = await Promise.all([prepareUnityInstallation(game, bundle, options), prepareUnityInstallation(game, bundle, options)])
    expect(results.map(result => result.status)).toEqual(['installed', 'installed'])
    expect((await getUnityInstallation(game, bundle, options)).status).toBe('installed')
    options.isRunning.mockResolvedValue(true)
    await writeUnitySessionConfig(game, config, options)
    await writeUnitySessionConfig(game, { ...config, maxCharacters: 80 }, options)
    expect(JSON.parse(await readFile(path.join(game, '.nola-unity/session.json'), 'utf8')).maxCharacters).toBe(80)
    await expect(restoreUnityInstallation(game, options)).rejects.toThrow('unityGameRunning')
    await writeUnitySessionConfig(game, null, options)
    options.isRunning.mockResolvedValue(false)
    expect((await restoreUnityInstallation(game, options)).status).toBe('absent')
    expect(await readdir(game)).toEqual(baseline)
    expect(await readFile(path.join(game, 'save/user.sav'), 'utf8')).toBe('keep')
  }, 30_000)

  it('reports changed files on restore and preserves their replacements and user data', async () => {
    const { game, bundle, options, put } = await fixture()
    await prepareUnityInstallation(game, bundle, options)
    await writeUnitySessionConfig(game, config, options)
    await put(game, '.nola-unity/session.json', 'external control file')
    await expect(writeUnitySessionConfig(game, null, options)).rejects.toThrow('unitySessionConfigConflict')
    await put(game, 'winhttp.dll', 'user replacement')
    await put(game, 'BepInEx/plugins/user.dll', 'user plugin')
    const restored = await restoreUnityInstallation(game, options)
    expect(restored.status).toBe('partial')
    expect(restored.conflicts).toEqual(expect.arrayContaining(['.nola-unity/session.json', 'winhttp.dll']))
    expect(await readFile(path.join(game, 'winhttp.dll'), 'utf8')).toBe('user replacement')
    expect(await readFile(path.join(game, 'BepInEx/plugins/user.dll'), 'utf8')).toBe('user plugin')
    await expect(readFile(path.join(game, 'BepInEx/plugins/Nola.GameUnity.dll'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 30_000)

})
