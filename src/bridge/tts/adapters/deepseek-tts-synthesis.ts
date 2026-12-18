import { audio, byteBuffer, cloudModelError, pcmWav } from './sound'
import type { SpeechAdapterContext } from './speech-context'

export async function synthesize({ base, text, voice, post }: SpeechAdapterContext) {
  const voiceId = voice || 'stella'
  if (voiceId !== 'stella' && voiceId !== 'tide') throw cloudModelError('voiceNotFound')
  const response = await post(base, { text, voice_id: voiceId, format: 'pcm' })
  const pcm = byteBuffer.from(await response.arrayBuffer())
  if (!pcm.length || pcm.length % 2) throw cloudModelError('CLOUD_MODEL_NO_AUDIO')
  return audio(pcmWav(pcm, 24000))
}
