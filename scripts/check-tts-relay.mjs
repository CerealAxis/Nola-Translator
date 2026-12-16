import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

const directory = resolve('artifacts/tts-relay')
await build({ entryPoints: { transport: 'src/tauri/voices/transport.ts' }, bundle: true, platform: 'node', format: 'esm', outdir: directory })
const { synthesize } = await import(pathToFileURL(resolve(directory, 'transport.js')))
const wav = Buffer.alloc(76)
wav.write('RIFF'); wav.writeUInt32LE(68, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28)
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(32, 40)
let captured
const provider = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  captured = JSON.parse(Buffer.concat(chunks).toString())
  response.writeHead(200, { 'Content-Type': 'audio/wav' }); response.end(wav)
})
await new Promise(done => provider.listen(0, '127.0.0.1', done))
const grant = { token: randomUUID(), url: '' }
const connection = { id: 'fixture', name: 'Fixture', service: 'openai-tts-api', capability: 'TTS', protocol: '', region: '', workspace: '',
  endpoint: `http://127.0.0.1:${provider.address().port}/v1`, models: [{ id: 'gpt-4o-mini-tts', name: 'Fixture', enabled: true }] }
// Stand in for the two native IPC calls while exercising the actual Python and WebView adapters.
const invoke = async (channel, [id, request]) => {
  assert.equal(channel, 'voices:provider')
  assert.equal(id, connection.id)
  assert.equal(request.url, connection.endpoint + '/audio/speech')
  assert.equal(request.headers.authorization, undefined)
  const response = await fetch(request.url, { method: request.method, headers: request.headers, body: request.body })
  return { status: response.status, data: Buffer.from(await response.arrayBuffer()).toString('base64') }
}
const relay = createServer(async (request, response) => {
  try {
    assert.equal(request.headers.authorization, 'Bearer ' + grant.token)
    assert.equal(request.url, '/synthesize')
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const { text, language } = JSON.parse(Buffer.concat(chunks).toString())
    assert.equal(language, 'fr')
    const result = await synthesize(invoke, connection, connection.models[0], {
      id: randomUUID(), kind: 'tts', model: 'cloud:fixture', voice: 'alloy', target: language, text,
      conditioning: { kind: 'preset', voiceId: 'alloy' }, controls: { speed: 1.1, instruct: 'Read in French' }, output: { format: 'wav' },
    })
    response.writeHead(200, { 'Content-Type': 'audio/wav' })
    response.end(Buffer.from(result.audio.split(',')[1], 'base64'))
  } catch (error) {
    console.error(error)
    response.writeHead(502).end()
  }
})
try {
  await new Promise(done => relay.listen(0, '127.0.0.1', done))
  grant.url = `http://127.0.0.1:${relay.address().port}/synthesize`
  const python = process.env.NOLA_TEST_PYTHON || resolve('.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const script = `import asyncio,os,sys,json
sys.path.insert(0,${JSON.stringify(resolve('engine'))})
from types import SimpleNamespace
from nola_translator_engine.backend.gateway.tts_relay import TtsProviderRelayAdapter
from nola_translator_engine.backend.gateway.capabilities import CallContext,Operation
from nola_translator_engine.backend.tts_contracts import SynthesisRequest
async def main():
 request=SynthesisRequest(text='Bonjour',language='fr')
 ctx=CallContext(Operation.SYNTHESIZE,'fixture',provider_options={'relay_url':os.environ['NOLA_TEST_RELAY_URL'],'relay_token':os.environ['NOLA_TEST_RELAY_TOKEN']})
 result=await TtsProviderRelayAdapter().synthesize(SimpleNamespace(),ctx,synthesis=request)
 assert result.sample_rate==24000 and len(result.chunks[0].pcm)==32
 print(json.dumps({'schemaVersion':request.schema_version,'targetLanguage':request.language,'sampleRate':result.sample_rate}))
asyncio.run(main())`
  const { stdout } = await promisify(execFile)(python, ['-c', script], { cwd: resolve('.'),
    env: { ...process.env, NOLA_TEST_RELAY_URL: grant.url, NOLA_TEST_RELAY_TOKEN: grant.token } })
  assert.deepEqual(captured, { model: 'gpt-4o-mini-tts', input: 'Bonjour', voice: 'alloy', response_format: 'wav', instructions: 'Read in French', speed: 1.1 })
  console.log(stdout.trim())
} finally {
  relay.closeAllConnections()
  await new Promise(done => relay.close(done))
  provider.closeAllConnections()
  await new Promise(done => provider.close(done))
}
