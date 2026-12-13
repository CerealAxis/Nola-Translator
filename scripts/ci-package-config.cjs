// Build config is generated in CI, leaving local development packaging intact.
const fs = require('node:fs')
const { build } = JSON.parse(fs.readFileSync('package.json', 'utf8'))

if (process.argv[2] === '--verify-icon') {
  const { Data, NtExecutable, NtExecutableResource, Resource } = require('resedit')
  const exe = NtExecutable.from(fs.readFileSync(process.argv[3]), { ignoreCert: true })
  const { entries } = NtExecutableResource.from(exe)
  const expected = Data.IconFile.from(fs.readFileSync(build.win.icon)).icons
  const groups = Resource.IconGroupEntry.fromEntries(entries)
  if (!groups.length || groups.some(group => {
    const icons = group.getIconItemsFromEntries(entries)
    return icons.length !== expected.length || expected.some(({ data }) =>
      !icons.some(icon => Buffer.from(icon.bin).equals(Buffer.from(data.bin))))
  })) throw new Error('Packaged application icon differs from build/icon.ico')
  return
}

/*
 * electron-builder only logs a warning for an extraResources source that does not exist and
 * packs the application without it, so a missing runtime would reach the installer unnoticed.
 * The sources are checked here, where a missing one still stops the build.
 */
const missingSources = [...build.extraResources, ...build.win.extraResources]
  .filter(resource => typeof resource.from === 'string' && !fs.existsSync(resource.from))
if (missingSources.length > 0) {
  for (const resource of missingSources) console.error(`Missing extraResources source: ${resource.from} -> ${resource.to}`)
  process.exit(1)
}

const config = {
  ...build,
  electronDist: null,
  win: {
    ...build.win,
    target: [
      { target: 'nsis', arch: ['x64'] },
    ],
  },
  nsis: { ...build.nsis, buildUniversalInstaller: false },
}
fs.mkdirSync('artifacts', { recursive: true })
fs.writeFileSync('artifacts/ci-builder.json', JSON.stringify(config, null, 2))
