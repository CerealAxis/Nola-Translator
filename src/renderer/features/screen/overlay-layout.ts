import { fontFamilyCss } from '../../../shared/desktop-appearance'
import type { ScreenBlurPatch, ScreenRegion, ScreenTextBlock } from '../../../shared/screen-translation'

export function screenFontFamily(font?: string) {
  return !font || font === 'system' ? 'var(--font-ui)' : fontFamilyCss(font) + ', var(--font-ui)'
}

export interface OverlayLayout {
  id: string; x: number; y: number; width: number; height: number; angle: number
  fontSize: number; text: string; overflow: boolean; ink?: string; patches?: ScreenBlurPatch[]
}
interface Viewport { width: number; height: number }
type MeasureScreenText = (text: string, width: number, fontSize: number) => { height: number; width: number }

export function visibleScreenBlocks(blocks: ScreenTextBlock[]): ScreenTextBlock[] {
  const visible: ScreenTextBlock[] = []
  for (const block of blocks.filter(item => item.status === 'ready' && !item.hidden && item.translation)) {
    const duplicate = visible.some(other => {
      const overlap = Math.max(0, Math.min(block.x + block.width, other.x + other.width) - Math.max(block.x, other.x))
        * Math.max(0, Math.min(block.y + block.height, other.y + other.height) - Math.max(block.y, other.y))
      return block.text === other.text && overlap > Math.min(block.width * block.height, other.width * other.height) * 0.8
    })
    if (!duplicate) visible.push(block)
  }
  return visible
}

export function layoutScreenOverlay(blocks: ScreenTextBlock[], viewport: Viewport,
  measure: MeasureScreenText, regions: ScreenRegion[] = []): OverlayLayout[] {
  const { width: viewportWidth, height: viewportHeight } = viewport
  const boxes = blocks.filter(block => !block.hidden).map(block => ({
    id: block.id, left: block.x * viewportWidth, right: (block.x + block.width) * viewportWidth,
    top: block.y * viewportHeight, bottom: (block.y + block.height) * viewportHeight,
  }))
  return visibleScreenBlocks(blocks).filter(block => block.text.trim() !== block.translation!.trim()).map(block => {
    const region = regions.find(item => item.id === block.regionId)
    const left = Math.max(0, (region?.x ?? 0) * viewportWidth)
    const top = Math.max(0, (region?.y ?? 0) * viewportHeight)
    const right = Math.min(viewportWidth, region ? (region.x + region.width) * viewportWidth : viewportWidth)
    const bottom = Math.min(viewportHeight, region ? (region.y + region.height) * viewportHeight : viewportHeight)
    const text = block.translation!
    const quad = block.quad?.map(([x, y]) => [x * viewportWidth, y * viewportHeight])
    const angle = quad ? Math.atan2(quad[1][1] - quad[0][1], quad[1][0] - quad[0][0]) * 180 / Math.PI : block.angle
    const rotate = !!quad && Math.abs(angle) >= 0.6
    const edge = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])
    const x = rotate && quad ? quad[0][0] : Math.max(left, block.x * viewportWidth)
    const y = rotate && quad ? quad[0][1] : Math.max(top, block.y * viewportHeight)
    const sourceHeight = rotate && quad ? Math.min(edge(quad[0], quad[3]), edge(quad[1], quad[2])) : block.height * viewportHeight
    const lineHeight = Math.min(sourceHeight, (block.lineHeight ?? block.height) * viewportHeight)
    let width = rotate && quad ? Math.min(edge(quad[0], quad[1]), edge(quad[2], quad[3]))
      : Math.min(right, (block.x + block.width) * viewportWidth) - x
    let availableHeight = sourceHeight
    let availableWidth = width
    if (!rotate) {
      availableHeight = Math.min(bottom - y, sourceHeight + lineHeight * 0.75)
      availableWidth = Math.min(right - x, width + lineHeight)
      for (const other of boxes) {
        if (other.id === block.id) continue
        if (other.top >= y + sourceHeight - 1 && other.left < x + availableWidth && other.right > x) {
          availableHeight = Math.min(availableHeight, other.top - y)
        }
        if (other.left >= x + width - 1 && other.top < y + availableHeight && other.bottom > y) {
          availableWidth = Math.min(availableWidth, other.left - x)
        }
      }
    }
    const largest = Math.max(8, Math.min(160, Math.round(lineHeight * 0.96)))
    const smallest = Math.min(largest, 9)
    const fittedHeight = (size: number) => {
      if (width <= 0 || availableHeight <= 0) return 0
      const measured = measure(text, width, size)
      return measured.width <= Math.ceil(width) && measured.height <= availableHeight + 0.1 ? measured.height : 0
    }
    let fontSize = largest, height = fittedHeight(largest)
    if (!height) {
      fontSize = smallest
      height = fittedHeight(smallest)
      if (!height && availableWidth > width) {
        width = availableWidth
        height = fittedHeight(smallest)
      }
      let high = largest - 1
      while (height && fontSize < high) {
        const trial = Math.ceil((fontSize + high) / 2)
        const trialHeight = fittedHeight(trial)
        if (trialHeight) {
          fontSize = trial
          height = trialHeight
        } else high = trial - 1
      }
    }
    return { id: block.id, x, y, width, height, angle: rotate ? angle : 0,
      fontSize, text, overflow: height === 0, ink: block.ink, patches: block.patches }
  })
}

export function measureScreenOverlay(blocks: ScreenTextBlock[], viewport: Viewport, fontFamily: string,
  language: string, regions?: ScreenRegion[]): OverlayLayout[] {
  if (!blocks.some(block => block.status === 'ready' && block.translation)) return []
  const paragraph = document.createElement('p')
  paragraph.className = 'screen-overlay__paragraph'
  paragraph.style.fontFamily = screenFontFamily(fontFamily)
  paragraph.lang = language
  paragraph.dir = 'auto'
  paragraph.setAttribute('aria-hidden', 'true')
  Object.assign(paragraph.style, { position: 'fixed', inset: '0 auto auto 0', visibility: 'hidden', contain: 'layout style' })
  document.body.append(paragraph)
  try {
    return layoutScreenOverlay(blocks, viewport, (text, width, fontSize) => {
      if (paragraph.textContent !== text) paragraph.textContent = text
      paragraph.style.width = `${width}px`
      paragraph.style.setProperty('--screen-font-size', `${fontSize}px`)
      return { height: Math.max(paragraph.getBoundingClientRect().height, paragraph.scrollHeight), width: paragraph.scrollWidth }
    }, regions)
  } finally {
    paragraph.remove()
  }
}
