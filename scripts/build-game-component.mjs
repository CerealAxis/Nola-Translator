import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const build = join(root, 'build')
const win = process.platform === 'win32'
const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
const sha256 = data => createHash('sha256').update(data).digest('hex')
const manifest = join(build, 'game-component.json')
const unityDownloads = await json(join(build, 'game-unity/downloads.json'))
const paths = new Set()
const files = []
const downloads = []

async function include(path, expected, download, member) {
  if (path.split('/').some(part => !part || part === '.' || part === '..' || /[\\:]/.test(part))
      || paths.has(path)) throw new Error('Invalid game component path: ' + path)
  paths.add(path)
  const source = join(build, path)
  const stat = await lstat(source)
  if (!stat.isFile()) throw new Error('Invalid game resource: ' + path)
  const hash = sha256(await readFile(source))
  if (expected && hash !== expected) throw new Error('Game resource checksum mismatch: ' + path)
  const executable = win ? path.endsWith('.exe') : !!(stat.mode & 0o111) || path.endsWith('/run_bepinex.sh')
  const entry = { path, sha256: hash, bytes: stat.size, executable }
  if (download) download.files.push({ ...entry, ...(member ? { member } : {}) })
  else files.push(entry)
}

function addDownload(kind, { url, bytes, sha256 }) {
  if (!url.startsWith('https://') || !Number.isSafeInteger(bytes) || bytes <= 0 || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('Invalid game download: ' + url)
  }
  const download = { kind, url, bytes, sha256, files: [] }
  downloads.push(download)
  return download
}

for (const variant of win ? ['mono-x64', 'mono-x86', 'il2cpp-x64'] : ['mono-x64']) {
  const folder = 'game-unity/' + variant + '/'
  const index = folder + 'manifest.json'
  const bundle = await json(join(build, index))
  if (bundle.variant !== variant || !bundle.files.length) throw new Error('Invalid ' + index)
  const archive = addDownload('zip', unityDownloads[variant])
  await include(index)
  for (const { path, sha256 } of bundle.files) {
    if (path === 'BepInEx/plugins/Nola.GameUnity.dll' || path === 'BepInEx/Nola-BepInEx-LICENSE.txt') {
      await include(folder + path, sha256)
    } else {
      await include(folder + path, sha256, archive, path)
    }
  }
}
if (win) {
  const libraries = await json(join(root, 'native/game-unity/libraries.json'))
  for (const [name, hash] of Object.entries(libraries)) {
    const path = 'unity-libs/' + name + '.zip'
    await include('game-unity/' + path, hash, addDownload('file', unityDownloads[path]))
  }
  const easyRpg = addDownload('zip', await json(join(build, 'game-easyrpg/download.json')))
  await include('game-easyrpg/Player.exe', undefined, easyRpg, 'Player.exe')
  for (const name of ['Launcher.exe', 'COPYING', 'Source.txt']) await include('game-easyrpg/' + name)
  const rgss = addDownload('7z', await json(join(build, 'game-rgss/download.json')))
  for (const name of ['mkxp-z.i686.exe', 'LICENSE.txt']) {
    await include('game-rgss/' + name, undefined, rgss, 'mkxp-z/windows-i686/' + name)
  }
  await include('game-rgss/Source.txt')
  const hook = await json(join(build, 'game-hook/manifest.json'))
  await include('game-hook/manifest.json')
  await include('game-hook/SOURCE.txt')
  for (const entry of hook.files) await include('game-hook/' + entry.name, entry.sha256)
  for (const dir of ['game-hook/licenses', 'game-hook/sources']) {
    const entries = await readdir(join(build, dir), { recursive: true, withFileTypes: true })
    if (!entries.some(entry => entry.isFile())) throw new Error('Missing ' + dir)
    for (const entry of entries) {
      if (!entry.isFile() || entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue
      await include(join(entry.parentPath, entry.name).slice(build.length + 1).replaceAll('\\', '/'))
    }
  }
}

files.sort((left, right) => left.path.localeCompare(right.path))
if (downloads.some(download => !download.files.length)) throw new Error('Empty game download')
const catalog = JSON.stringify({ format: 1, files, downloads })
if (await readFile(manifest, 'utf8').catch(() => '') !== catalog) {
  await writeFile(manifest + '.tmp', catalog)
  await rename(manifest + '.tmp', manifest)
}
console.log('Game resources:', files.length, 'bundled files;', downloads.length, 'upstream downloads')
