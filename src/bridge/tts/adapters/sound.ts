import { Buffer as BrowserBuffer } from 'buffer/index.js'
import type { DirectModelResult } from '../../../shared/agent-workspace'

export const byteBuffer = typeof Buffer === 'undefined' ? BrowserBuffer as unknown as typeof Buffer : Buffer

export function cloudModelError(code: string, message = code) {
  return Object.assign(new Error(message), { code })
}

export function audio(data: Buffer | string, mime = 'audio/wav'): DirectModelResult {
  const encoded = typeof data === 'string' ? data : data.toString('base64')
  if (!encoded) throw cloudModelError('CLOUD_MODEL_NO_AUDIO', 'The cloud service returned no audio.')
  return { text: '', audio: 'data:' + mime + ';base64,' + encoded }
}

export function pcmWav(data: Buffer, rate: number) {
  const header = byteBuffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(data.length + 36, 4)
  header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
  header.write('data', 36); header.writeUInt32LE(data.length, 40)
  return byteBuffer.concat([header, data])
}

export function xml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')
}
