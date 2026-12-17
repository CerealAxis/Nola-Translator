import type { ResourceRecord } from '@/bridge'

export type RecommendedFamily = 'haas' | 'moss-asr' | 'whisper' | 'translategemma' | 'moss-tts' | 'qwen' | 'sensevoice' | 'funasr' | 'vibevoice' | 'mimo' | 'qwen35' | 'tts' | 'kokoro' | 'piper' | 'cosyvoice3' | 'hymt2' | 'hymt3' | 'index' | 'other'

export const FAMILY_NAMES: Record<RecommendedFamily, string> = {
  haas: 'Haas-ja-v1.0',
  'moss-asr': 'MOSS-Transcribe-Diarize',
  whisper: 'Whisper',
  translategemma: 'TranslateGemma',
  'moss-tts': 'MOSS-TTS',
  qwen: 'Qwen3-ASR',
  qwen35: 'Qwen3.5',
  sensevoice: 'SenseVoiceSmall',
  funasr: 'Fun-ASR',
  vibevoice: 'VibeVoice-ASR',
  mimo: 'MiMo-V2.5-ASR',
  tts: 'Qwen3-TTS',
  kokoro: 'Kokoro-82M',
  piper: 'Piper',
  cosyvoice3: 'CosyVoice3',
  hymt2: 'Hy-MT2',
  hymt3: 'HY-MT3',
  index: 'Index-Translate',
  other: 'Other',
}

export function isQwen3TtsRecord(record: Pick<ResourceRecord, 'kind' | 'resourceId'>): boolean {
  return record.kind === 'ttsModel' && record.resourceId.startsWith('tts-qwen3-tts-')
}

export function familyOf(record: ResourceRecord): RecommendedFamily {
  const id = record.resourceId
  if (id.startsWith('haas-ja-')) return 'haas'
  if (id.startsWith('moss-transcribe-diarize-')) return 'moss-asr'
  if (id.startsWith('whisper-')) return 'whisper'
  if (id.startsWith('translategemma-')) return 'translategemma'
  if (id.startsWith('tts-moss-tts-')) return 'moss-tts'
  if (id.startsWith('qwen3-asr-')) return 'qwen'
  if (id.startsWith('sensevoice-')) return 'sensevoice'
  if (id.startsWith('fun-asr-')) return 'funasr'
  if (id.startsWith('vibevoice-asr-')) return 'vibevoice'
  if (id.startsWith('mimo-v2.5-asr-')) return 'mimo'
  if (id.startsWith('qwen35-')) return 'qwen35'
  if (id.startsWith('tts-kokoro-')) return 'kokoro'
  if (id.startsWith('tts-piper-')) return 'piper'
  if (id.startsWith('tts-cosyvoice3-')) return 'cosyvoice3'
  if (record.kind === 'ttsModel') return 'tts'
  if (id.startsWith('hy-mt2-')) return 'hymt2'
  if (id.startsWith('hy-mt3-')) return 'hymt3'
  if (id.startsWith('index-translate-') || id.startsWith('index-nailong-')) return 'index'
  return 'other'
}
