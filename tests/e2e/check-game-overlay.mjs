import assert from 'node:assert/strict'
import { runDesktop, withFixture } from './screen-capture-backend.mjs'

await withFixture('64', async fixture => {
  const result = await runDesktop(async (api, target, { rpc, until, surface }) => {
    const sessionId = crypto.randomUUID()
    const role = 'game-overlay'
    const bounds = await rpc('screen:target', target.sourceId)
    const initial = await api.gameTranslation.snapshot()
    const lines = [{ id: crypto.randomUUID(), text: 'Nola fixture', translation: '翻译测试', status: 'ready' }]
    const state = { ...initial, source: 'hook', status: 'running', sessionId, lines }
    const shown = async () => (await surface(role)).text?.includes(lines[0].translation)
    try {
      await rpc('game:publish', state)
      await rpc('screen:window', { role, action: 'show', bounds, sessionId })
      await until(shown, 'Overlay translation')
      await rpc('game:publish', { ...state, sessionId: crypto.randomUUID() })
      await until(async () => !(await shown()), 'Stale session')
      await rpc('game:publish', state)
      await until(shown, 'Session resumed')
      await rpc('game:publish', { ...state, status: 'paused' })
      await until(async () => !(await shown()), 'Paused overlay')
      return true
    } finally {
      await rpc('screen:window', { role, action: 'close' })
      await rpc('game:publish', initial)
    }
  }, fixture, '/game-translation')
  assert.equal(result, true)
  console.log('Tauri game overlay rendering, stale sessions and pause passed')
})
