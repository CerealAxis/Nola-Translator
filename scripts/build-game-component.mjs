import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'

const root = resolve(import.meta.dirname, '..')
const build = join(root, 'build')
const platform = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }[process.platform]
if (!platform || !(process.arch === 'x64' || (platform === 'macOS' && process.arch === 'arm64'))) {
  throw new Error('Unsupported game component platform')
}
const win = platform === 'Windows'
const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
const sha256 = data => createHash('sha256').update(data).digest('hex')
const { version } = await json(join(root, 'package.json'))
const file = `Nola-Translator-${version}-${platform}-${process.arch}-Game.zip`
const manifest = join(build, 'game-component.json')
const resources = new Map()

function include(path, expected) {
  if (path.split('/').some(part => !part || part === '.' || part === '..' || /[\\:]/.test(part))
      || resources.has(path)) throw new Error('Invalid game component path: ' + path)
  resources.set(path, expected)
}

// Follow the component manifests so that old variants and intermediate build files stay out.
for (const variant of win ? ['mono-x64', 'mono-x86', 'il2cpp-x64'] : ['mono-x64']) {
  const folder = 'game-unity/' + variant + '/'
  const index = folder + 'manifest.json'
  const bundle = await json(join(build, index))
  if (bundle.variant !== variant || !bundle.files.length) throw new Error('Invalid ' + index)
  include(index)
  for (const entry of bundle.files) include(folder + entry.path, entry.sha256)
}
if (win) {
  const libraries = await json(join(root, 'native/game-unity/libraries.json'))
  for (const [name, hash] of Object.entries(libraries)) include('game-unity/unity-libs/' + name + '.zip', hash)
  for (const name of ['Player.exe', 'Launcher.exe', 'COPYING', 'Source.txt']) include('game-easyrpg/' + name)
  for (const name of ['mkxp-z.i686.exe', 'LICENSE.txt', 'Source.txt']) include('game-rgss/' + name)
  const hook = await json(join(build, 'game-hook/manifest.json'))
  include('game-hook/manifest.json')
  include('game-hook/SOURCE.txt')
  for (const entry of hook.files) include('game-hook/' + entry.name, entry.sha256)
  for (const dir of ['game-hook/licenses', 'game-hook/sources']) {
    const entries = await readdir(join(build, dir), { recursive: true, withFileTypes: true })
    if (!entries.some(entry => entry.isFile())) throw new Error('Missing ' + dir)
    for (const entry of entries) {
      if (!entry.isFile() || entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue
      include(join(entry.parentPath, entry.name).slice(build.length + 1).replaceAll('\\', '/'))
    }
  }
}

const files = []
for (const path of [...resources.keys()].sort()) {
  const source = join(build, path)
  const stat = await lstat(source)
  if (!stat.isFile()) throw new Error('Invalid game resource: ' + path)
  const hash = sha256(await readFile(source))
  if (resources.get(path) && hash !== resources.get(path)) throw new Error('Game resource checksum mismatch: ' + path)
  const executable = win ? path.endsWith('.exe') : !!(stat.mode & 0o111) || path.endsWith('/run_bepinex.sh')
  files.push({ path, sha256: hash, bytes: stat.size, executable })
}

const output = join(build, file)
if (process.argv.includes('--dev')) {
  const old = await json(manifest).catch(() => null)
  if (old?.file === file && JSON.stringify(old.files) === JSON.stringify(files)
      && old.sha256 === await readFile(output).then(sha256, () => null)) {
    console.log('Using cached game component:', file)
    process.exit(0)
  }
}
const writer = new ZipWriter(new Uint8ArrayWriter(), {
  lastModDate: new Date(2000, 0, 1), extendedTimestamp: false, useWebWorkers: false,
})
for (const entry of files) {
  const data = await readFile(join(build, entry.path))
  if (sha256(data) !== entry.sha256) throw new Error('Changed game resource: ' + entry.path)
  await writer.add(entry.path, new Uint8ArrayReader(data), {
    unixMode: entry.executable ? 0o100755 : 0o100644,
    level: entry.path.endsWith('.zip') ? 0 : 6,
  })
}
const archive = await writer.close()
const catalog = { version, file, bytes: archive.length, sha256: sha256(archive), files }
await writeFile(output + '.tmp', archive)
await rename(output + '.tmp', output)
await writeFile(manifest + '.tmp', JSON.stringify(catalog))
await rename(manifest + '.tmp', manifest)
console.log(file, catalog.bytes, catalog.sha256)
