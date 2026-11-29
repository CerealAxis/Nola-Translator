import { beforeEach, expect, it, vi } from 'vitest'
import { createPlaygroundFetch } from './language-model-transport'
import { extractVideoAudio, pcmWavData } from './audio-attachment'

const bridge = vi.hoisted(() => ({ app: { streamLanguageModel: vi.fn(), cancelLanguageModel: vi.fn(), onLanguageModelStream: vi.fn(), directModel: vi.fn(), resolveLanguageModelAudio: vi.fn() } }))
vi.mock('@/store', () => ({ getBridge: () => bridge }))
vi.mock('./audio-attachment', () => ({ extractVideoAudio: vi.fn(), pcmWavData: vi.fn() }))
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(pcmWavData).mockImplementation(async input => typeof input === 'string' ? input : 'data:audio/wav;base64,AA==')
  vi.mocked(extractVideoAudio).mockResolvedValue(new Blob(['audio'], { type: 'audio/webm' }))
  bridge.app.streamLanguageModel.mockResolvedValue(undefined)
  bridge.app.cancelLanguageModel.mockResolvedValue(undefined)
  bridge.app.resolveLanguageModelAudio.mockResolvedValue(undefined)
})
const body = JSON.stringify({ messages: [{ id: 'user', role: 'user', parts: [{ type: 'text', text: 'Hello' }] }] })

it('uses the installed translation model and returns its actual result without preview text', async () => {
  bridge.app.directModel.mockResolvedValue({ text: 'Actual engine result 42' })
  const direct = createPlaygroundFetch(() => ({ model: 'resource:installed-mt', kind: 'mt', effort: 'auto', source: 'en', target: 'zh', voice: '' }), key => key, () => [])
  const response = await direct('/chat', { method: 'POST', body })
  const stream = await response.text()
  expect(stream).toContain('Actual engine result 42')
  expect(stream).not.toContain('sampleMt')
  expect(bridge.app.directModel).toHaveBeenCalledWith(expect.objectContaining({ model: 'resource:installed-mt', kind: 'mt', text: 'Hello', source: 'en', target: 'zh' }))
})

it('streams video extraction and recognition as assistant workflow steps while preserving the original input', async () => {
  bridge.app.directModel.mockResolvedValue({ text: 'Video transcript' })
  const direct = createPlaygroundFetch(() => ({ model: 'resource:asr', kind: 'asr', effort: 'auto', source: 'auto', target: 'zh', voice: '' }), key => key, () => [])
  const video = { type: 'file', mediaType: 'video/webm', filename: 'original-video.webm', url: 'data:video/webm;base64,AA==' }
  const request = { messages: [{ role: 'user', parts: [video] }] }
  const response = await direct('/chat', { body: JSON.stringify(request) })
  const stream = await response.text()
  expect(stream.indexOf('nola_extract_audio')).toBeLessThan(stream.indexOf('nola_transcribe_audio'))
  expect(stream.indexOf('nola_transcribe_audio')).toBeLessThan(stream.indexOf('Video transcript'))
  expect(extractVideoAudio).toHaveBeenCalledOnce()
  expect(bridge.app.directModel).toHaveBeenCalledWith(expect.objectContaining({ audio: 'data:audio/wav;base64,AA==' }))
  expect(video.mediaType).toBe('video/webm')
  expect(video.filename).toBe('original-video.webm')
  expect(stream).not.toContain('data:audio/wav')
})

it('shows translation and synthesis as workflow steps and never silently succeeds without synthesized audio', async () => {
  bridge.app.directModel.mockResolvedValue({ text: 'Translated text' })
  const translation = createPlaygroundFetch(() => ({ model: 'resource:mt', kind: 'mt', effort: 'auto', source: 'auto', target: 'zh', voice: '' }), key => key, () => [])
  expect(await (await translation('/chat', { body })).text()).toContain('nola_translate_text')
  bridge.app.directModel.mockResolvedValue({ text: '' })
  const synthesis = createPlaygroundFetch(() => ({ model: 'resource:tts', kind: 'tts', effort: 'auto', source: 'auto', target: 'zh', voice: '' }), key => key, () => [])
  const stream = await (await synthesis('/chat', { body })).text()
  expect(stream).toContain('nola_synthesize_speech')
  expect(stream).toContain('tool-output-error')
  expect(stream).toContain('workbench.noAudioResult')
})
