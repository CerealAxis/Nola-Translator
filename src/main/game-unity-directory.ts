import { opendir, open, lstat } from 'node:fs/promises'
import path from 'node:path'
import type { Dirent } from 'node:fs'
import type { UnityDirectoryInspection } from '../shared/game-translation'

const MAX_ENTRIES = 8192
const MAX_PE_OFFSET = 1024 * 1024
const COMPONENTS = ['BepInEx', 'winhttp.dll', 'doorstop_config.ini', 'MelonLoader']

async function entries(directory: string): Promise<Dirent[]> {
  const result: Dirent[] = []
  const handle = await opendir(directory)
  for await (const entry of handle) {
    if (result.length >= MAX_ENTRIES) throw new Error('directoryTooLarge')
    result.push(entry)
  }
  return result
}

function find(items: Dirent[], name: string, kind: 'file' | 'directory'): Dirent | undefined {
  return items.find(entry => entry.name.toLowerCase() === name.toLowerCase() &&
    !entry.isSymbolicLink() && (kind === 'file' ? entry.isFile() : entry.isDirectory()))
}

async function child(root: string, names: string[], kind: 'file' | 'directory'): Promise<string | undefined> {
  let current = root
  for (let index = 0; index < names.length; index++) {
    const entry = find(await entries(current), names[index], index === names.length - 1 ? kind : 'directory')
    if (!entry) return undefined
    current = path.join(current, entry.name)
  }
  return current
}

async function architecture(file: string): Promise<'x86' | 'x64' | 'arm64' | undefined> {
  const handle = await open(file, 'r')
  try {
    const dos = Buffer.alloc(64)
    if ((await handle.read(dos, 0, dos.length, 0)).bytesRead !== dos.length || dos.toString('ascii', 0, 2) !== 'MZ') return undefined
    const offset = dos.readUInt32LE(0x3c)
    if (offset < 64 || offset > MAX_PE_OFFSET) return undefined
    const pe = Buffer.alloc(24)
    if ((await handle.read(pe, 0, pe.length, offset)).bytesRead !== pe.length || pe.readUInt32LE(0) !== 0x4550) return undefined
    const machine = pe.readUInt16LE(4)
    const result = ({ 0x14c: 'x86', 0x8664: 'x64', 0xaa64: 'arm64' } as const)[machine as 0x14c | 0x8664 | 0xaa64]
    const sectionCount = pe.readUInt16LE(6)
    const optionalSize = pe.readUInt16LE(20)
    const characteristics = pe.readUInt16LE(22)
    const minimumOptionalSize = machine === 0x14c ? 96 : 112
    if (!result || !sectionCount || sectionCount > 96 || !(characteristics & 0x0002) || (characteristics & 0x2000) || optionalSize < minimumOptionalSize) return undefined
    const sectionEnd = offset + pe.length + optionalSize + sectionCount * 40
    if ((await handle.stat()).size < sectionEnd) return undefined
    const magic = Buffer.alloc(2)
    if ((await handle.read(magic, 0, magic.length, offset + pe.length)).bytesRead !== magic.length ||
      magic.readUInt16LE(0) !== (machine === 0x14c ? 0x10b : 0x20b)) return undefined
    return result
  } finally {
    await handle.close()
  }
}

async function unityVersion(dataDirectory: string): Promise<string | undefined> {
  try {
    const file = await child(dataDirectory, ['globalgamemanagers'], 'file')
    if (!file) return undefined
    const handle = await open(file, 'r')
    try {
      const buffer = Buffer.alloc(4096)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      return buffer.subarray(0, bytesRead).toString('latin1').match(/\b(?:[3-9]|20\d{2})\.\d{1,2}\.\d{1,3}[abfp]\d{1,3}\b/)?.[0]
    } finally {
      await handle.close()
    }
  } catch {
    return undefined
  }
}

export function isValidUnityDirectoryPath(input: string): boolean {
  if (typeof input !== 'string' || input.length > 4096 || input.includes('\0')) return false
  const windowsPath = input.replace(/\//g, '\\')
  return !/^\\\\[?.]\\/.test(windowsPath) && /^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+(?:\\|$))/i.test(windowsPath)
}

export async function inspectUnityDirectory(input: string): Promise<UnityDirectoryInspection> {
  const unrecognized = (reason: 'directoryUnavailable' | 'notUnity' | 'multipleGames' | 'invalidExecutable' | 'runtimeUnverified'): UnityDirectoryInspection => ({ status: 'unrecognized', path: input, reason })
  if (!isValidUnityDirectoryPath(input)) return unrecognized('directoryUnavailable')
  let rootEntries: Dirent[]
  try {
    const info = await lstat(input)
    if (!info.isDirectory() || info.isSymbolicLink()) return unrecognized('directoryUnavailable')
    rootEntries = await entries(input)
  } catch {
    return unrecognized('directoryUnavailable')
  }
  if (!find(rootEntries, 'UnityPlayer.dll', 'file')) return unrecognized('notUnity')
  const games = rootEntries.filter(entry => entry.isFile() && !entry.isSymbolicLink() && /\.exe$/i.test(entry.name) &&
    find(rootEntries, `${entry.name.slice(0, -4)}_Data`, 'directory'))
  if (!games.length) return unrecognized('notUnity')
  if (games.length > 1) return unrecognized('multipleGames')
  const executable = path.join(input, games[0].name)
  let machine: 'x86' | 'x64' | 'arm64' | undefined
  try { machine = await architecture(executable) } catch { return unrecognized('invalidExecutable') }
  if (!machine) return unrecognized('invalidExecutable')
  const dataDirectory = path.join(input, find(rootEntries, `${games[0].name.slice(0, -4)}_Data`, 'directory')!.name)
  try {
    const managed = await child(dataDirectory, ['Managed'], 'directory')
    const mono = managed && (await child(input, ['MonoBleedingEdge', 'EmbedRuntime', 'mono-2.0-bdwgc.dll'], 'file') ||
      await child(input, ['Mono', 'EmbedRuntime', 'mono.dll'], 'file'))
    const il2cpp = find(rootEntries, 'GameAssembly.dll', 'file') &&
      await child(dataDirectory, ['il2cpp_data', 'Metadata', 'global-metadata.dat'], 'file')
    if (Boolean(mono) === Boolean(il2cpp)) return unrecognized('runtimeUnverified')
    const version = await unityVersion(dataDirectory)
    return {
      status: 'recognized', path: input, executable, runtime: mono ? 'mono' : 'il2cpp', architecture: machine,
      ...(version ? { unityVersion: version } : {}),
      components: COMPONENTS.filter(name => rootEntries.some(entry => entry.name.toLowerCase() === name.toLowerCase())),
    }
  } catch {
    return unrecognized('runtimeUnverified')
  }
}
