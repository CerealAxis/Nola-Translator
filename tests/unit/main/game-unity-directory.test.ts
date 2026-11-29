import { afterEach, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { inspectUnityDirectory, isValidUnityDirectoryPath } from '../../../src/main/game-unity-directory'

const fixtures: string[] = []

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'nola-unity-test-'))
  fixtures.push(directory)
  return directory
}

async function file(directory: string, name: string, content: Buffer | string = '') {
  const target = path.join(directory, name)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
}

function pe(machine: number) {
  const optionalSize = machine === 0x14c ? 224 : 240
  const buffer = Buffer.alloc(128 + 24 + optionalSize + 40)
  buffer.write('MZ', 0)
  buffer.writeUInt32LE(128, 0x3c)
  buffer.writeUInt32LE(0x4550, 128)
  buffer.writeUInt16LE(machine, 132)
  buffer.writeUInt16LE(1, 134)
  buffer.writeUInt16LE(optionalSize, 148)
  buffer.writeUInt16LE(0x0022, 150)
  buffer.writeUInt16LE(machine === 0x14c ? 0x10b : 0x20b, 152)
  return buffer
}

async function unity(directory: string, machine = 0x8664) {
  await file(directory, 'UnityPlayer.dll')
  await file(directory, 'Game.exe', pe(machine))
  await file(directory, 'Game_Data/globalgamemanagers', Buffer.concat([Buffer.from([0]), Buffer.from('2021.3.12f1'), Buffer.from([0])]))
}

it('recognizes a Mono game and records existing component names', async () => {
  const directory = await fixture()
  await unity(directory)
  await mkdir(path.join(directory, 'Game_Data', 'Managed'))
  await file(directory, 'MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll')
  await mkdir(path.join(directory, 'BepInEx'))
  await file(directory, 'WINHTTP.dll')
  expect(await inspectUnityDirectory(directory)).toEqual({
    status: 'recognized', path: directory, executable: path.join(directory, 'Game.exe'), runtime: 'mono',
    architecture: 'x64', unityVersion: '2021.3.12f1', components: ['BepInEx', 'winhttp.dll'],
  })
})

it.each([[0x14c, 'x86'], [0xaa64, 'arm64']] as const)('recognizes IL2CPP with machine %s', async (machine, expected) => {
  const directory = await fixture()
  await unity(directory, machine)
  await file(directory, 'GameAssembly.dll')
  await file(directory, 'Game_Data/il2cpp_data/Metadata/global-metadata.dat')
  expect(await inspectUnityDirectory(directory)).toMatchObject({ status: 'recognized', runtime: 'il2cpp', architecture: expected })
})

it('rejects invalid paths, non-Unity directories, ambiguous games and invalid executables', async () => {
  expect(await inspectUnityDirectory('relative')).toMatchObject({ status: 'unrecognized', reason: 'directoryUnavailable' })
  const directory = await fixture()
  expect(await inspectUnityDirectory(directory)).toMatchObject({ status: 'unrecognized', reason: 'notUnity' })
  await unity(directory)
  await file(directory, 'Other.exe', pe(0x8664))
  await mkdir(path.join(directory, 'Other_Data'))
  expect(await inspectUnityDirectory(directory)).toMatchObject({ status: 'unrecognized', reason: 'multipleGames' })
  await rm(path.join(directory, 'Other.exe'))
  await file(directory, 'Game.exe', 'not an executable')
  expect(await inspectUnityDirectory(directory)).toMatchObject({ status: 'unrecognized', reason: 'invalidExecutable' })
})

it('rejects truncated, DLL, inconsistent and non-executable PE headers', async () => {
  const directory = await fixture()
  await unity(directory)
  const valid = pe(0x8664)
  const dll = Buffer.from(valid)
  dll.writeUInt16LE(0x2022, 150)
  const noExecutableFlag = Buffer.from(valid)
  noExecutableFlag.writeUInt16LE(0x0020, 150)
  const mismatchedMagic = Buffer.from(valid)
  mismatchedMagic.writeUInt16LE(0x10b, 152)
  const smallOptionalHeader = Buffer.from(valid)
  smallOptionalHeader.writeUInt16LE(2, 148)
  const noSections = Buffer.from(valid)
  noSections.writeUInt16LE(0, 134)
  for (const invalid of [valid.subarray(0, 134), valid.subarray(0, 153), valid.subarray(0, valid.length - 1), dll, noExecutableFlag, mismatchedMagic, smallOptionalHeader, noSections]) {
    await file(directory, 'Game.exe', invalid)
    expect(await inspectUnityDirectory(directory)).toMatchObject({ status: 'unrecognized', reason: 'invalidExecutable' })
  }
})

it('rejects Windows device paths after slash normalization and accepts normal UNC for inspection', async () => {
  for (const devicePath of ['\\\\?\\C:\\Game', '//?/C:/Game', '\\\\.\\C:\\Game', '//./C:/Game']) {
    expect(isValidUnityDirectoryPath(devicePath)).toBe(false)
    expect(await inspectUnityDirectory(devicePath)).toMatchObject({ status: 'unrecognized', reason: 'directoryUnavailable' })
  }
  expect(isValidUnityDirectoryPath('\\\\server\\share\\game')).toBe(true)
  expect(isValidUnityDirectoryPath('//server/share/game')).toBe(true)
})

it('does not claim a runtime for missing or conflicting markers', async () => {
  const directory = await fixture()
  await unity(directory)
  await file(directory, 'GameAssembly.dll')
  expect(await inspectUnityDirectory(directory)).toMatchObject({ status: 'unrecognized', reason: 'runtimeUnverified' })
  await file(directory, 'Game_Data/il2cpp_data/Metadata/global-metadata.dat')
  await mkdir(path.join(directory, 'Game_Data', 'Managed'))
  await file(directory, 'MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll')
  expect(await inspectUnityDirectory(directory)).toMatchObject({ status: 'unrecognized', reason: 'runtimeUnverified' })
})

it('does not follow linked marker directories', async ({ skip }) => {
  const directory = await fixture()
  await unity(directory)
  await file(directory, 'GameAssembly.dll')
  const outside = await fixture()
  await file(outside, 'Metadata/global-metadata.dat')
  try {
    await symlink(outside, path.join(directory, 'Game_Data', 'il2cpp_data'), 'junction')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return skip()
    throw error
  }
  expect(await inspectUnityDirectory(directory)).toMatchObject({ status: 'unrecognized', reason: 'runtimeUnverified' })
})
