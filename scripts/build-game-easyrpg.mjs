import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'

const root = resolve(import.meta.dirname, '..')
const target = join(root, 'build/game-easyrpg')
const version = '0.8.1.1'
const release = 'https://easyrpg.org/downloads/player/' + version
const url = release + '/easyrpg-player-' + version + '-windows-x64.zip'
const archiveHash = '49590bd595f60cd3a2833f9bea7dcb4b2f90b9a0d86ebf57423378fcdd50cd88'
const playerChecksum = 'f9d295c2b913fe8decf366ca2a7957407ca987124f9d895de68a6b076e68775b'
const licenseChecksum = '8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903'
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const cached = async (name, checksum) =>
  readFile(join(target, name)).then(data => sha256(data) === checksum, () => false)

async function download(url, checksum) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error('EasyRPG download failed (' + response.status + ')')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (sha256(bytes) !== checksum) throw new Error('Invalid EasyRPG download checksum')
  return bytes
}

await mkdir(target, { recursive: true })
const receipt = join(target, 'download.json')
const existing = await readFile(receipt, 'utf8').then(JSON.parse).catch(() => null)
if (existing?.sha256 !== archiveHash || existing.url !== url || !await cached('Player.exe', playerChecksum)) {
  const zip = await download(url, archiveHash)
  const reader = new ZipReader(new Uint8ArrayReader(zip))
  try {
    const player = (await reader.getEntries()).find(entry => !entry.directory && entry.filename === 'Player.exe')
    if (!player) throw new Error('EasyRPG archive is missing Player.exe')
    const bytes = await player.getData(new Uint8ArrayWriter())
    if (sha256(bytes) !== playerChecksum) throw new Error('Invalid EasyRPG player checksum')
    await writeFile(join(target, 'Player.exe'), bytes)
    await writeFile(receipt, JSON.stringify({ url, bytes: zip.length, sha256: archiveHash }))
  } finally {
    await reader.close()
  }
}
if (!await cached('COPYING', licenseChecksum)) {
  await writeFile(join(target, 'COPYING'), await download(
    'https://raw.githubusercontent.com/EasyRPG/Player/' + version + '/COPYING', licenseChecksum,
  ))
}
await writeFile(join(target, 'Source.txt'), [
  'EasyRPG Player ' + version + ' (unmodified official Windows build)',
  'https://easyrpg.org/player/downloads/',
  release + '/easyrpg-player-' + version + '.tar.gz',
  'https://easyrpg.org/downloads/player/0.8.1/liblcf-0.8.1.tar.gz',
].join('\r\n') + '\r\n')

const build = spawnSync('rustc', [
  '--edition=2021', '-C', 'opt-level=s', '-C', 'strip=symbols',
  '-C', 'target-feature=+crt-static',
  join(root, 'src/host/game/offline_launcher.rs'), '-o', join(target, 'Launcher.exe'),
], { cwd: root, stdio: 'inherit' })
if (build.error) throw build.error
if (build.status !== 0) process.exit(build.status ?? 1)
