import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'

if (process.env.NOLA_TTS_LIVE !== '1' || !process.argv[2]) {
  console.error('Set NOLA_TTS_LIVE=1 and provide a JSON fixture path. Each fixture makes one billable synthesis request and may upload its reference recording.')
  process.exit(2)
}
const fixtures = JSON.parse(await readFile(resolve(process.argv[2]), 'utf8'))
if (!Array.isArray(fixtures) || !fixtures.length || fixtures.length > 20) throw new Error('Expected 1–20 live fixtures')
const directory = resolve('artifacts/tts-live')
await mkdir(directory, { recursive: true })
await build({ entryPoints: { adapter: 'src/tauri/voices/transport.ts', assets: 'src/tauri/tts/voice-assets.ts' }, bundle: true,
  platform: 'node', format: 'esm', outdir: directory })
const { synthesize } = await import(pathToFileURL(resolve(directory, 'adapter.js')))
const { inspectVoiceAudio } = await import(pathToFileURL(resolve(directory, 'assets.js')))
async function socketAudio(connection, input, key, signal) {
  const edge = connection.service === 'edge-tts'
  if (!edge && connection.service !== 'dashscope-tts') throw new Error('unsupportedSocket')
  const id = randomUUID().replaceAll('-', '')
  const url = new URL(edge ? 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1'
    : connection.endpoint || 'wss://dashscope.aliyuncs.com/api-ws/v1/inference')
  if (url.protocol !== 'wss:') throw new Error('invalidSocket')
  if (edge) url.search = new URLSearchParams({ TrustedClientToken: input.client, 'Sec-MS-GEC': input.signature,
    'Sec-MS-GEC-Version': '2-143.0.3650.96', ConnectionId: id }).toString()
  const { WebSocket } = await import('ws')
  const socket = new WebSocket(url, { headers: edge ? {} : { Authorization: 'Bearer ' + key } })
  const chunks = []
  const send = (action, payload) => socket.send(JSON.stringify({ header: { action, task_id: id, streaming: 'duplex' }, payload }))
  try {
    return await new Promise((resolve, reject) => {
      socket.once('error', reject)
      socket.once('close', () => reject(new Error('socketClosed')))
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      socket.once('open', () => {
        if (edge) {
          socket.send('Content-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n' + JSON.stringify({
            context: { synthesis: { audio: { outputFormat: 'audio-24khz-48kbitrate-mono-mp3' } } },
          }))
          socket.send('X-RequestId:' + id + '\r\nContent-Type:application/ssml+xml\r\nPath:ssml\r\n\r\n' + input.ssml)
        } else send('run-task', { task_group: 'audio', task: 'tts', function: 'SpeechSynthesizer', model: input.model,
          parameters: { text_type: 'PlainText', voice: input.voice, format: 'wav', sample_rate: 24000 }, input: {} })
      })
      socket.on('message', (data, binary) => {
        try {
          if (binary) return chunks.push(edge ? data.subarray(2 + data.readUInt16BE(0)) : data)
          const event = edge ? data.toString().includes('Path:turn.end') ? 'task-finished' : '' : JSON.parse(data.toString()).header.event
          if (event === 'task-started') {
            send('continue-task', { input: { text: input.text } })
            send('finish-task', { input: {} })
          } else if (event === 'task-failed') reject(new Error('synthesisFailed'))
          else if (event === 'task-finished') resolve(Buffer.concat(chunks).toString('base64'))
        } catch (error) { reject(error) }
      })
    })
  } finally { socket.terminate() }
}

function liveTransport(connection, key) {
  const signal = AbortSignal.timeout(120_000)
  return async (channel, [id, request]) => {
    if (channel !== 'voices:provider' || id !== connection.id) throw new Error('unknownRequest')
    if (request.socket) return socketAudio(connection, request, key, signal)
    const url = new URL(request.url)
    if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('invalidEndpoint')
    const headers = new Headers(request.headers)
    const service = connection.service
    const auth = { 'elevenlabs-tts': 'xi-api-key', 'gemini-tts': 'x-goog-api-key', 'azure-tts': 'Ocp-Apim-Subscription-Key' }[service]
    const download = service === 'dashscope-tts' && /\.oss-[a-z0-9-]+\.aliyuncs\.com$/.test(url.hostname)
    if (!download) {
      if (auth) headers.set(auth, key)
      else headers.set('Authorization', (service === 'volcengine-tts' ? 'Bearer;' : 'Bearer ') + key)
    }
    let body = request.binary ? Buffer.from(request.binary, 'base64') : request.body
    if (service === 'volcengine-tts') {
      const payload = JSON.parse(body)
      payload.app.token = key
      body = JSON.stringify(payload)
    }
    const response = await fetch(url, { method: request.method, headers, body, signal, redirect: 'error' })
    return { status: response.status, data: Buffer.from(await response.arrayBuffer()).toString('base64') }
  }
}

const results = []
for (const [index, fixture] of fixtures.entries()) {
  const modelId = fixture.modelId
  if (typeof fixture.keyEnv !== 'string' || !process.env[fixture.keyEnv]) throw new Error(`Missing credential environment for fixture ${index}`)
  if (typeof fixture.text !== 'string' || !fixture.text.trim() || fixture.text.length > 200) throw new Error(`Fixture ${index} text must contain 1–200 characters`)
  let conditioning, audio
  if (fixture.referencePath) {
    const data = await readFile(resolve(fixture.referencePath))
    const format = inspectVoiceAudio(data)
    if (data.length > 32 * 1024 * 1024) throw new Error(`Fixture ${index} reference exceeds 32 MiB`)
    audio = `data:${format.mime};base64,${data.toString('base64')}`
    conditioning = { kind: 'reference-audio', assetId: 'live-reference', sha256: createHash('sha256').update(data).digest('hex'),
      purpose: 'human-reference', transcript: fixture.transcript }
  } else if (fixture.description) conditioning = { kind: 'design', description: fixture.description, recipe: {},
    recipeSchema: 'nola-description-v1', authoringModelBinding: 'cloud:live' }
  else conditioning = fixture.voiceId ? { kind: 'preset', voiceId: fixture.voiceId } : { kind: 'engine-default' }
  const connection = { id: 'live', service: fixture.providerId, capability: 'TTS', name: 'Live fixture', endpoint: fixture.endpoint ?? '',
    protocol: '', region: fixture.region ?? '', workspace: fixture.workspace ?? '', options: fixture.options,
    models: [{ id: modelId, name: modelId, enabled: true }] }
  const start = performance.now()
  try {
    const invoke = liveTransport(connection, process.env[fixture.keyEnv])
    const result = await synthesize(invoke, connection, connection.models[0], { id: randomUUID(), kind: 'tts', model: 'cloud:live',
      text: fixture.text, target: fixture.targetLanguage, voice: fixture.voiceId, conditioning, audio, output: { format: fixture.format ?? 'wav' } })
    const data = Buffer.from(result.audio.split(',', 2)[1], 'base64')
    const format = inspectVoiceAudio(data)
    await writeFile(resolve(directory, `${index}.${format.extension}`), data)
    results.push({ index, provider: fixture.providerId, modelId, state: 'passed', bytes: data.length,
      durationMs: format.durationMs, elapsedMs: Math.round(performance.now() - start) })
  } catch (error) {
    results.push({ index, provider: fixture.providerId, modelId, state: 'failed', code: error.code ?? error.name })
  }
}
await writeFile(resolve(directory, 'results.json'), JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2))
console.log(JSON.stringify(results))
if (results.some(result => result.state !== 'passed')) process.exitCode = 1
