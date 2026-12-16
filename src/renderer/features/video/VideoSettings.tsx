import { useEffect, useState, type ReactNode } from 'react'
import { AudioLines, Captions, ChevronDown, CircleHelp, Clapperboard, Languages, Mic, PanelRightClose, RotateCcw, SlidersHorizontal, Timer } from 'lucide-react'
import { useTextProcessingEnabled } from '../settings/text-processing/text-processing-preview'
import { HotwordSceneField, TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useAvailableModels } from '@/available-models'
import { TtsVoiceSelector } from '@/components/tts/TtsVoiceSelector'
import type { TtsVoiceRef } from '../../../shared/tts/voice-ref'
import { getBridge } from '@/store'
import { videoText } from './video-text'
import { ChoiceField, ChoiceLabel } from '@/components/primitives/ChoiceField'
import { liveText } from '@/i18n/live-translation'
import { ColorPicker } from '@/components/ui/color-picker'
import { TooltipHint } from '@/components/ui/tooltip'
import { captionPlacement, type VideoOptions as Options } from '../../../shared/video-translation'
import { useI18n } from '@/i18n'
import { notifyError } from '@/components/primitives/notify'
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


export function VideoSettings({ speakers, asrBinding, busy, mtBinding, value, onChange, voice, binding, target, children, collapsed, onCollapse }: {
  speakers: number[]; asrBinding: string; busy: boolean; mtBinding: string; value: Options; onChange: (value: Options) => void; voice: TtsVoiceRef; binding: string; target: string
  children: ReactNode; collapsed: boolean; onCollapse: () => void
}) {
  const { t, language } = useI18n()
  const label = videoText(language)
  const [preset, setPreset] = useState('original')
  const [custom] = useState<Partial<Options>>(() => {
    try { return JSON.parse(localStorage.getItem('video-style') ?? '{}') } catch { return {} }
  })
  const optimize = useTextProcessingEnabled('video', mtBinding)
  const models = useAvailableModels()
  const [open, setOpen] = useState<string>('asr')

  const [fonts, setFonts] = useState<string[]>([])
  useEffect(() => {
    if (open !== 'style' || fonts.length) return
    void getBridge()?.settings.listInstalledFonts?.().then(names => {
      setFonts(names.filter(name => /^[\p{L}\p{M}\p{N} ._()-]{1,128}$/u.test(name)))
    }).catch(cause => {
      setFonts(['Arial', 'Segoe UI'])
      notifyError(t('suite.actionFailed'), { cause })
    })
  }, [open, fonts.length])
  const splitModels = Object.fromEntries(models.llm.map(item => [item.binding, item.name]))
  const context = mtBinding.startsWith('structured:')
  const styles: Record<string, Partial<Options>> = {
    original: { font: defaults.font, size: defaults.size, background: defaults.background, opacity: 0,
      foreground: defaults.foreground, targetColor: undefined, targetSize: undefined, targetFont: undefined },
    contrast: { foreground: defaults.foreground, targetColor: '#FFFF00', targetSize: 28, opacity: 0 },
    large: { size: 32, targetSize: 34, targetColor: defaults.foreground, background: defaults.background, opacity: 75 },
    custom,
  }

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
    const reason = key === 'context' && !context ? t('videoTranslation.contextHint')
      : key === 'glossary' && !optimize ? label('needsOptimization') : undefined
    const hint = key === 'context' || key === 'glossary' || key === 'speaker' ? label(`${key}Hint`) : undefined
    const id = `video-${key}`
    const control = <Switch id={id} disabled={!!reason} checked={!reason && value[key]} onCheckedChange={checked => onChange({ ...value, [key]: checked })}><SwitchThumb /></Switch>
    return <div className="flex items-center justify-between gap-2">
      <ChoiceLabel id={id} label={t(`videoTranslation.${key}`)} hint={reason ?? hint} />
      {reason ? <TooltipHint content={reason}><span tabIndex={0} className="inline-flex">{control}</span></TooltipHint> : control}
    </div>
  }

  function range(key: 'x' | 'y' | 'opacity' | 'rate' | 'size' | 'volume', min: number, max: number, step: number, unit: string) {
    const label = t(`videoTranslation.${key}`)
    const axis = key === 'x' || key === 'y'
    const { x, y } = captionPlacement(value)
    const current = key === 'x' ? x : key === 'y' ? y : value[key]
    return <Field>
      <div className="flex justify-between"><FieldLabel>{label}</FieldLabel><span className="tabular-nums text-muted">{current} {unit}</span></div>
      <SliderRoot min={min} max={max} step={step} value={current}
        onValueChange={n => onChange(axis ? { ...value, position: 'custom', x, y, [key]: n } : { ...value, [key]: n })}>
        <SliderControl><SliderTrack><SliderIndicator /><SliderThumb aria-label={label} /></SliderTrack></SliderControl>
      </SliderRoot>
    </Field>
  }

  function choice(key: 'align' | 'font' | 'punct' | 'splitModel' | 'asr' | 'mt' | 'tts' | 'display' | 'position' | 'container' | 'embed', options: Record<string, string>) {
    const label = key === 'asr' || key === 'mt' || key === 'tts' ? t('videoTranslation.model') : t(`videoTranslation.${key}`)
    return <Field>
      <ChoiceLabel id={`video-${key}`} label={label} hint={key === 'asr' || key === 'mt' || key === 'tts'
        ? t(`gateway.${key}Hint`) : key === 'splitModel' ? t('gateway.llmHint') : undefined} />
      <Select value={value[key]} onValueChange={next => {
        if (next === null) return
        onChange({ ...value, [key]: next, voice: key === 'tts' ? undefined : value.voice, speakerVoices: key === 'tts' ? undefined : value.speakerVoices })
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
    return choice(key, { '': t('session.followDefault'), ...Object.fromEntries(list.map(item => [item.binding, item.name])),
      ...(key === 'mt' ? Object.fromEntries(models.llm.map(item => ['structured:' + item.binding, label('structured') + ' · ' + item.name])) : {}) })
  }

  const controls: Record<keyof typeof sections, ReactNode> = {
    asr: <>{model('asr')}
      <HotwordSceneField scene="video" model={asrBinding} disabled={busy} disabledReason={busy ? label('wait') : undefined} />
      {choice('punct', { off: t('videoTranslation.off'), rules: t('videoTranslation.rules'), llm: t('videoTranslation.llm') })}
      {value.punct === 'llm' && choice('splitModel', { '': t('session.followDefault'), ...splitModels })}
      {toggle('speaker')}</>,
    mt: <>{model('mt')}<TextProcessingSceneField scene="video" model={mtBinding} disabled={busy} disabledReason={busy ? label('wait') : undefined} />{toggle('context')}{toggle('glossary')}</>,
    tts: <>{toggle('dub')}{model('tts')}
      <Field>
        <ChoiceLabel id="video-voice" label={t('tts.voice')} hint={liveText(language, 'voiceHint')} />
        <TtsVoiceSelector id="video-voice" modelBinding={binding} targetLanguage={target} value={voice}
          onChange={voice => onChange({ ...value, voice })} />
      </Field>
      {range('rate', 0.5, 2, 0.05, '×')}
      {value.dub && speakers.map(n => <Field key={n}>
        <ChoiceLabel id={'video-voice-' + n} label={t('meeting.speaker', { number: n })} hint={liveText(language, 'voiceHint')} />
        <TtsVoiceSelector id={'video-voice-' + n} modelBinding={binding} targetLanguage={target} value={value.speakerVoices?.[n] ?? voice}
          onChange={ref => onChange({ ...value, speakerVoices: { ...value.speakerVoices, [n]: ref } })} />
        {value.speakerVoices?.[n] && <Button size="sm" variant="bare" onClick={() => {
          const next = { ...value.speakerVoices }
          delete next[n]
          onChange({ ...value, speakerVoices: next })
        }}>{t('session.followDefault')}</Button>}
      </Field>)}</>,
    sync: <>{toggle('speed')}{toggle('slow')}</>,
    audio: <>{toggle('noise')}{toggle('music')}{value.dub && value.music && <p className="type-muted text-muted">{t('videoTranslation.musicHint')}</p>}{range('volume', 0, 100, 1, '%')}</>,
    style: <>
      {choice('display', { both: t('videoTranslation.both'), source: t('videoTranslation.source'), target: t('videoTranslation.target') })}
      {value.display === 'both' && <FieldLabel className="flex justify-between">{label('order')}
        <Switch checked={value.targetFirst ?? false} onCheckedChange={targetFirst => onChange({ ...value, targetFirst })}><SwitchThumb /></Switch>
      </FieldLabel>}
      <ChoiceField id="video-preset" label={label('preset')} value={preset}
        items={(['original', 'contrast', 'large', 'custom'] as const).filter(item => item !== 'custom' || !!custom.font).map(item => ({ value: item, label: label(item) }))}
        onChange={item => { setPreset(item); onChange({ ...value, ...styles[item] }) }} />
      {choice('position', { bottom: t('videoTranslation.bottom'), top: t('videoTranslation.top'), custom: t('videoTranslation.custom') })}
      {range('x', 0, 100, 1, '%')}
      {range('y', 0, 100, 1, '%')}
      {choice('align', { left: t('videoTranslation.left'), center: t('videoTranslation.center'), right: t('videoTranslation.right') })}
      {choice('font', Object.fromEntries([defaults.font, ...fonts].map(name => [name, name])))}
      {range('size', 12, 48, 1, 'px')}
      {color('foreground')}
      {color('background')}
      {value.display === 'both' && <>
        <div className="flex items-center justify-between gap-2"><FieldLabel>{t('videoTranslation.target')} · {t('videoTranslation.foreground')}</FieldLabel>
          <ColorPicker value={value.targetColor ?? value.foreground} label={t('videoTranslation.target') + ' · ' + t('videoTranslation.foreground')}
            presets={['#FFFFFF', '#FFFF00', '#87D5FF', '#808080', '#000000']} onChange={targetColor => onChange({ ...value, targetColor })} />
        </div>
        <ChoiceField id="target-font" label={t('videoTranslation.target') + ' · ' + t('videoTranslation.font')}
          items={[...new Set([value.font, ...fonts])].map(font => ({ value: font, label: font }))}
          value={value.targetFont ?? value.font} onChange={targetFont => onChange({ ...value, targetFont })} />
        <Field><FieldLabel>{t('videoTranslation.target')} · {t('videoTranslation.size')} {value.targetSize ?? value.size} px</FieldLabel>
          <SliderRoot min={12} max={48} value={value.targetSize ?? value.size} onValueChange={targetSize => onChange({ ...value, targetSize })}>
            <SliderControl><SliderTrack><SliderIndicator /></SliderTrack><SliderThumb aria-label={t('videoTranslation.target') + ' · ' + t('videoTranslation.size')} /></SliderControl>
          </SliderRoot>
        </Field>
      </>}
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
        {busy && <TooltipHint content={label('nextJob')}><span className="inline-flex items-center" tabIndex={0}>
          <CircleHelp className="size-4 text-muted-foreground" aria-label={label('nextJob')} />
        </span></TooltipHint>}
        <Button size="icon-sm" variant="bare" aria-label={t('videoTranslation.reset')} tooltip={t('videoTranslation.reset')} onClick={() => { setPreset('original'); onChange(defaults) }}><RotateCcw /></Button>
        <Button size="icon-sm" variant="bare" aria-label={t('videoTranslation.collapseSettings')} tooltip={t('videoTranslation.collapseSettings')} onClick={onCollapse}><PanelRightClose /></Button>
      </CardAction>
    </CardHeader>
    <CardContent><Field>
      <ChoiceLabel label={t('shellUi.languageDirection')} hint={label('fileDirection')} />
      {children}
    </Field></CardContent>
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
