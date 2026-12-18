import { audio } from './sound'
import type { SpeechAdapterContext } from './speech-context'

export async function synthesize(context: SpeechAdapterContext) {
  const { request, voice, text, base, option, post } = context
  const appid = option('appId')
  if (!appid || !voice) throw new Error('Volcengine needs an App ID and voice type.')
  const result = await (await post(base, {
    app: { appid, cluster: option('cluster') }, user: { uid: crypto.randomUUID() },
    audio: { voice_type: voice, encoding: 'mp3', speed_ratio: Number(option('speed')), volume_ratio: 1, pitch_ratio: 1 },
    request: { reqid: crypto.randomUUID(), text, text_type: 'plain', operation: 'query' },
  })).json()
  if (result.code !== 3000) throw new Error('Volcengine rejected the synthesis request.')
  return audio(result.data ?? '', 'audio/mpeg')
}
