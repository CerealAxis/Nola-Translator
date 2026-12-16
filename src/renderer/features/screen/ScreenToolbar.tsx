import { useLayoutEffect, useRef, useState } from 'react'
import { GripVertical, Pause, Play, ScanText, Settings2, Square, X } from 'lucide-react'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { notifyOverlayError, notifyOverlaySuccess } from '@/components/primitives/notify'
import { GlassBackdrop } from '@/components/primitives/GlassBackdrop'
import type { ScreenCommand, ScreenConfig, ScreenSnapshot, ScreenSource, ScreenTranslationBridge } from '../../../shared/screen-translation'
import { TooltipHint } from '@/components/ui/tooltip'
import { pageText } from '../game/demo/page-copy'

export function gameTargetHint(language: ReturnType<typeof useI18n>['language']) {
  return {
    'zh-CN': '游戏翻译正在使用此窗口，请在游戏翻译中切换目标。',
    'zh-TW': '遊戲翻譯正在使用此視窗，請在遊戲翻譯中切換目標。',
    'zh-HK': '遊戲翻譯正在使用此視窗，請在遊戲翻譯中切換目標。',
    en: 'Game translation is using this window. Change the target in Game translation.',
    ja: 'ゲーム翻訳がこのウィンドウを使用中です。ゲーム翻訳で対象を変更してください。',
    ko: '게임 번역에서 이 창을 사용 중입니다. 게임 번역에서 대상을 변경하세요.',
  }[language]
}

export function ScreenToolbar({ api, snapshot }: { api: ScreenTranslationBridge; snapshot: ScreenSnapshot }) {
  const { t, language } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [sources, setSources] = useState<ScreenSource[]>([])
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const surface = useRef<HTMLElement>(null)
  const lastSize = useRef('')
  const { config, status } = snapshot
  const [choosingWindow, setChoosingWindow] = useState(false)
  const captureMode = choosingWindow ? 'window' : config.captureMode
  const windowId = config.captureMode === 'window' ? config.sourceId : ''
  const locked = busy || status === 'editing' || status === 'starting'
  const paused = status === 'paused'
  const reading = status === 'running' || status === 'waiting'
  useLayoutEffect(() => {
    const element = surface.current
    if (!element) return
    const resize = () => {
      const { width, height } = element.getBoundingClientRect()
      if (!width || !height) return
      const size = { width: Math.ceil(width), height: Math.ceil(height) }
      const key = `${size.width}:${size.height}`
      if (key === lastSize.current) return
      lastSize.current = key
      void api.command({ action: 'toolbarSize', ...size }).catch(() => {})
    }
    resize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    return () => observer.disconnect()
  }, [api, expanded, config.captureMode, sources, paused, reading, t])
  const acknowledge = (action: ScreenCommand['action'], result: ScreenSnapshot) => {
    if (result.error) return
    if (action === 'pause' && result.status === 'paused') notifyOverlaySuccess(pageText(language, 'paused'))
    else if ((result.status === 'running' || result.status === 'waiting') && (action === 'start' || action === 'resume')) {
      notifyOverlaySuccess(pageText(language, action === 'start' ? 'translationStarted' : 'translationResumed'))
    }
  }
  const run = async (command: ScreenCommand) => {
    if (pending.current) return
    pending.current = true; setBusy(true)
    try { acknowledge(command.action, await api.command(command)) }
    catch (error) { notifyOverlayError(t(command.action === 'pause' ? 'notice.pause' : command.action === 'resume' ? 'notice.resume' : 'notice.failed'), { cause: error }) }
    finally { pending.current = false; setBusy(false) }
  }
  const configure = async (captureMode: ScreenConfig['captureMode'], id?: string) => {
    if (pending.current) return
    if (captureMode === 'window' && !id) { setChoosingWindow(true); return }
    const source = sources.find(item => item.id === id)
    await run({ action: 'configure', config: { ...config, captureMode, sourceId: source?.id ?? '', sourceName: source?.name ?? '' } })
    setChoosingWindow(false)
  }
  const toggleSettings = async () => {
    const next = !expanded
    setExpanded(next)
    if (!next) setChoosingWindow(false)
    try {
      if (next) setSources((await api.sources()).filter(source => source.kind === 'window'))
    } catch (error) { notifyOverlayError(t('notice.windows'), { cause: error }) }
  }
  return <section ref={surface} className="screen-toolbar nola-glass-surface" aria-label={t('suite.toolbar')}>
    <GlassBackdrop refract={false} />
    <div className="screen-toolbar__main">
      <TooltipHint content={t(`screen.states.${status}`)}><span className="screen-toolbar__drag" aria-label={t(`screen.states.${status}`)}><GripVertical /></span></TooltipHint>
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void toggleSettings()}>{t(`suite.${config.captureMode}`)}</Button>
      <Button variant="secondary" size="sm" tooltip={t('suite.readOnce')} disabled={busy || status === 'editing' || status === 'starting'} onClick={() => void run({ action: 'readOnce' })}><ScanText data-icon="inline-start" />{t('suite.readOnceAction')}</Button>
      <Button variant="secondary" size="sm" tooltip={t(paused || !reading ? 'suite.resume' : 'suite.pause')} disabled={busy || status === 'editing'} onClick={() => void run({ action: paused ? 'resume' : reading ? 'pause' : 'start' })}>{paused || !reading ? <Play data-icon="inline-start" /> : <Pause data-icon="inline-start" />}{t(paused || !reading ? 'suite.resumeAction' : 'suite.pauseAction')}</Button>
      <Button variant="danger" size="sm" onClick={() => void api.command({ action: 'stop' }).catch(error => notifyOverlayError(t('notice.stop'), { cause: error }))}><Square data-icon="inline-start" />{t('screen.stop')}</Button>
      <Button variant="secondary" size="icon-sm" aria-label={t('suite.display')} tooltip={t('suite.display')} aria-expanded={expanded} onClick={() => void toggleSettings()}><Settings2 /></Button>
      <Button variant="secondary" size="icon-sm" aria-label={t('suite.hideToolbar')} tooltip={t('suite.hideToolbar')} onClick={() => void run({ action: 'hideToolbar' })}><X /></Button>
    </div>
    {expanded && <div className="screen-toolbar__settings">
      <Field><FieldLabel htmlFor="toolbar-capture-mode">{t('suite.captureMode')}</FieldLabel>
        <Select value={captureMode} disabled={locked || !!snapshot.gameId} onValueChange={value => { if (value) void configure(value as ScreenConfig['captureMode']) }}>
          <SelectTrigger id="toolbar-capture-mode"><SelectValue>{t(`suite.${captureMode}`)}</SelectValue></SelectTrigger>
          <SelectContent><SelectGroup>{(['cursor', 'regions', 'window'] as const).map(mode => <SelectItem value={mode} key={mode}>{t(`suite.${mode}`)}</SelectItem>)}</SelectGroup></SelectContent>
        </Select>
      </Field>
      {snapshot.gameId && <span className="type-muted">{gameTargetHint(language)}</span>}
      {captureMode === 'window' && <Field><FieldLabel htmlFor="toolbar-target-window">{t('suite.selectWindow')}</FieldLabel>
        <Select value={windowId || null} disabled={locked || !!snapshot.gameId || !sources.length} onValueChange={value => { if (value) void configure('window', value) }}>
          <SelectTrigger id="toolbar-target-window"><SelectValue placeholder={t('suite.selectWindow')}>{sources.find(source => source.id === windowId)?.name}</SelectValue></SelectTrigger>
          <SelectContent><SelectGroup>{sources.map(source => <SelectItem value={source.id} key={source.id}>{source.name}</SelectItem>)}</SelectGroup></SelectContent>
        </Select>{!sources.length && <span>{t('suite.noWindows')}</span>}
      </Field>}
      {captureMode !== 'cursor' && <Button variant="secondary" size="sm" disabled={locked || captureMode === 'window' && !windowId} onClick={() => void run({ action: 'edit' })}>{t('screen.edit')}</Button>}
      <Field className="screen-toolbar__switch"><FieldLabel htmlFor="toolbar-overlay">{t('suite.overlayVisible')}</FieldLabel><Switch id="toolbar-overlay" checked={snapshot.overlayVisible !== false} disabled={busy} onCheckedChange={() => void run({ action: 'toggleOverlay' })}><SwitchThumb /></Switch></Field>
    </div>}
  </section>
}
