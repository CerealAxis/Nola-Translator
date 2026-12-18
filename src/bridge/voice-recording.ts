import { pcmWavData } from '../renderer/features/workbench/audio-attachment'

/** A release while WebView is still asking for microphone access must not leave a live stream. */
export class AssistantRecording {
  private recording?: MediaRecorder
  private ended = false
  private meter?: AudioContext
  private interval?: ReturnType<typeof setInterval>
  private limit?: ReturnType<typeof setTimeout>
  private stream?: MediaStream

  stop() {
    this.ended = true
    clearInterval(this.interval)
    clearTimeout(this.limit)
    if (this.recording?.state === 'recording') this.recording.stop()
    this.stream?.getTracks().forEach(track => track.stop())
    if (this.meter && this.meter.state !== 'closed') void this.meter.close().catch(console.error)
    this.meter = undefined
  }

  async record(device: string, signal: AbortSignal, ready: () => void, meter: (values: number[]) => void) {
    signal.throwIfAborted()
    const stop = () => this.stop()
    signal.addEventListener('abort', stop, { once: true })
    try {
      const stream = this.stream = await navigator.mediaDevices.getUserMedia({
        audio: device ? { deviceId: { exact: device } } : true,
      })
      signal.throwIfAborted()
      if (this.ended) return
      const recording = this.recording = new MediaRecorder(stream)
      const chunks: Blob[] = []
      const stopped = new Promise<void>((resolve, reject) => {
        recording.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
        recording.onstop = () => resolve()
        recording.onerror = () => reject(new Error('microphone'))
      })
      const context = this.meter = new AudioContext()
      const analyser = context.createAnalyser()
      analyser.fftSize = 256
      context.createMediaStreamSource(stream).connect(analyser)
      void context.resume().catch(console.error)
      const data = new Uint8Array(analyser.fftSize)
      const levels = Array<number>(17).fill(0)
      this.interval = setInterval(() => {
        analyser.getByteTimeDomainData(data)
        let energy = 0
        for (const sample of data) energy += (sample - 128) ** 2
        levels.shift()
        levels.push(Math.min(1, Math.sqrt(energy / data.length) / 26))
        meter([...levels])
      }, 64)
      this.limit = setTimeout(stop, 120000)
      const start = performance.now()
      recording.start()
      ready()
      await stopped
      signal.throwIfAborted()
      if (performance.now() - start < 180 || !chunks.length) return
      return await pcmWavData(new Blob(chunks, { type: recording.mimeType }), signal)
    } finally {
      signal.removeEventListener('abort', stop)
      this.stop()
    }
  }
}
