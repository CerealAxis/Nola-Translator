import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const target = `${process.platform}-${process.arch}`
const stage = process.argv[2]
if (!stage) throw new Error('Specify the preloaded resources directory')
const cache = '.cache/runtime-bundle-downloads'
const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
const profile = (await json('src/shared/runtime-bundle.json'))[target]
if (!profile) throw new Error(`No runtime bundle for ${target}`)
const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'
const platform = windows ? {
  packages: (await json('build/runtime-catalog.json')).packages,
  crisp: (await json('src/shared/crisp-runtime-wheels.json')).map(row => ({
    id: 'crispasr-' + row.version.replaceAll('.', '-') + '-vulkan',
    files: [row.cpu, row.vulkan],
  })),
  onnx: await json('src/shared/onnx-runtime-wheels.json'),
} : (await json('src/shared/runtime-platforms.json'))[target]

async function verified(path, item) {
  if (await stat(path).then(file => file.size, () => 0) !== item.bytes) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex') === item.sha256
}

const downloads = new Map()
async function stageFile(item, destination) {
  if (!downloads.has(item.sha256)) {
    downloads.set(item.sha256, (async () => {
      const cached = join(cache, item.sha256)
      if (await verified(cached, item)) return cached
      const partial = cached + '.part'
      const urls = [item.url]
      if (item.url.startsWith('https://github.com/')) urls.push('https://gh-proxy.org/' + item.url)
      for (const url of urls) {
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(300_000) })
          if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
          await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
          if (!await verified(partial, item)) throw new Error('SHA-256 or size mismatch')
          await rename(partial, cached)
          return cached
        } catch (error) {
          await rm(partial, { force: true })
          if (url === urls.at(-1)) throw new Error(`Could not stage ${item.url}`, { cause: error })
        }
      }
    })())
  }
  const cached = await downloads.get(item.sha256)
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(cached, destination)
}

await mkdir(cache, { recursive: true })
const jobs = []
const runtimeRecipes = []
const work = await mkdtemp(join(cache, 'stage-'))
for (const id of profile.runtimes) {
  const llama = platform.packages.find(item => item.id === id)
  const crisp = platform.crisp.find(item => item.id === id)
  const onnx = platform.onnx.find(({ backend, version }) => id === 'onnx-' + backend + '-' + version.replaceAll('.', '-'))
  const parts = llama ? [llama, ...(llama.companions ?? [])].map((part, index) => ({
    ...part, name: `${String(index).padStart(2, '0')}-${decodeURIComponent(part.url.split('/').at(-1))}`,
  })) : crisp ? crisp.files : onnx ? [{ ...onnx, name: onnx.filename }] : []
  if (!parts.length) throw new Error(`Missing runtime recipe: ${id}`)
  runtimeRecipes.push({ id, kind: llama ? 'llama' : crisp ? 'crisp' : 'onnx', parts })
  for (const file of parts) jobs.push([file, join(work, id, file.name)])
}
const python = join(process.env.NOLA_PACKAGE_ENGINE_OUTPUT ?? 'artifacts/tauri-base/engine/dist',
  'NolaPythonEngine', windows ? 'python.exe' : 'bin/python3')
const components = JSON.parse(execFileSync(python, ['-I', '-B', '-c', [
  'import json',
  'from nola_translator_engine.optional_components import COMPONENTS',
  'print(json.dumps({name: component.wheels for name, component in COMPONENTS.items()}))',
].join('\n')], { encoding: 'utf8' }))
for (const [id, wheels] of Object.entries(components)) {
  for (const [relative, bytes, sha256] of wheels) {
    const url = 'https://files.pythonhosted.org/packages/' + relative
    jobs.push([{ url, bytes, sha256 }, join(work, id, relative.split('/').at(-1))])
  }
}
for (const file of [profile.audio, profile.audioSource].filter(Boolean)) {
  jobs.push([file, join(stage, 'audio', file.name)])
}
const gameSources = [{
  name: 'BepInEx-5.4.23.3-source.tar.gz',
  url: 'https://codeload.github.com/BepInEx/BepInEx/tar.gz/refs/tags/v5.4.23.3',
  bytes: 85514,
  sha256: 'bdd44876946833b456288e4ade22834856a9e18451d8a71144925821cd3a5573',
}]
if (windows) gameSources.push({
  name: 'BepInEx-dbc82f0-source.tar.gz',
  url: 'https://codeload.github.com/BepInEx/BepInEx/tar.gz/dbc82f0',
  bytes: 1124639,
  sha256: 'f6141eff3c8adee21fe614adee1c469baaeb9ea0cf5592fbb1c05ed79501e421',
})
for (const file of gameSources) jobs.push([file, join(stage, 'sources', file.name)])
for (let i = 0; i < jobs.length; i += 4) {
  await Promise.all(jobs.slice(i, i + 4).map(([file, path]) => stageFile(file, path)))
}
const pip = (destination, files) => execFileSync(python, [
  '-I', '-B', '-m', 'pip', '--isolated', 'install', '--no-index', '--no-deps', '--no-compile',
  '--disable-pip-version-check', '--target', destination, ...files,
], { stdio: 'inherit' })
for (const { id, kind, parts } of runtimeRecipes) {
  const destination = join(stage, 'runtimes', id)
  await mkdir(destination, { recursive: true })
  for (const [index, part] of parts.entries()) {
    const file = join(work, id, part.name)
    if (kind === 'llama' || (kind === 'crisp' && windows && index > 0)) {
      execFileSync(python, ['-I', '-B', 'src/host/runtimes/archive.py', kind, file, destination, 'vulkan'], { stdio: 'inherit' })
    } else {
      pip(kind === 'crisp' && index > 0 ? join(destination, 'crispasr/vulkan') : destination, [file])
    }
  }
  await writeFile(join(destination, 'runtime-installed.json'), JSON.stringify({ id, kind }))
}
for (const [id, wheels] of Object.entries(components)) {
  const destination = join(stage, 'python-components', id)
  await mkdir(destination, { recursive: true })
  pip(destination, [...new Set(wheels.map(([path]) => join(work, id, path.split('/').at(-1))))])
  await writeFile(join(destination, '.ready'), '')
}
if (mac) {
  const report = execFileSync('/usr/sbin/pkgutil', ['--check-signature', join(stage, 'audio', profile.audio.name)], { encoding: 'utf8' })
  if (!report.includes('Developer ID Installer: Existential Audio') || !report.includes('trusted by the Apple notary service')) {
    throw new Error('BlackHole package is missing its trusted installer signature')
  }
}
if (windows) {
  await writeFile(join(stage, 'audio/VB-CABLE-NOTICE.txt'),
    'VB-CABLE is supplied by VB-Audio as donationware. You can support VB-Audio or purchase a license at https://vb-audio.com/Cable/.\n')
}
await writeFile(join(stage, 'manifest.json'), JSON.stringify({
  target, runtimes: profile.runtimes, components: Object.keys(components), audio: profile.audio?.name,
}))
const workPath = await realpath(work)
if (dirname(workPath) === await realpath(cache) && basename(workPath).startsWith('stage-')) {
  await rm(workPath, { recursive: true })
}
console.log(`Staged ${target} runtime bundle (${jobs.length} resources)`)
