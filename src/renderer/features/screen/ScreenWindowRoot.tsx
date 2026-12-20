import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { Check, Trash2, X } from 'lucide-react'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ShortcutKeys } from '@/components/primitives/ShortcutKeys'
import { GlassBackdrop } from '@/components/primitives/GlassBackdrop'
import { notifyError } from '@/components/primitives/notify'
import { EDITOR_SHORTCUT_DEFAULTS, matchesShortcut, shortcutFromEvent } from '../../../shared/keyboard-shortcuts'
import { cn } from '@/lib/utils'
import { MAX_SCREEN_REGIONS, type ScreenRegion, type ScreenSnapshot, type ScreenTranslationBridge, type ScreenWindowBootstrap } from '../../../shared/screen-translation'
import { drawnRegion, movedRegion, resizeRegionEdge } from './region-geometry'
import { measureScreenOverlay, screenFontFamily, type OverlayLayout } from './overlay-layout'
import { ScreenToolbar } from './ScreenToolbar'
import type { GameTranslationBridge } from '../../../shared/game-translation'
import { GameOverlay } from '../game/GameOverlay'

export function ScreenWindowRoot({ api, gameApi }: { api: ScreenTranslationBridge; gameApi?: GameTranslationBridge }) {
  const query = new URLSearchParams(window.location.search)
  if (query.get('role') === 'game-overlay') return gameApi ? <GameOverlay api={gameApi} sessionId={query.get('sessionId') ?? ''} /> : null
  return <ScreenSurface api={api} />
}

function ScreenSurface({ api }: { api: ScreenTranslationBridge }) {
  const [bootstrap, setBootstrap] = useState<ScreenWindowBootstrap>()
  const [snapshot, setSnapshot] = useState<ScreenSnapshot>()
  useEffect(() => {
    let active = true
    let changed = false
    const dispose = api.onChanged(value => { changed = true; if (active) setSnapshot(value) })
    void api.windowBootstrap().then(value => { if (active) { setBootstrap(value); if (!changed) setSnapshot(value.snapshot) } })
    return () => { active = false; dispose() }
  }, [api])
  if (!bootstrap || !snapshot) return null
  if (bootstrap.role === 'editor') return <ScreenRegionEditor api={api} snapshot={snapshot} />
  if (bootstrap.role === 'toolbar') return <ScreenToolbar api={api} snapshot={snapshot} />
  if (bootstrap.role === 'regions') return <ScreenRegionHighlights regions={snapshot.config.regions} />
  return <ScreenOverlay snapshot={snapshot} />
}

export function ScreenRegionHighlights({ regions }: { regions: readonly ScreenRegion[] }) {
  return <div className="screen-region-highlights">{regions.map(region => <div key={region.id} style={{
    left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%`,
  }} />)}</div>
}

type Drag = { id: string; pointerId: number; kind: 'draw' | 'move' | 'resize'; edge?: string; start: { x: number; y: number }; original?: ScreenRegion }
export function ScreenRegionEditor({ api, snapshot }: { api: ScreenTranslationBridge; snapshot: ScreenSnapshot }) {
  const { t } = useI18n()
  const [regions, setRegions] = useState(snapshot.config.regions)
  const [selected, setSelected] = useState<string>()
  const [busy, setBusy] = useState(false)
  const drag = useRef<Drag | undefined>(undefined)
  const surface = useRef<HTMLDivElement>(null)
  const submit = (save: boolean) => {
    if (busy || save && !regions.length) return
    setBusy(true)
    void api.command(save ? { action: 'regions', regions } : { action: 'cancelEdit' }).catch(error => {
      notifyError(t(save ? 'notice.save' : 'notice.failed'), { cause: error })
      setBusy(false)
    })
  }
  const remove = () => { setRegions(previous => previous.filter(region => region.id !== selected)); setSelected(undefined) }
  const bindings = { ...EDITOR_SHORTCUT_DEFAULTS, ...snapshot.config.editorShortcuts }
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (busy || event.isComposing) return
      if (event.key === 'Enter') {
        if (event.target instanceof Element && event.target.closest('button')) return
        event.preventDefault(); submit(true)
      }
      else if (matchesShortcut(bindings.cancel, event)) { event.preventDefault(); submit(false) }
      else if (matchesShortcut(bindings.remove, event) || bindings.remove === 'Delete' && shortcutFromEvent(event) === 'Backspace') { event.preventDefault(); remove() }
      else if (selected) {
        const motion = ([['fastLeft', -0.01, 0], ['fastRight', 0.01, 0], ['fastUp', 0, -0.01], ['fastDown', 0, 0.01],
          ['left', -0.001, 0], ['right', 0.001, 0], ['up', 0, -0.001], ['down', 0, 0.001]] as const).find(([key]) => matchesShortcut(bindings[key], event))
        if (!motion) return
        event.preventDefault()
        setRegions(previous => previous.map(region => region.id === selected ? movedRegion(region, motion[1], motion[2]) : region))
      }
    }
    window.addEventListener('keydown', keydown)
    return () => { window.removeEventListener('keydown', keydown); if (drag.current && surface.current?.hasPointerCapture(drag.current.pointerId)) surface.current.releasePointerCapture(drag.current.pointerId) }
  }, [selected, busy, regions, snapshot.config.editorShortcuts])
  const point = (event: PointerEvent) => {
    const bounds = surface.current!.getBoundingClientRect()
    return { x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)), y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) }
  }
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || busy) return
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-region-id]')
    const id = element?.dataset.regionId
    const original = regions.find(region => region.id === id)
    if (!original && regions.length >= MAX_SCREEN_REGIONS) return
    const start = point(event)
    const selectedId = id ?? crypto.randomUUID()
    drag.current = { id: selectedId, pointerId: event.pointerId, edge: (event.target as HTMLElement).dataset.resize, kind: original ? (event.target as HTMLElement).dataset.resize ? 'resize' : 'move' : 'draw', start, original }
    setSelected(selectedId)
    if (!original) setRegions(previous => [...previous, drawnRegion(selectedId, start, start)])
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current
    if (!active) return
    const end = point(event)
    const next = active.kind === 'draw' ? drawnRegion(active.id, active.start, end)
      : active.kind === 'resize' ? resizeRegionEdge(active.original!, end.x - active.start.x, end.y - active.start.y, active.edge!)
        : movedRegion(active.original!, end.x - active.start.x, end.y - active.start.y)
    setRegions(previous => previous.map(region => region.id === active.id ? next : region))
  }
  const up = (event: PointerEvent<HTMLDivElement>) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); drag.current = undefined }
  return <div ref={surface} className="screen-editor" data-slot="screen-region-editor" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
    {regions.map((region, index) => <div key={region.id} data-region-id={region.id} role="button" tabIndex={0} aria-label={`${t('screen.regions')} ${index + 1}`} aria-pressed={selected === region.id}
      onFocus={() => setSelected(region.id)} className={cn('screen-editor__region', selected === region.id && 'screen-editor__region--selected')}
      style={{ left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%` }}>
      {['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(edge => <span key={edge} data-resize={edge} className="screen-editor__resize" />)}
    </div>)}
    <div className="screen-editor__toolbar nola-glass-surface" onPointerDown={event => event.stopPropagation()}>
      <GlassBackdrop />
      <div className="flex flex-wrap items-center gap-2"><Badge variant="secondary">{regions.length} / {MAX_SCREEN_REGIONS}</Badge>
        <Button variant="secondary" aria-label={t('screen.remove')} disabled={!selected || busy} onClick={remove}>
          <Trash2 data-icon="inline-start" />{t('suite.delete')}<ShortcutKeys value={bindings.remove} />
        </Button>
        <Button variant="secondary" disabled={!regions.length || busy} onClick={() => { setRegions([]); setSelected(undefined) }}>{t('screen.clear')}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => submit(false)}><X data-icon="inline-start" />{t('screen.cancel')}<ShortcutKeys value={bindings.cancel} /></Button>
        <Button disabled={!regions.length || busy} onClick={() => submit(true)}><Check data-icon="inline-start" />{t('screen.confirm')}</Button>
      </div></div>
  </div>
}

export function ScreenOverlay({ snapshot, embedded = false }: { snapshot: ScreenSnapshot; embedded?: boolean }) {
  const { config, blocks } = snapshot
  const surface = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<OverlayLayout[]>([])
  useLayoutEffect(() => {
    const node = surface.current
    const update = () => {
      const viewport = embedded && node ? { width: node.clientWidth, height: node.clientHeight }
        : { width: window.innerWidth, height: window.innerHeight }
      setLayout(measureScreenOverlay(blocks, viewport, config.fontFamily, config.targetLanguage,
        snapshot.captureRegions ?? config.regions).filter(block => !block.overflow))
    }
    update()
    if (embedded && node) {
      const observer = new ResizeObserver(update)
      observer.observe(node)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [blocks, config.fontFamily, config.targetLanguage, snapshot.captureRegions, config.regions, embedded])
  return <div ref={surface} className="screen-overlay" data-slot="screen-overlay" aria-hidden="true">
    {snapshot.status === 'running' && <>
      {layout.flatMap(block => block.patches?.map((patch, index) => <img key={`${block.id}:${index}`}
        className="screen-overlay__patch" alt="" src={patch.image} style={{
          left: `${patch.x * 100}%`, top: `${patch.y * 100}%`, width: `${patch.width * 100}%`,
          height: `${patch.height * 100}%`,
        }} />) ?? [])}
      {layout.map(block => <p key={block.id} className="screen-overlay__paragraph screen-overlay__block"
        data-fallback={!block.patches?.length || undefined} lang={config.targetLanguage} dir="auto"
        style={{ left: block.x, top: block.y, width: block.width, height: block.height,
          transform: block.angle ? `rotate(${block.angle}deg)` : undefined,
          fontFamily: screenFontFamily(config.fontFamily),
          color: block.patches?.length ? block.ink : undefined, '--screen-font-size': `${block.fontSize}px`,
        } as CSSProperties}>{block.text}</p>)}
    </>}
  </div>
}
