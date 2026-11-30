<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{ snow: boolean }>()
const canvas = ref<HTMLCanvasElement>()
let effects: ReturnType<typeof startEffects> | undefined

function startEffects(layer: HTMLCanvasElement, ctx: CanvasRenderingContext2D, initialSnow: boolean) {
  const staticEffects = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)')
  const colors = ['#f03372', '#2ac685', '#638bff', '#f5cb57', '#aa63ec']
  const snowDuration = 15_000
  const bursts: { x: number; y: number; time: number; phase: number }[] = []
  const flakes: { x: number; y: number; size: number; speed: number; phase: number }[] = []
  const orbits = Array.from({ length: 18 }, (_, index) => ({
    angle: index * 2.4,
    radius: 23 + Math.random() * 38,
    speed: (0.6 + Math.random() * 1.9) * (index % 2 ? -1 : 1),
    size: 1 + Math.random() * 2,
    color: colors[index % colors.length],
  }))
  const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, seenAt: -Infinity }
  let frame = 0
  let snowEnabled = initialSnow
  let snowStarted = -Infinity
  let previous = performance.now()
  let width = 0
  let height = 0

  function resize() {
    if (staticEffects.matches) return
    width = window.innerWidth
    height = window.innerHeight
    const density = Math.min(window.devicePixelRatio, 2)
    layer.width = Math.round(width * density)
    layer.height = Math.round(height * density)
    ctx.setTransform(density, 0, 0, density, 0, 0)
  }

  function seedSnow() {
    const count = Math.min(104, Math.round(width / 13))
    for (let index = 0; index < count; index++) {
      flakes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        size: 0.7 + Math.random() * 2.7,
        speed: 24 + Math.random() * 54,
        phase: Math.random() * Math.PI * 2,
      })
    }
  }

  function draw(time: number) {
    frame = 0
    const elapsed = time - snowStarted
    const step = Math.max(0, Math.min((time - previous) / 1000, 0.05))
    previous = time
    ctx.clearRect(0, 0, width, height)

    if (elapsed < snowDuration) {
      const dark = document.documentElement.classList.contains('dark')
      const fade = Math.min(1, (snowDuration - elapsed) / 2300)
      ctx.fillStyle = dark ? '#fff' : '#786ecc'
      for (const flake of flakes) {
        flake.y += flake.speed * step
        if (flake.y > height + flake.size) flake.y = -flake.size
        const angle = elapsed / 720 + flake.phase
        ctx.globalAlpha = fade * (dark ? 0.38 + flake.size * 0.12 : 0.14 + flake.size * 0.09)
        ctx.beginPath()
        ctx.ellipse(flake.x + Math.sin(angle) * 15, flake.y, flake.size, flake.size * 0.48, angle, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const pointerFade = Math.max(0, 1 - (time - pointer.seenAt) / 1100)
    if (pointerFade > 0) {
      const easing = 1 - Math.exp(-step * 12)
      pointer.x += (pointer.targetX - pointer.x) * easing
      pointer.y += (pointer.targetY - pointer.y) * easing
      for (const orbit of orbits) {
        const angle = orbit.angle + time / 1000 * orbit.speed
        ctx.fillStyle = orbit.color
        for (let tail = 2; tail >= 0; tail--) {
          const trailAngle = angle - tail * 0.09 * Math.sign(orbit.speed)
          ctx.globalAlpha = pointerFade * (0.9 - tail * 0.27)
          ctx.beginPath()
          ctx.arc(pointer.x + Math.cos(trailAngle) * orbit.radius,
            pointer.y + Math.sin(trailAngle) * orbit.radius, orbit.size * (1 - tail * 0.18), 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    while (bursts.length && time - bursts[0].time >= 850) bursts.shift()
    for (const burst of bursts) {
      const progress = (time - burst.time) / 850
      const expansion = 1 - (1 - progress) ** 2
      ctx.globalAlpha = (1 - progress) * 0.75
      ctx.strokeStyle = colors[2]
      ctx.lineWidth = 2 * (1 - progress)
      ctx.beginPath()
      ctx.arc(burst.x, burst.y, 8 + 54 * expansion, 0, Math.PI * 2)
      ctx.stroke()

      for (let index = 0; index < 20; index++) {
        const angle = burst.phase + index * 2.4
        const distance = 10 + (35 + index % 7 * 9) * expansion
        ctx.fillStyle = colors[index % colors.length]
        ctx.beginPath()
        ctx.arc(burst.x + Math.cos(angle) * distance,
          burst.y + Math.sin(angle) * distance, (2 + index % 4) * (1 - progress), 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.globalAlpha = 1

    if (elapsed < snowDuration || pointerFade > 0 || bursts.length) requestDraw()
  }

  function requestDraw() {
    if (!frame && !staticEffects.matches) frame = requestAnimationFrame(draw)
  }

  function move(event: PointerEvent) {
    if (staticEffects.matches || event.pointerType !== 'mouse') return
    const time = performance.now()
    if (time - pointer.seenAt > 1100) {
      pointer.x = event.clientX
      pointer.y = event.clientY
    }
    pointer.targetX = event.clientX
    pointer.targetY = event.clientY
    pointer.seenAt = time
    requestDraw()
  }

  function burst(event: PointerEvent) {
    if (staticEffects.matches || !event.isPrimary || event.button !== 0) return
    const phase = Math.random() * Math.PI * 2
    bursts.push({ x: event.clientX, y: event.clientY, time: performance.now(), phase })
    if (bursts.length > 8) bursts.shift()
    requestDraw()
  }

  function setSnow(enabled: boolean) {
    snowEnabled = enabled
    snowStarted = enabled ? performance.now() : -Infinity
    flakes.length = 0
    if (enabled && !staticEffects.matches) seedSnow()
    requestDraw()
  }

  function syncMotion() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    layer.hidden = staticEffects.matches
    flakes.length = 0
    bursts.length = 0
    pointer.seenAt = -Infinity
    if (staticEffects.matches) return
    previous = performance.now()
    resize()
    setSnow(snowEnabled)
  }

  syncMotion()
  window.addEventListener('resize', resize, { passive: true })
  window.addEventListener('pointermove', move, { passive: true })
  window.addEventListener('pointerdown', burst, { passive: true })
  staticEffects.addEventListener('change', syncMotion)
  function destroy() {
    cancelAnimationFrame(frame)
    staticEffects.removeEventListener('change', syncMotion)
    window.removeEventListener('resize', resize)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerdown', burst)
  }

  return { setSnow, destroy }
}

onMounted(() => {
  const layer = canvas.value
  const context = layer?.getContext('2d')
  if (layer && context) effects = startEffects(layer, context, props.snow)
})

watch(() => props.snow, snow => effects?.setSnow(snow))
onUnmounted(() => effects?.destroy())
</script>

<template>
  <canvas ref="canvas" class="nola-site-effects" aria-hidden="true" />
</template>

<style scoped>
.nola-site-effects {
  position: fixed;
  z-index: var(--z-overlay, 60);
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
