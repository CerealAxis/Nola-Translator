import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const target = resolve(import.meta.dirname, '../build/game-rgss')
const repo = 'https://github.com/TomTheDragon/MKXP-Z-Patcher'
const url = repo + '/releases/download/v1.2.1/mkxp-z_win32-engine.7z'
const archiveHash = '7c7333f13f98c2f3989c76fc0ead1e099e63e92bb74cec1c8fe9d2ff46de3654'
const files = {
  'mkxp-z.i686.exe': 'b4115d53ad2cefa8f3901dec70eeedf80302260ff8be9989b415165b38ac2497',
  'LICENSE.txt': '5003a0c13db412cd4247fa6c6108cdb35191536b7401c5e6156d78a179048483',
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const cached = async (file, checksum) => readFile(file).then(data => sha256(data) === checksum, () => false)
const installed7Zip = join(process.env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe')
const sevenZip = existsSync(installed7Zip) ? installed7Zip : '7z.exe'
await mkdir(target, { recursive: true })
const archive = resolve(target, '../game-rgss.7z')
if (!await cached(archive, archiveHash)) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error('mkxp-z download failed (' + response.status + ')')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (sha256(bytes) !== archiveHash) throw new Error('Invalid mkxp-z archive checksum')
  await writeFile(archive, bytes)
}
for (const [file, checksum] of Object.entries(files)) {
  const output = join(target, file)
  if (await cached(output, checksum)) continue
  const member = 'mkxp-z/windows-i686/' + file
  // Windows runners ship a tar.exe that cannot decode this archive's LZMA data.
  try {
    execFileSync(sevenZip, ['e', '-y', '-o' + target, archive, member])
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    execFileSync('tar.exe', ['-xf', archive, '--strip-components', '2', '-C', target, member])
  }
  if (!await cached(output, checksum)) throw new Error('Invalid mkxp-z component checksum')
}
await writeFile(join(target, 'Source.txt'), [
  'mkxp-z (unmodified Windows i686 player, GPLv3)',
  url,
  repo + '/tree/v1.2.1',
  'https://github.com/mkxp-z/mkxp-z',
].join('\r\n') + '\r\n')
await writeFile(join(target, 'download.json'), JSON.stringify({
  url, bytes: (await stat(archive)).size, sha256: archiveHash,
}))
