import assert from 'node:assert/strict'
import { runDesktop, withFixture } from './screen-capture-backend.mjs'

for (const bits of ['64', '32']) {
  await withFixture(bits, async (fixture, state) => {
    const result = await runDesktop(async (api, target, { until, rpc, listen, sleep }) => {
      const sessionId = crypto.randomUUID()
      const send = (action, options) => rpc('game:helper-command', { sessionId, action, ...options })
      const events = []
      let answer = false
      const off = await listen('game:subtitle', ({ payload }) => {
        if (payload.sessionId !== sessionId) return
        const message = payload.event
        events.push(message)
        if (answer && message.type === 'embedRequest') {
          void send('reply', { token: message.token, text: 'Nola embedded translation' })
        }
      })
      try {
        const x64 = target.bits === '64'
        const code = 'ENHQN' + (x64 ? '-1C' : '4') + '@' + target.offset.toUpperCase() + ':nola-game-hook-test-target.exe'
        await rpc('game:helper-start', { sessionId, sourceId: target.sourceId, executable: target.executable, hookCodePage: x64 ? 'gbk' : 'auto' })
        await send('insertHook', { code })
        await until(() => events.find(e => e.type === 'text' && e.text.includes('Nola native hook fixture')), 'Fixture dialogue')
        if (x64) {
          await send('insertHook', { code: 'HSN-1C@' + target.ansiOffset.toUpperCase() + ':nola-game-hook-test-target.exe' })
          await until(() => events.find(e => e.type === 'text' && e.text.includes('中文')), 'GBK decoding')
        }
        await send('searchHook', { text: 'Nola native hook fixture', seconds: 10 })
        await until(() => events.some(e => e.type === 'searchDone'), 'Search')
        const thread = await until(() => events.find(e => e.type === 'thread' && e.embed && e.code.toUpperCase() === code.toUpperCase()), 'Thread')
        await send('embedHook', { id: thread.id, wait: 100 })
        const stale = await until(() => events.find(e => e.type === 'embedRequest'), 'Translation request')
        await sleep(250)
        await send('reply', { token: stale.token, text: 'Expired translation' })
        answer = true
        await send('embedHook', { id: thread.id, wait: 1500 })
        await sleep(1200)
        await send('embedHook', { id: '', wait: 0 })
        return events.some(e => e.type === 'candidate')
      } finally {
        off()
        await rpc('game:helper-stop')
      }
    }, fixture)
    assert(result, 'Search candidates')
    assert.equal(state.expired, false)
    assert.equal(state.embedded, true)
    console.log('Tauri native fixture passed, ' + bits + ' bit')
  })
}
