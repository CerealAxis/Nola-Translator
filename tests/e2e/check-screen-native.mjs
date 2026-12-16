import assert from 'node:assert/strict'
import { runDesktop, withFixture } from './screen-capture-backend.mjs'

await withFixture('64', async fixture => {
  const result = await runDesktop(async (api, target, { rpc, until, surface }) => {
    const screen = api.screenTranslation
    const window = (await screen.sources()).find(item => item.id === target.sourceId)
    if (!window) throw Error('Missing test target')
    const bounds = await rpc('screen:target', window.id)
    const region = { id: crypto.randomUUID(), x: 0, y: 0, width: 1, height: 1 }
    const capture = { id: window.id, identity: bounds.identity, regions: [region] }
    const [frame] = await rpc('screen:capture', capture)
    const bitmap = await createImageBitmap(await (await fetch(frame.image)).blob())
    if (!bitmap.width || !bitmap.height || frame.id !== region.id) throw Error('Invalid native capture')
    const analysis = { ...capture, mode: 'analysis', manual: true }
    await rpc('screen:capture', analysis)
    let stale = false
    try { await rpc('screen:capture', { ...capture, identity: 'invalid' }) }
    catch (error) { stale = String(error).includes('targetChanged') }
    const config = { ...(await screen.snapshot()).config, captureMode: 'window', sourceId: window.id,
      sourceName: window.name, windowIdentity: bounds.identity, regions: [region] }
    await screen.command({ action: 'configure', config })
    const edited = await screen.command({ action: 'edit' })
    await until(async () => (await surface('editor')).children, 'Region editor')
    await screen.command({ action: 'regions', regions: [{ ...region, width: 0.85 }] })
    await screen.command({ action: 'savePreset', name: 'Native capture' })
    const state = await screen.command({ action: 'showRegions' })
    await until(async () => (await surface('regions')).children, 'Region highlights')
    await screen.command({ action: 'stop' })
    return { stale, edit: edited.status, width: state.config.regions[0].width, preset: state.presets.at(-1).name,
      visible: state.regionsVisible, stopped: (await screen.snapshot()).status }
  }, fixture, '/screen-translation')
  assert.deepEqual(result, { stale: true, edit: 'editing', width: 0.85, preset: 'Native capture', visible: true, stopped: 'ready' })
  console.log('Tauri screen capture, identity, editor, presets and region windows passed')
})
