import { afterEach, expect, it, vi } from 'vitest'
import { openUnityTranslationSession } from '../../../src/main/game-unity-session'

const sessions: Awaited<ReturnType<typeof openUnityTranslationSession>>[] = []
async function open(translate: (text: string, signal: AbortSignal) => Promise<string>, onTranslationFailure?: (cause: unknown) => void) {
  const session = await openUnityTranslationSession({ sourceLanguage: 'en', targetLanguage: 'zh-CN', maxCharacters: 12, translate, onTranslationFailure })
  sessions.push(session)
  return session
}
afterEach(async () => {
  await Promise.all(sessions.splice(0).map(session => session.close()))
})

const post = (url: string, body: unknown, connection = '') => fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nola-Connection': connection },
  body: JSON.stringify(body),
})

it('reports an active Unity translation failure without including its details in the HTTP response', async () => {
  const failure = new Error('private provider error')
  const onTranslationFailure = vi.fn()
  const session = await open(async () => { throw failure }, onTranslationFailure)
  const connection = await hello(session.baseUrl)
  const { epoch } = session.setMode('running')
  const request = { epoch, revision: 1, component: 'button', text: 'Play' }
  expect((await post(session.baseUrl + '/text', request, 'wrong')).status).toBe(403)
  expect(onTranslationFailure).not.toHaveBeenCalled()
  const result = await post(session.baseUrl + '/text', request, connection)
  expect(result.status).toBe(502)
  expect(await result.text()).toBe('')
  expect(onTranslationFailure).toHaveBeenCalledExactlyOnceWith(failure)
})
async function hello(baseUrl: string): Promise<string> {
  const response = await post(baseUrl + '/hello', { protocol: 1 })
  expect(response.status).toBe(200)
  return (await response.json()).connection
}

it('serves the pinned CustomTranslate GET contract without implying a game connection or a write', async () => {
  const translate = vi.fn(async (text: string) => '译文 ' + text)
  const session = await open(translate)
  const text = 'Hello? & +'
  const query = '?' + new URLSearchParams({ from: 'en', to: 'zh-CN', text })
  expect((await fetch(session.customTranslateUrl + query)).status).toBe(409)
  session.setMode('running')
  const url = session.customTranslateUrl + query
  expect((await fetch(url, { headers: { Origin: 'https://example.org' } })).status).toBe(403)
  expect((await fetch(new URL(url).origin + '/incorrect/translate' + query)).status).toBe(403)
  expect((await fetch(url.replace('to=zh-CN', 'to=ja'))).status).toBe(422)
  expect((await fetch(session.customTranslateUrl + '?from=en&to=zh-CN&text=0123456789012')).status).toBe(422)
  expect(translate).not.toHaveBeenCalled()
  const response = await fetch(url)
  expect(await response.text()).toBe('译文 ' + text)
  expect(response.headers.get('content-type')).toMatch(/text\/plain/)
  expect(session.snapshot()).toMatchObject({ connected: false, translated: 1, applied: 0, appliedMode: null })
})

it('accepts only the current component receipt and waits for real mode acknowledgements', async () => {
  const session = await open(async text => text.toUpperCase())
  const { baseUrl } = session
  const connection = await hello(baseUrl)
  expect((await post(baseUrl + '/hello', { protocol: 1 })).status).toBe(409)
  const { epoch } = session.setMode('running')
  const send = (route: string, body: object) => post(baseUrl + '/' + route, body, connection)
  const first = { epoch, component: 'scene/button', revision: 1 }
  expect((await post(baseUrl + '/text', { ...first, text: 'Play' }, 'wrong')).status).toBe(403)
  expect(await (await fetch(baseUrl + '/control', { headers: { 'X-Nola-Connection': connection } })).json()).toEqual({ epoch, mode: 'running' })
  const firstResult = await (await send('text', { ...first, text: 'Play' })).json()
  const second = { ...first, revision: 2 }
  const secondResult = await (await send('text', { ...second, text: 'Back' })).json()
  expect(secondResult).toMatchObject({ ...second, text: 'BACK' })
  expect((await send('applied', { ...first, receipt: firstResult.receipt })).status).toBe(409)
  expect((await send('applied', { ...second, receipt: '0'.repeat(32) })).status).toBe(409)
  expect(session.snapshot().applied).toBe(0)
  for (let retry = 0; retry < 2; retry++) {
    expect((await send('applied', { ...second, receipt: secondResult.receipt })).status).toBe(200)
  }
  expect(session.snapshot().applied).toBe(1)
  const paused = session.setMode('paused')
  expect(paused.appliedMode).toBeNull()
  expect((await send('mode-applied', { epoch, mode: 'running' })).status).toBe(409)
  expect((await send('mode-applied', { epoch: paused.epoch, mode: 'paused' })).status).toBe(200)
  expect(session.snapshot().appliedMode).toBe('paused')
  expect((await send('text', { ...second, epoch: paused.epoch, text: 'Back' })).status).toBe(409)
})

it('bounds concurrent model calls, cancels at an epoch change, and closes idempotently', async () => {
  const onTranslationFailure = vi.fn()
  const release: Array<() => void> = []
  const signals: AbortSignal[] = []
  const session = await open((_text, signal) => new Promise(resolve => {
    signals.push(signal)
    release.push(() => resolve('Late text'))
  }), onTranslationFailure)
  session.setMode('running')
  const url = session.customTranslateUrl + '?from=en&to=zh-CN&text=Play'
  const requests = Array.from({ length: 4 }, () => fetch(url))
  await vi.waitFor(() => expect(release).toHaveLength(4))
  expect((await fetch(url)).status).toBe(429)
  session.setMode('original')
  expect(signals.every(signal => signal.aborted)).toBe(true)
  release.forEach(done => done())
  expect((await Promise.all(requests)).map(response => response.status)).toEqual([409, 409, 409, 409])
  expect(onTranslationFailure).not.toHaveBeenCalled()
  expect(session.snapshot().translated).toBe(0)
  await Promise.all([session.close(), session.close()])
  expect(() => session.setMode('running')).toThrow('unitySessionClosed')
})
