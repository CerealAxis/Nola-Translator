import { createHash } from 'node:crypto'
import type { BrowserRequest } from '../shared/browser'
import { recordInput, type RecordInput } from '../shared/meeting-record'

type Part = Extract<BrowserRequest, { type: 'captionDraft' }>

// Transfer buffers are isolated by native connection. Only complete, verified drafts reach the window.
export class BrowserSubtitles {
  private readonly pending = new WeakMap<object, { id: string; parts: Buffer[]; digest: string; count: number; expires: number }>()
  private readonly seen = new Map<string, number>()

  accept(connection: object, part: Part, deliver: (value: RecordInput) => void) {
    const { transfer, index, count, digest, base64 } = part
    const now = Date.now()
    for (const [id, expiry] of this.seen) if (expiry <= now) this.seen.delete(id)
    if (this.seen.has(transfer)) return
    let state = this.pending.get(connection)
    if (index === 0 && (!state || state.id !== transfer || state.expires <= now)) {
      state = { id: transfer, parts: [], digest, count, expires: now + 60000 }
      this.pending.set(connection, state)
    }
    if (!state || state.id !== transfer || state.expires <= now || state.count !== count ||
      state.digest !== digest || index >= count || index > state.parts.length) throw new Error('invalidMessage')
    const bytes = Buffer.from(base64, 'base64')
    if (state.parts[index] && !state.parts[index].equals(bytes)) throw new Error('invalidMessage')
    state.parts[index] = bytes
    if (state.parts.length !== count) return
    this.pending.delete(connection)
    const buffer = Buffer.concat(state.parts)
    if (createHash('sha256').update(buffer).digest('hex') !== digest) throw new Error('invalidMessage')
    const draft = recordInput.parse(JSON.parse(buffer.toString('utf8')))
    if (draft.cues.some(row => row.direction || row.end > 36000000) ||
      ![draft.sourceLanguage, draft.targetLanguage].every(code => /^[a-z0-9-]+$/i.test(code))) throw new Error('invalidMessage')
    deliver(draft)
    this.seen.set(transfer, now + 120000)
  }
}
