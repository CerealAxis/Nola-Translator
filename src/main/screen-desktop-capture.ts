import { desktopCapturer, type Rectangle } from 'electron'
import type { ScreenCaptureRequest, ScreenCaptureResult } from '../shared/screen-translation'

interface Sample {
  previous: Buffer
  recognized?: Buffer
}

function similar(a: Buffer, b: Buffer | undefined, threshold: number): boolean {
  if (!b || a.length !== b.length) return false
  let changed = 0
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 54) changed++
  }
  return changed <= threshold * a.length / 4
}

export class DesktopCapture {
  private samples = new Map<string, Sample>()

  clear(): void { this.samples.clear() }

  async capture(request: ScreenCaptureRequest, sourceId: string, bounds: Rectangle, scale: number,
    signal: AbortSignal): Promise<ScreenCaptureResult> {
    const frames: ScreenCaptureResult['frames'] = []
    // Electron produces a thumbnail for every candidate window before we can select one.
    const ratio = Math.min(scale, 2560 / bounds.width, 1440 / bounds.height)
    const sources = await desktopCapturer.getSources({
      types: [request.target ? 'window' : 'screen'],
      thumbnailSize: { width: Math.max(1, Math.round(bounds.width * ratio)), height: Math.max(1, Math.round(bounds.height * ratio)) },
    })
    if (signal.aborted) return { frames }
    const image = sources.find(source => source.id === sourceId)?.thumbnail
    if (!image || image.isEmpty()) return { frames, unavailable: true }
    // Electron may preserve aspect ratio or return a smaller image than requested.
    const size = image.getSize()
    const sx = size.width / bounds.width, sy = size.height / bounds.height
    const budget = 11_000_000 / Math.max(1, request.regions.length)
    for (const region of request.regions) {
      const x = Math.min(size.width - 1, Math.max(0, Math.round((region.x - bounds.x) * sx)))
      const y = Math.min(size.height - 1, Math.max(0, Math.round((region.y - bounds.y) * sy)))
      const width = Math.min(size.width - x, Math.max(1, Math.round(region.width * sx)))
      const height = Math.min(size.height - y, Math.max(1, Math.round(region.height * sy)))
      let crop = image.crop({ x, y, width, height })
      const factor = Math.min(1, 1920 / width, 1080 / height, Math.sqrt(budget / (width * height)))
      if (factor < 1) crop = crop.resize({ width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) })
      if (request.mode === 'analysis') {
        const previous = this.samples.get(region.id)
        const bitmap = crop.resize({ width: Math.min(256, width), height: Math.min(144, height) }).toBitmap()
        const sample = { previous: bitmap, recognized: previous?.recognized }
        this.samples.set(region.id, sample)
        if (!request.manual && (!similar(bitmap, previous?.previous, 0.05) || similar(bitmap, previous?.recognized, 0.001))) continue
        sample.recognized = bitmap
      }
      frames.push({ id: region.id, image: crop.toDataURL() })
    }
    return { frames }
  }
}
