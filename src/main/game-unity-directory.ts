import { opendir, open, lstat } from 'node:fs/promises'
import path from 'node:path'
import type { Dirent } from 'node:fs'
import type { UnityDirectoryInspection } from '../shared/game-translation'

const MAX_ENTRIES = 8192
const MAX_PE_OFFSET = 1024 * 1024
const COMPONENTS = ['BepInEx', 'winhttp.dll', 'doorstop_config.ini', 'MelonLoader',
  'run_bepinex.sh', 'libdoorstop.so', 'libdoorstop.dylib', '.doorstop_version']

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
    if ((await handle.read(dos, 0, dos.length, 0)).bytesRead !== dos.length) return undefined
    if (process.platform === 'linux') {
      if (dos.readUInt32BE(0) !== 0x7f454c46 || dos[4] !== 2 || dos[5] !== 1 || ![2, 3].includes(dos.readUInt16LE(16))) return
      return dos.readUInt16LE(18) === 62 ? 'x64' : undefined
    }
    if (process.platform === 'darwin') {
      const magic = dos.readUInt32BE(0)
      const cpu = magic === 0xcffaedfe && dos.readUInt32LE(12) === 2 ? dos.readUInt32LE(4) : 0
      if (cpu === 0x01000007) return 'x64'
      if (cpu === 0x0100000c) return 'arm64'
      if (magic !== 0xcafebabe && magic !== 0xcafebabf) return
      const count = dos.readUInt32BE(4)
      if (!count || count > 32) return
      const stride = magic === 0xcafebabe ? 20 : 32
      const table = Buffer.alloc(count * stride)
      if ((await handle.read(table, 0, table.length, 8)).bytesRead !== table.length) return
      const slices = Array.from({ length: count }, (_, i) => table.readUInt32BE(i * stride))
      if (process.arch === 'arm64' && slices.includes(0x0100000c)) return 'arm64'
      return slices.includes(0x01000007) ? 'x64' : undefined
    }
    if (dos.toString('ascii', 0, 2) !== 'MZ') return undefined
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
  if (process.platform !== 'win32') return path.isAbsolute(input) && path.resolve(input) !== '/'
  const windowsPath = input.replace(/\//g, '\\')
  return !/^\\\\[?.]\\/.test(windowsPath) && /^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+(?:\\|$))/i.test(windowsPath)
}

async function unixGame(root: string, files: Dirent[]): Promise<UnityDirectoryInspection> {
  const unavailable = (reason: 'notUnity' | 'multipleGames' | 'invalidExecutable' | 'runtimeUnverified'): UnityDirectoryInspection =>
    ({ status: 'unrecognized', path: root, reason })
  const games: { executable: string; data: string }[] = []
  for (const entry of files) {
    if (entry.isSymbolicLink()) continue
    if (process.platform === 'darwin' && entry.isDirectory() && entry.name.endsWith('.app')) {
      const contents = [entry.name, 'Contents']
      const data = await child(root, [...contents, 'Resources', 'Data'], 'directory')
      const bin = data && await child(root, [...contents, 'MacOS'], 'directory')
      if (!data || !bin || !await child(root, [...contents, 'Frameworks', 'UnityPlayer.dylib'], 'file')) continue
      const binaries = (await entries(bin)).filter(file => file.isFile() && !file.name.startsWith('.'))
      const main = binaries.find(file => file.name === entry.name.slice(0, -4)) ?? (binaries.length === 1 ? binaries[0] : undefined)
      if (main) games.push({ executable: path.join(bin, main.name), data })
    } else if (process.platform === 'linux' && entry.isDirectory() && entry.name.endsWith('_Data')) {
      const stem = entry.name.slice(0, -5)
      const executable = find(files, stem + '.x86_64', 'file') ?? find(files, stem, 'file')
      if (executable && find(files, 'UnityPlayer.so', 'file')) {
        games.push({ executable: path.join(root, executable.name), data: path.join(root, entry.name) })
      }
    }
  }
  if (games.length !== 1) return unavailable(games.length ? 'multipleGames' : 'notUnity')
  const { executable, data } = games[0]
  const machine = await architecture(executable)
  if (!machine || !((await lstat(executable)).mode & 0o111)) return unavailable('invalidExecutable')
  const mono = await child(data, ['Managed', 'mscorlib.dll'], 'file')
  const il2cpp = await child(data, ['il2cpp_data', 'Metadata', 'global-metadata.dat'], 'file')
  if (!!mono === !!il2cpp) return unavailable('runtimeUnverified')
  const version = await unityVersion(data)
  return { status: 'recognized', path: root, executable, runtime: mono ? 'mono' : 'il2cpp',
    architecture: machine, ...(version ? { unityVersion: version } : {}),
    components: COMPONENTS.filter(name => files.some(file => file.name === name)) }
}

export async function inspectUnityDirectory(input: string): Promise<UnityDirectoryInspection> {
  const unrecognized = (reason: 'directoryUnavailable' | 'notUnity' | 'multipleGames' | 'invalidExecutable' | 'runtimeUnverified'): UnityDirectoryInspection => ({ status: 'unrecognized', path: input, reason })
  if (!isValidUnityDirectoryPath(input)) return unrecognized('directoryUnavailable')
  let rootEntries: Dirent[]
  try {
    const info = await lstat(input)
    if (!info.isDirectory() || info.isSymbolicLink()) return unrecognized('directoryUnavailable')
    rootEntries = await entries(input)
    if (process.platform !== 'win32') return await unixGame(input, rootEntries)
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
