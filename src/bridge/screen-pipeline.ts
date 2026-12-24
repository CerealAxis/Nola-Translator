import type { ScreenBlurPatch, ScreenConfig, ScreenRegion, ScreenTextBlock } from '../shared/screen-translation'
import { normalizeThrownError } from '../shared/ipc-error'

const blockedTranslationCodes = new Set(['GTW-001', 'ARG-004', 'MDL-003', 'MDL-018', 'MDL-019', 'MDL-024', 'MDL-025'])
export function translationUnavailable(error: unknown): boolean {
  return blockedTranslationCodes.has(normalizeThrownError(error).supportCode ?? '')
}

export interface OcrBlock {
  text: string;
  quad: number[][];
  lineHeight?: number;
  ink?: string;
  patches?: ScreenBlurPatch[];
}
interface RegionRevision {
  action?: { reported: boolean };
  lastText: string;
  blocks: ScreenTextBlock[];
  keys: string[];
  retries: Map<number, ReturnType<typeof setTimeout>>;
}

type TranslationTask = { region: RegionRevision; index: number; attempt: number }

export class ScreenPipeline {
  private readonly regions = new Map<string, RegionRevision>()
  private readonly cache = new Map<string, string>()
  private readonly pending: TranslationTask[] = []
  private unavailableReported = false
  private readonly abort = new AbortController()
  private revision = 0
  private translating = false

  constructor(private readonly config: ScreenConfig,
    private readonly translate: (text: string, signal: AbortSignal) => Promise<string>,
    private readonly changed: () => void,
    private readonly failed: (error: unknown) => void,
    private readonly signature: (text: string) => string = () => '') {}

  blocks(): ScreenTextBlock[] {
    return [...this.regions.values()].flatMap(region => region.blocks.map(block => ({ ...block })))
  }

  update(region: ScreenRegion, input: OcrBlock[], width: number, height: number, action?: RegionRevision['action']): void {
    if (this.abort.signal.aborted) return
    const boxes = input.filter(item => /[\p{L}\p{N}]/u.test(item.text) && item.quad.length === 4).map(bounds)
      .filter(box => {
        if (this.config.captureMode !== 'cursor') return true
        const margin = Math.max(3, Math.min(8, box.min * 0.24))
        const [left, top, right, bottom] = box.edges
        return left > margin && top > margin && right < width - margin && bottom < height - margin
      })
    const vertical = boxes.reduce((ratio, box) => box.min > 0 ? ratio + Math.log(box.width / box.height) : ratio, 0) < 0
    const space = /^(?:zh|ja)(?:-|$)/i.test(this.config.sourceLanguage) ? '' : ' '
    const merged = mergeScreenLines(boxes, vertical, space)
    const text = sortLines(merged.map(bounds), vertical, space).map(line => line.text).join('\n')
    const previous = this.regions.get(region.id)
    if (!text && !previous?.blocks.length) return
    const blocks = merged.map((block, index): ScreenTextBlock => {
      const quad = block.quad.map(([x, y]) => [region.x + x / width * region.width, region.y + y / height * region.height])
      const [left, top, right, bottom] = bounds({ ...block, quad }).edges
      const angle = Math.atan2((block.quad[1][1] - block.quad[0][1]) / height * region.height,
        (block.quad[1][0] - block.quad[0][0]) / width * region.width) * 180 / Math.PI
      const patches = block.patches?.map(patch => ({ ...patch,
        x: region.x + patch.x * region.width, y: region.y + patch.y * region.height,
        width: patch.width * region.width, height: patch.height * region.height,
      }))
      return { id: `${region.id}:${index}`, regionId: region.id, revision: this.revision + 1, text: block.text,
        x: left, y: top, width: right - left, height: bottom - top, angle, quad, status: 'translating',
        lineHeight: (block.lineHeight ?? sourceLineHeight(block)) / height * region.height,
        ink: block.ink, patches }
    })
    if (previous && !action && blocks.length === previous.blocks.length && text
      && editDistanceBelow(previous.lastText, text, this.config.textChangeThreshold)
      && blocks.every((block, index) => sameRecognizedBlock(previous.blocks[index], block, this.config.textChangeThreshold))) {
      previous.lastText = text
      previous.blocks.forEach((block, i) => {
        const { x, y, width, height, angle, quad, lineHeight, patches, ink } = blocks[i]
        Object.assign(block, { x, y, width, height, angle, quad, lineHeight, patches, ink })
      })
      this.changed()
      return
    }
    this.revision++
    this.replace(region.id, text, blocks, action)
  }

  refreshRules(): void {
    for (const [id, region] of this.regions) {
      if (region.blocks.some((block, index) => this.key(block.text) !== region.keys[index])) {
        this.replace(id, region.lastText, region.blocks.map(block => ({ ...block, revision: ++this.revision })))
      }
    }
  }

  stop(): void {
    this.abort.abort()
    this.pending.length = 0
    for (const region of this.regions.values()) {
      for (const timer of region.retries.values()) clearTimeout(timer)
    }
    this.regions.clear()
  }

  private key(text: string): string {
    return JSON.stringify([this.signature(text), text])
  }

  private replace(id: string, text: string, blocks: ScreenTextBlock[], action?: RegionRevision['action']): void {
    const previous = this.regions.get(id)
    if (previous) {
      for (const timer of previous.retries.values()) clearTimeout(timer)
      for (let i = this.pending.length - 1; i >= 0; i--) {
        if (this.pending[i].region === previous) this.pending.splice(i, 1)
      }
    }
    const region: RegionRevision = { lastText: text, blocks, action,
      keys: blocks.map(block => this.key(block.text)), retries: new Map() }
    this.regions.set(id, region)
    blocks.forEach((block, index) => {
      block.translation = this.cache.get(region.keys[index])
      block.status = block.translation === undefined ? 'translating' : 'ready'
      if (block.status === 'translating') this.pending.push({ region, index, attempt: 0 })
    })
    this.changed()
    if (!this.translating) void this.drain()
  }

  private async drain(): Promise<void> {
    this.translating = true
    const { signal } = this.abort
    try {
      let task = this.pending.shift()
      while (task) {
        const { region, index, attempt } = task
        const block = region.blocks[index], key = region.keys[index]
        const isCurrent = () => !signal.aborted && this.regions.get(block.regionId) === region
        if (isCurrent()) {
          try {
            const cached = this.cache.get(key)
            // Cancelling each OCR revision can restart the local model worker.
            const result = cached ?? await this.translate(block.text, signal)
            if (cached === undefined) this.unavailableReported = false
            if (!signal.aborted && this.key(block.text) === key) {
              this.cache.set(key, result)
              if (this.cache.size > 256) {
                const earliest = this.cache.keys().next()
                if (!earliest.done) this.cache.delete(earliest.value)
              }
            }
            if (isCurrent()) {
              block.translation = result
              block.status = 'ready'
            }
          } catch (error) {
            if (isCurrent()) {
              block.status = 'error'
              const failure = normalizeThrownError(error)
              const blocked = blockedTranslationCodes.has(failure.supportCode ?? '')
              if (attempt < 3 && !blocked && failure.supportCode !== 'ERR-999' && failure.retryable) {
                const timer = setTimeout(() => {
                  region.retries.delete(index)
                  if (!isCurrent()) return
                  block.status = 'translating'
                  this.pending.push({ region, index, attempt: attempt + 1 })
                  if (!this.translating) void this.drain()
                }, 1000 * 2 ** attempt)
                region.retries.set(index, timer)
              }
              if (region.action ? !region.action.reported : blocked && !this.unavailableReported) {
                if (region.action) region.action.reported = true
                if (blocked) this.unavailableReported = true
                this.failed(error)
              }
            }
          }
          if (isCurrent()) this.changed()
        }
        task = this.pending.shift()
      }
    } finally {
      this.translating = false
    }
  }
}

function sameRecognizedBlock(previous: ScreenTextBlock, block: ScreenTextBlock, threshold: number): boolean {
  if (previous.text === block.text) return true
  const tolerance = Math.min(previous.lineHeight ?? previous.height, block.lineHeight ?? block.height) * 0.5
  const samePosition = Math.abs(previous.x - block.x) <= tolerance && Math.abs(previous.y - block.y) <= tolerance
  const numbers = (text: string) => (text.match(/\p{N}+/gu) ?? []).join(' ')
  const limit = Math.min(threshold, 1 + Math.floor(Math.min(previous.text.length, block.text.length) * 0.12))
  return samePosition && numbers(previous.text) === numbers(block.text) && editDistanceBelow(previous.text, block.text, limit)
}

// Luna compares each recognized region against its immediately preceding OCR text.
export function editDistanceBelow(left: string, right: string, limit: number): boolean {
  if (left === right) return true
  if (Math.abs(left.length - right.length) >= limit) return false
  if (Math.max(left.length, right.length) < limit) return true
  let previous = Array.from({ length: right.length + 1 }, (_, i) => Math.min(i, limit))
  let current = previous.slice()
  for (let i = 1; i <= left.length; i++) {
    const start = Math.max(1, i - limit + 1), end = Math.min(right.length, i + limit - 1)
    current[start - 1] = Math.min(i, limit)
    for (let j = start; j <= end; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + Number(left[i - 1] !== right[j - 1]))
    }
    if (end < right.length) current[end + 1] = limit
    ;[previous, current] = [current, previous]
  }
  return previous[right.length] < limit
}

function bounds(block: OcrBlock) {
  const xs = block.quad.map(point => point[0]), ys = block.quad.map(point => point[1])
  const left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys)
  const width = right - left, height = bottom - top
  return { ...block, edges: [left, top, right, bottom], width, height, min: Math.min(width, height) }
}

function sourceLineHeight({ quad: [a, b, c, d] }: OcrBlock): number {
  return (Math.hypot(d[0] - a[0], d[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1])) / 2
}

function sortLines(boxes: ReturnType<typeof bounds>[], vertical: boolean, space: string) {
  const axis = vertical ? 0 : 1
  const center = (box: ReturnType<typeof bounds>, dim: number) => (box.edges[dim] + box.edges[dim + 2]) / 2
  const remaining = new Set(boxes)
  const lines = []
  for (const box of remaining) {
    remaining.delete(box)
    const row = [box]
    const mid = center(box, axis)
    for (const other of remaining) {
      const otherMid = center(other, axis)
      if (mid > other.edges[axis] && mid < other.edges[axis + 2]
          && otherMid > box.edges[axis] && otherMid < box.edges[axis + 2]) {
        row.push(other)
        remaining.delete(other)
      }
    }
    row.sort((a, b) => center(a, 1 - axis) - center(b, 1 - axis))
    lines.push({ mid: center(row[0], axis), ...bounds({ text: row.map(item => item.text).join(space),
      quad: row.flatMap(item => item.quad) }) })
  }
  return lines.sort((a, b) => vertical ? b.mid - a.mid : a.mid - b.mid)
}

// Group neighboring OCR boxes by Luna's relative distance and preserve the first box's angle.
export function mergeScreenLines(input: OcrBlock[], vertical: boolean, space: string): OcrBlock[] {
  const groups = input.map(item => [bounds(item)])
  const distance = (a: number[], b: number[]) =>
    Math.hypot(Math.max(a[0] - b[2], b[0] - a[2], 0), Math.max(a[1] - b[3], b[1] - a[3], 0))
  const across = vertical ? 0 : 1
  const along = 1 - across
  const overlap = (a: number[], b: number[], axis: number) =>
    Math.min(a[axis + 2], b[axis + 2]) - Math.max(a[axis], b[axis])
  const size = (group: ReturnType<typeof bounds>[]) => group.reduce((sum, box) => sum + box.min, 0) / group.length
  const adjacent = (a: ReturnType<typeof bounds>, b: ReturnType<typeof bounds>, threshold: number) => {
    const lineHeight = Math.min(a.min, b.min)
    if (lineHeight <= 0 || Math.max(a.min, b.min) > lineHeight * 1.55 || distance(a.edges, b.edges) > threshold) return false
    const sameLine = overlap(a.edges, b.edges, across) > lineHeight * 0.45
    const sharedColumn = overlap(a.edges, b.edges, along) >= Math.min(a.edges[along + 2] - a.edges[along],
      b.edges[along + 2] - b.edges[along]) * 0.45
    return sameLine || sharedColumn
  }
  for (let i = 0; i < groups.length; i++) {
    for (let j = 0; j < groups.length; j++) {
      if (i === j) continue
      const threshold = 0.4 * Math.min(size(groups[i]), size(groups[j]))
      if (!groups[i].some(a => groups[j].some(b => adjacent(a, b, threshold)))) continue
      groups[i].push(...groups[j])
      groups.splice(j, 1)
      if (j < i) i--
      j = -1
    }
  }
  return groups.map(group => {
    if (group.length === 1) {
      const { text, quad, ink, patches } = group[0]
      return { text, quad, ink, patches }
    }
    const lines = sortLines(group, vertical, space)
    const text = lines.map((line, index) => {
      if (!index) return line.text
      const previous = lines[index - 1], edge = vertical ? 3 : 2
      const tolerance = vertical ? Math.min(previous.width, line.width) : Math.min(previous.height, line.height)
      return (previous.edges[edge] < line.edges[edge] - tolerance ? '\n' : space) + line.text
    }).join('')
    const [a, b] = group[0].quad
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0])
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const points = group.flatMap(item => item.quad.map(([x, y]) => [x * cos + y * sin, -x * sin + y * cos]))
    const [left, top, right, bottom] = bounds({ text, quad: points }).edges
    const quad = [[left, top], [right, top], [right, bottom], [left, bottom]]
      .map(([x, y]) => [x * cos - y * sin, x * sin + y * cos])
    return { text, quad, lineHeight: group.reduce((sum, block) => sum + sourceLineHeight(block), 0) / group.length,
      ink: group[0].ink, patches: group.flatMap(block => block.patches ?? []) }
  })
}
