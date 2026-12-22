import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';

const releases = {
  linux: ['linux', 'b9ef28b37676f18277cfd8dded01f675e934f207c30f65f2a4bb93c7e41abdbb'],
  darwin: ['macos', '22a872efae6ee658019bd7c25fdb05b361aad876453a4d7b988790e7259a9088'],
};
const [os, digest] = releases[process.platform];
const root = resolve(import.meta.dirname, '..');
const unity = join(root, 'native/game-unity');
const target = join(root, 'build/game-unity/mono-x64');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function download(url, expected) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`BepInEx download failed: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== expected) throw new Error('Invalid BepInEx download checksum');
  return bytes;
}

const source = await readFile(join(unity, 'NolaUnityTranslation.cs'));
const blob = createHash('sha1').update(`blob ${source.length}\0`).update(source).digest('hex');
if (blob !== (await readFile(join(unity, 'prebuilt/source.git-blob'), 'utf8')).trim()) {
  throw new Error('Refresh the prebuilt Unity plugin before packaging');
}

const files = [];
async function add(path, bytes) {
  if (!path.split('/').every(part => part && part !== '..' && part !== '.' && !part.includes('\\'))) {
    throw new Error('Invalid BepInEx archive path');
  }
  const file = join(target, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes);
  files.push({ path, sha256: sha256(bytes) });
}

const url = `https://github.com/BepInEx/BepInEx/releases/download/v5.4.23.3/BepInEx_${os}_x64_5.4.23.3.zip`;
const zip = await download(url, digest);
const reader = new ZipReader(new Uint8ArrayReader(zip));
try {
  for (const entry of await reader.getEntries()) {
    if (!entry.directory && entry.filename !== 'changelog.txt') {
      await add(entry.filename, await entry.getData(new Uint8ArrayWriter()));
    }
  }
} finally {
  await reader.close();
}
await add('BepInEx/Nola-BepInEx-LICENSE.txt', await download(
  'https://raw.githubusercontent.com/BepInEx/BepInEx/v5.4.23.3/LICENSE',
  'e6e534ef6f4347b6449407ee046a3d09cb0174c6f688c996ad0bed94b74b3933',
));
await add('BepInEx/plugins/Nola.GameUnity.dll', await readFile(join(unity, 'prebuilt/mono-x64/Nola.GameUnity.dll')));
await writeFile(join(target, 'manifest.json'), JSON.stringify({ version: 1, variant: 'mono-x64', files }, null, 2));
await writeFile(join(target, '../downloads.json'), JSON.stringify({
  'mono-x64': { url, bytes: zip.length, sha256: digest },
}));
