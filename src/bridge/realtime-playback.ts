
export interface PlaybackChunk {
  speedControl?: boolean
  claimId: string
  generation: number
  audioStreamId: string
  chunkSeq: number
  sampleStart: number
  sampleRate: number
  channels: number
  pcm: ArrayBuffer
  isLast: boolean
}

export interface PlaybackAck {
  claimId: string
  generation: number
  audioStreamId: string
  chunkSeq: number
  state: 'started' | 'finished' | 'interrupted' | 'unknown'
  playedSampleOffset: number
}

type PlaybackContext = Pick<AudioContext,
  'currentTime' | 'state' | 'destination' | 'resume' | 'createBuffer' | 'createBufferSource' | 'close'
> & { setSinkId?: (sinkId: string) => Promise<void> }

interface ScheduledChunk {
  source: AudioBufferSourceNode
  sampleEnd: number
  ended: boolean
}

interface ActiveClaim {
  parts?: ArrayBuffer[]
  audio?: HTMLAudioElement
  claimId: string
  generation: number
  audioStreamId: string
  sampleRate: number
  channels: number
  nextSeq: number
  nextSample: number
  nextTime: number
  playedSeq: number
  playedSamples: number
  terminal: boolean
  nodes: Map<number, ScheduledChunk>
}

const MAX_CHUNK_BYTES = 2 * 1024 * 1024

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128
}

function validCounter(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0
}

function sentenceAudio(claim: ActiveClaim) {
  const header = new DataView(new ArrayBuffer(44))
  const bytes = claim.nextSample * claim.channels * 2
  header.setUint32(0, 0x52494646) // RIFF
  header.setUint32(4, 36 + bytes, true)
  header.setUint32(8, 0x57415645) // WAVE
  header.setUint32(12, 0x666d7420) // fmt
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, claim.channels, true)
  header.setUint32(24, claim.sampleRate, true)
  header.setUint32(28, claim.sampleRate * claim.channels * 2, true)
  header.setUint16(32, claim.channels * 2, true)
  header.setUint16(34, 16, true)
  header.setUint32(36, 0x64617461) // data
  header.setUint32(40, bytes, true)
  return URL.createObjectURL(new Blob([header.buffer, ...(claim.parts ?? [])], { type: 'audio/wav' }))
}

function releaseAudio(claim: ActiveClaim) {
  const audio = claim.audio
  if (!audio) return
  audio.onplaying = audio.onended = audio.onerror = null
  audio.pause()
  URL.revokeObjectURL(audio.src)
  audio.removeAttribute('src')
  claim.audio = undefined
}

export class RealtimePlaybackOwner {
  private rate = 1
  private sinkId = ''
  private generation = 0
  private active?: ActiveClaim
  private readonly settled = new Set<string>()
  private closed = false

  constructor(
    private readonly acknowledge: (ack: PlaybackAck) => void | Promise<void>,
    private readonly context: PlaybackContext = new AudioContext(),
  ) {}

  async setSinkId(sinkId: string): Promise<void> {
    if (this.closed) throw new Error('Playback owner is closed')
    if (!this.context.setSinkId) throw new Error('Audio output selection is unavailable')
    await this.context.setSinkId(sinkId)
    this.sinkId = sinkId
  }

  setRate(rate: number) {
    if (![.75, 1, 1.25, 1.5].includes(rate) || this.closed) return
    this.rate = rate
    if (this.active?.audio) this.active.audio.playbackRate = rate
  }

  async accept(chunk: PlaybackChunk): Promise<void> {
    this.validate(chunk)
    if (this.closed || chunk.generation < this.generation) return
    if (chunk.generation > this.generation) this.stop(chunk.generation)
    if (this.settled.has(chunk.claimId)) return
    if (this.context.state === 'suspended') await this.context.resume()
    if (this.closed || chunk.generation !== this.generation || this.settled.has(chunk.claimId)) return

    const claim: ActiveClaim = this.active ?? {
      parts: chunk.speedControl && typeof Audio === 'function' && 'preservesPitch' in HTMLMediaElement.prototype ? [] : undefined,
      claimId: chunk.claimId, generation: chunk.generation, audioStreamId: chunk.audioStreamId,
      sampleRate: chunk.sampleRate, channels: chunk.channels, nextSeq: 0, nextSample: 0,
      nextTime: this.context.currentTime, playedSeq: -1, playedSamples: 0, terminal: false,
      nodes: new Map<number, ScheduledChunk>(),
    }
    if (claim.claimId !== chunk.claimId || claim.audioStreamId !== chunk.audioStreamId
        || claim.sampleRate !== chunk.sampleRate || claim.channels !== chunk.channels) {
      throw new Error('Playback claim changed during a stream')
    }
    if (chunk.chunkSeq < claim.nextSeq) return
    if (claim.terminal || chunk.chunkSeq !== claim.nextSeq || chunk.sampleStart !== claim.nextSample) {
      throw new Error('Playback chunk is out of sequence')
    }

    const frames = chunk.pcm.byteLength / (2 * chunk.channels)
    const sampleEnd = chunk.sampleStart + frames
    if (!validCounter(sampleEnd) || (!frames && claim.nextSeq === 0)) {
      throw new Error('Invalid playback sample range')
    }
    this.active = claim
    claim.nextSeq += 1
    claim.nextSample = sampleEnd
    claim.terminal = chunk.isLast
    if (claim.parts) {
      if (frames) claim.parts.push(chunk.pcm)
      if (claim.terminal) await this.playSentence(claim)
      return
    }
    if (!frames) {
      this.finishIfDrained(claim)
      return
    }

    try {
      const buffer = this.context.createBuffer(chunk.channels, frames, chunk.sampleRate)
      const pcm = new DataView(chunk.pcm)
      for (let channel = 0; channel < chunk.channels; channel += 1) {
        const output = buffer.getChannelData(channel)
        for (let sample = 0; sample < frames; sample += 1) {
          output[sample] = pcm.getInt16(2 * (sample * chunk.channels + channel), true) / 32768
        }
      }
      const source = this.context.createBufferSource()
      source.buffer = buffer
      source.connect(this.context.destination)
      const scheduled = { source, sampleEnd, ended: false }
      claim.nodes.set(chunk.chunkSeq, scheduled)
      source.onended = () => {
        source.disconnect()
        if (this.active !== claim) return
        scheduled.ended = true
        this.drainEnded(claim)
      }
      const startsAt = Math.max(this.context.currentTime, claim.nextTime)
      source.start(startsAt)
      claim.nextTime = startsAt + frames / chunk.sampleRate
      if (chunk.chunkSeq === 0) this.report(claim, 'started')
    } catch (error) {
      this.cancelActive('unknown')
      throw error
    }
  }

  private async playSentence(claim: ActiveClaim) {
    const audio = claim.audio = new Audio()
    audio.preservesPitch = true
    audio.src = sentenceAudio(claim)
    claim.parts = undefined
    audio.onplaying = () => {
      audio.onplaying = null
      if (this.active === claim) this.report(claim, 'started')
    }
    audio.onended = () => {
      if (this.active !== claim) return
      claim.playedSamples = claim.nextSample
      releaseAudio(claim)
      this.finishIfDrained(claim)
    }
    audio.onerror = () => { if (this.active === claim) this.cancelActive('unknown') }
    try {
      if (this.sinkId) await audio.setSinkId(this.sinkId)
      if (this.active !== claim) return
      audio.playbackRate = this.rate
      await audio.play()
    } catch (error) {
      if (this.active !== claim) return
      this.cancelActive('unknown')
      throw error
    }
  }

  stop(nextGeneration: number): void {
    if (!validCounter(nextGeneration)) throw new Error('Invalid playback generation')
    if (nextGeneration < this.generation) return
    this.cancelActive('interrupted')
    if (nextGeneration > this.generation) {
      this.generation = nextGeneration
      this.settled.clear()
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.cancelActive('unknown')
    await this.context.close()
  }

  private validate(chunk: PlaybackChunk): void {
    if (!validId(chunk.claimId) || !validId(chunk.audioStreamId) || !validCounter(chunk.generation)
        || !validCounter(chunk.chunkSeq) || !validCounter(chunk.sampleStart)
        || !Number.isInteger(chunk.sampleRate) || chunk.sampleRate < 8000 || chunk.sampleRate > 96000
        || (chunk.channels !== 1 && chunk.channels !== 2) || typeof chunk.isLast !== 'boolean'
        || !(chunk.pcm instanceof ArrayBuffer) || chunk.pcm.byteLength > MAX_CHUNK_BYTES
        || chunk.pcm.byteLength % (2 * chunk.channels) !== 0 || (!chunk.isLast && !chunk.pcm.byteLength)) {
      throw new Error('Invalid playback chunk')
    }
  }

  private drainEnded(claim: ActiveClaim): void {
    let next = claim.nodes.get(claim.playedSeq + 1)
    while (next?.ended) {
      claim.playedSeq += 1
      claim.playedSamples = next.sampleEnd
      claim.nodes.delete(claim.playedSeq)
      next = claim.nodes.get(claim.playedSeq + 1)
    }
    this.finishIfDrained(claim)
  }

  private finishIfDrained(claim: ActiveClaim): void {
    if (!claim.terminal || claim.nodes.size || claim.playedSamples !== claim.nextSample) return
    this.active = undefined
    this.settled.add(claim.claimId)
    claim.playedSeq = claim.nextSeq - 1
    this.report(claim, 'finished')
  }

  private cancelActive(state: 'interrupted' | 'unknown'): void {
    const claim = this.active
    if (!claim) return
    this.active = undefined
    this.settled.add(claim.claimId)
    releaseAudio(claim)
    for (const node of claim.nodes.values()) {
      node.source.onended = null
      if (!node.ended) {
        node.source.stop()
        node.source.disconnect()
      }
    }
    this.report(claim, state)
  }

  private report(claim: ActiveClaim, state: PlaybackAck['state']): void {
    const ack = {
      claimId: claim.claimId, generation: claim.generation, audioStreamId: claim.audioStreamId,
      chunkSeq: claim.playedSeq, playedSampleOffset: claim.playedSamples, state,
    }
    // A failed transport cannot turn locally consumed audio into a replayable claim.
    void Promise.resolve().then(() => this.acknowledge(ack)).catch(() => {})
  }
}
