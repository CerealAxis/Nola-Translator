import type { VideoCue } from '../../../shared/video-translation'

export type VideoDraftInput = { name: string; source?: string; target?: string; cues: VideoCue[]; origin?: string } | File

let pending: VideoDraftInput | undefined
export function openVideoDraft(input: VideoDraftInput) {
  pending = input
  window.location.hash = '/video-translation'
  window.dispatchEvent(new Event('video-draft'))
}

export function receiveDrafts(onDraft: (input: VideoDraftInput) => void) {
  const take = () => {
    if (!pending) return
    const input = pending
    pending = undefined
    onDraft(input)
  }
  window.addEventListener('video-draft', take)
  take()
  return () => window.removeEventListener('video-draft', take)
}
