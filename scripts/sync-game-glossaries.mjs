import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const website = resolve(process.argv[2] ?? '../Nola-Website')
const output = resolve('src/main/game-glossaries.json')
const previous = JSON.parse(await readFile(output, 'utf8'))
const games = {
  cs2: 'Counter-Strike 2',
  valorant: 'VALORANT',
  'delta-force': 'Delta Force',
  overwatch: 'Overwatch 2',
  pubg: 'PUBG',
}

// Website downloads use random UUIDs. Keep local identities stable across regenerations.
function uuid(name) {
  const bytes = createHash('sha1').update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex'))
    .update('https://www.nolax.org/glossary/' + name).digest()
  bytes[6] = (bytes[6] & 15) | 80
  bytes[8] = (bytes[8] & 63) | 128
  return bytes.toString('hex', 0, 16).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')
}

const vite = await createServer({
  configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
try {
  const load = file => vite.ssrLoadModule('/@fs/' + resolve(website, 'src', file).replaceAll('\\', '/'))
  const { glossaryDocumentSchema, emptyGlossary } = await vite.ssrLoadModule('/src/shared/glossary.ts')
  const { validateGlossaryIdentities } = await vite.ssrLoadModule('/src/shared/glossary-mutation.ts')
  const { glossaryEntryKey } = await vite.ssrLoadModule('/src/shared/glossary-match.ts')
  const identity = entry => entry.forms
    ? JSON.stringify(entry.forms.map(form => [form.language, form.text]).sort())
    : glossaryEntryKey(entry)
  const libraries = []
  for (const [slug, name] of Object.entries(games)) {
    let entries, version
    if (slug === 'delta-force') {
      const { deltaRows, deltaVersion } = await load('delta-export.ts')
      const { multilingualEntries } = await load('map-export.ts')
      entries = multilingualEntries(deltaRows)
      version = deltaVersion
    } else {
      const { GET } = await load('pages/' + slug + '.json.ts')
      const response = await GET({ url: new URL('https://www.nolax.org/' + slug + '.json') })
      const library = await response.json()
      entries = library.entries
      version = library.version
    }
    if (!version || !entries.length) throw new Error('Invalid glossary: ' + slug)
    const old = previous.find(library => library.name === name)
    const ids = new Map(old?.entries.map(entry => [identity(entry), entry.id]))
    for (const entry of entries) {
      const key = identity(entry)
      entry.id = ids.get(key) ?? uuid(slug + '/' + key)
    }
    libraries.push({
      id: old?.id ?? uuid(slug), name, enabled: false, description: '', version,
      scope: { mode: 'selected', targets: [{ kind: 'game', ids: '*' }] }, entries,
    })
    console.log(name, entries.length)
  }
  validateGlossaryIdentities(glossaryDocumentSchema.parse({ ...emptyGlossary(), libraries }))
  const rows = libraries.map(({ entries, ...library }) =>
    '  ' + JSON.stringify(library).slice(0, -1) + ',"entries":[\n' +
    entries.map(entry => '    ' + JSON.stringify(entry)).join(',\n') + '\n  ]}')
  await writeFile(output, '[\n' + rows.join(',\n') + '\n]\n')
} finally {
  await vite.close()
}
