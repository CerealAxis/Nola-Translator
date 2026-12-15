import { useEffect, useState, type ReactNode } from 'react'
import { AudioLines, Captions, ChevronDown, Clapperboard, Languages, Mic, PanelRightClose, RotateCcw, SlidersHorizontal, Timer } from 'lucide-react'
import { useTextProcessingEnabled } from '../settings/text-processing/text-processing-preview'
import { HotwordSceneField, TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useAvailableModels } from '@/available-models'
import { TtsVoiceSelector } from '@/components/tts/TtsVoiceSelector'
import type { TtsVoiceRef } from '../../../shared/tts/voice-ref'
import { getBridge } from '@/store'
import { ColorPicker } from '@/components/ui/color-picker'
import { TooltipHint } from '@/components/ui/tooltip'
import { supportsVideoContext, type VideoOptions as Options } from '../../../shared/video-translation'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SliderControl, SliderIndicator, SliderRoot, SliderThumb, SliderTrack } from '@/components/ui/slider'
import { Switch, SwitchThumb } from '@/components/ui/switch'

export const defaults: Options = {
  asr: '', mt: '', tts: '', speaker: true, punct: 'rules', splitModel: '', glossary: true, context: true,
  dub: false, rate: 1, speed: true, slow: false, noise: false, music: true, volume: 100,
  font: 'Microsoft YaHei', foreground: '#FFFFFF', background: '#202020', opacity: 0,
  display: 'both', position: 'bottom', align: 'center', x: 50, y: 80, size: 24, container: 'MP4', embed: 'hard',
}

const sections = { asr: AudioLines, mt: Languages, tts: Mic, sync: Timer, audio: SlidersHorizontal, style: Captions, output: Clapperboard }


export function VideoSettings({ asrBinding, busy, mtBinding, value, onChange, voice, binding, target, children, collapsed, onCollapse }: {
  asrBinding: string; busy: boolean; mtBinding: string; value: Options; onChange: (value: Options) => void; voice: TtsVoiceRef; binding: string; target: string
  children: ReactNode; collapsed: boolean; onCollapse: () => void
}) {
  const { t } = useI18n()
  const optimize = useTextProcessingEnabled('video', mtBinding)
  const models = useAvailableModels()
  const [open, setOpen] = useState<string>('asr')

  const [fonts, setFonts] = useState<string[]>([])
  useEffect(() => {
    if (open !== 'style' || fonts.length) return
    void getBridge()?.settings.listInstalledFonts?.().then(names => {
      setFonts(names.filter(name => /^[\p{L}\p{M}\p{N} ._()-]{1,128}$/u.test(name)))
    }).catch(() => setFonts(['Arial', 'Segoe UI']))
  }, [open, fonts.length])
  const splitModels = Object.fromEntries(models.llm.map(item => [item.binding, item.name]))
  const context = supportsVideoContext(mtBinding)

  function color(key: 'foreground' | 'background') {
    const label = t(`videoTranslation.${key}`)
    return <div className="flex items-center justify-between gap-2"><FieldLabel>{label}</FieldLabel>
      <ColorPicker label={label} value={value[key]} presets={['#FFFFFF', '#FFFF00', '#87D5FF', '#808080', '#202020', '#000000']}
        opacity={key === 'background' ? { value: value.opacity, control: <>
          {range('opacity', 0, 100, 1, '%')}
          <Button variant="secondary" size="sm" onClick={() => onChange({ ...value, opacity: 0 })}>{t('videoTranslation.transparent')}</Button>
        </> } : undefined}
        onChange={next => onChange({ ...value, [key]: next, ...(key === 'background' && !value.opacity && { opacity: 65 }) })} />
    </div>
  }

  function toggle(key: 'speaker' | 'glossary' | 'context' | 'dub' | 'speed' | 'slow' | 'noise' | 'music') {
    const disabled = (key === 'context' && !context) || (key === 'glossary' && !optimize)
    const field = <FieldLabel className="flex items-center justify-between gap-2">
      {t(`videoTranslation.${key}`)}
      <Switch disabled={disabled} checked={!disabled && value[key]} onCheckedChange={checked => onChange({ ...value, [key]: checked })}><SwitchThumb /></Switch>
    </FieldLabel>
    return disabled ? <TooltipHint content={t('videoTranslation.contextHint')}><div tabIndex={0}>{field}</div></TooltipHint> : field
  }

  function range(key: 'x' | 'y' | 'opacity' | 'rate' | 'size' | 'volume', min: number, max: number, step: number, unit: string) {
    const label = t(`videoTranslation.${key}`)
    return <Field>
      <div className="flex justify-between"><FieldLabel>{label}</FieldLabel><span className="tabular-nums text-muted">{value[key]} {unit}</span></div>
      <SliderRoot min={min} max={max} step={step} value={value[key]} onValueChange={n => onChange({ ...value, [key]: n })}>
        <SliderControl><SliderTrack><SliderIndicator /><SliderThumb aria-label={label} /></SliderTrack></SliderControl>
      </SliderRoot>
    </Field>
  }

  function choice(key: 'align' | 'font' | 'punct' | 'splitModel' | 'asr' | 'mt' | 'tts' | 'display' | 'position' | 'container' | 'embed', options: Record<string, string>) {
    const label = key === 'asr' || key === 'mt' || key === 'tts' ? t('videoTranslation.model') : t(`videoTranslation.${key}`)
    return <Field>
      <FieldLabel htmlFor={`video-${key}`}>{label}</FieldLabel>
      <Select value={value[key]} onValueChange={next => {
        if (next === null) return
        onChange({ ...value, [key]: next, voice: key === 'tts' ? undefined : value.voice })
      }}>
        <SelectTrigger id={`video-${key}`}><SelectValue>{options[value[key]]}</SelectValue></SelectTrigger>
        <SelectContent><SelectGroup>
          {Object.entries(options).map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
        </SelectGroup></SelectContent>
      </Select>
    </Field>
  }

  function model(key: 'asr' | 'mt' | 'tts') {
    const list = models[key].filter(item => item.binding !== 'cloud:recognition')
    return choice(key, { '': t('session.followDefault'), ...Object.fromEntries(list.map(item => [item.binding, item.name])) })
  }

  const controls: Record<keyof typeof sections, ReactNode> = {
    asr: <>{model('asr')}
      <HotwordSceneField scene="video" model={asrBinding} disabled={busy} />
      {choice('punct', { off: t('videoTranslation.off'), rules: t('videoTranslation.rules'), llm: t('videoTranslation.llm') })}
      {value.punct === 'llm' && choice('splitModel', { '': t('session.followDefault'), ...splitModels })}
      {toggle('speaker')}</>,
    mt: <>{model('mt')}<TextProcessingSceneField scene="video" model={mtBinding} disabled={busy} />{toggle('context')}{toggle('glossary')}</>,
    tts: <>{toggle('dub')}{model('tts')}
      <Field>
        <FieldLabel htmlFor="video-voice">{t('tts.voice')}</FieldLabel>
        <TtsVoiceSelector id="video-voice" modelBinding={binding} targetLanguage={target} value={voice}
          onChange={voice => onChange({ ...value, voice })} />
      </Field>
      {range('rate', 0.5, 2, 0.05, '×')}</>,
    sync: <>{toggle('speed')}{toggle('slow')}</>,
    audio: <>{toggle('noise')}{toggle('music')}{value.dub && value.music && <p className="type-muted text-muted">{t('videoTranslation.musicHint')}</p>}{range('volume', 0, 100, 1, '%')}</>,
    style: <>
      {choice('display', { both: t('videoTranslation.both'), source: t('videoTranslation.source'), target: t('videoTranslation.target') })}
      {choice('position', { bottom: t('videoTranslation.bottom'), top: t('videoTranslation.top'), custom: t('videoTranslation.custom') })}
      {value.position === 'custom' && <>{range('x', 0, 100, 1, '%')}{range('y', 0, 100, 1, '%')}</>}
      {choice('align', { left: t('videoTranslation.left'), center: t('videoTranslation.center'), right: t('videoTranslation.right') })}
      {choice('font', Object.fromEntries([defaults.font, ...fonts].map(name => [name, name])))}
      {range('size', 12, 48, 1, 'px')}
      {color('foreground')}
      {color('background')}
      {value.embed === 'soft' && <p className="type-muted text-muted">{t('videoTranslation.softHint')}</p>}
    </>,
    output: <>
      {choice('container', { MP4: 'MP4', MKV: 'MKV', MOV: 'MOV' })}
      {choice('embed', { hard: t('videoTranslation.hard'), soft: t('videoTranslation.soft'), none: t('videoTranslation.none') })}
    </>,
  }

  return <Card className="video-settings" inert={collapsed} id="video-settings">
    <CardHeader>
      <CardTitle compact>{t('videoTranslation.settings')}</CardTitle>
      <CardAction className="flex gap-1">
        <Button size="icon-sm" variant="bare" aria-label={t('videoTranslation.reset')} tooltip={t('videoTranslation.reset')} onClick={() => onChange(defaults)}><RotateCcw /></Button>
        <Button size="icon-sm" variant="bare" aria-label={t('videoTranslation.collapseSettings')} tooltip={t('videoTranslation.collapseSettings')} onClick={onCollapse}><PanelRightClose /></Button>
      </CardAction>
    </CardHeader>
    <CardContent>{children}</CardContent>
    <CardContent>
      {(Object.keys(sections) as Array<keyof typeof sections>).map(key => {
        const Icon = sections[key]
        return <Collapsible key={key} open={open === key} onOpenChange={expanded => setOpen(expanded ? key : '')}>
          <CollapsibleTrigger className="video-section">
            <Icon className="size-4" />{t(`videoTranslation.${key}`)}
            <ChevronDown className="ms-auto size-4 text-muted" />
          </CollapsibleTrigger>
          <CollapsibleContent><FieldGroup>{controls[key]}</FieldGroup></CollapsibleContent>
        </Collapsible>
      })}
    </CardContent>
  </Card>
}
