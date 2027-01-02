import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowUp, Check, Copy, Eye, Languages, MessageCircleQuestion,
  Mic, MousePointer2, SpellCheck, TextCursorInput,
} from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { InputGroup, InputGroupAddon } from '@/components/ui/input-group'
import { Kbd } from '@/components/ui/kbd'
import { ShortcutKeys } from '@/components/primitives/ShortcutKeys'
import { usePrefersReducedMotion } from '@/theme/motion-preferences'
import { useI18n, type UiLanguage } from '@/i18n'
import { languageName, normalizeLanguage } from '../../../shared/languages'
import { voiceLabels } from '../../../shared/voice-labels'
import type { VoicePage } from './pages'
import type { Action, AssistantSettings, Binding } from '../../../shared/voice-assistant'
import { assistantLabels } from './SettingsCopy'

const phrases: Record<string, string> = {
  zh: '我们明天见。', 'zh-Hant': '我們明天見。', en: 'See you tomorrow.', ja: 'また明日。', ko: '내일 봐요.',
  fr: 'À demain.', de: 'Bis morgen.', it: 'A domani.', es: 'Hasta mañana.', ru: 'До завтра.',
  pt: 'Até amanhã.', vi: 'Hẹn gặp bạn ngày mai.', th: 'เจอกันพรุ่งนี้', id: 'Sampai besok.',
}

export function translationExample(language: UiLanguage, source: string, target: string) {
  const to = normalizeLanguage(target)
  const ui = normalizeLanguage(language)
  const fallback = ui === to ? to === 'en' ? 'zh' : 'en' : ui
  const from = source === 'auto' ? fallback : normalizeLanguage(source)
  return { spoken: phrases[from] ?? phrases[fallback], translated: phrases[to] ?? languageName(to, language) }
}

type Phase = 'ready' | 'select' | 'press' | 'listen' | 'stop' | 'process' | 'result'
const sequence: readonly [Phase, number][] = [
  ['ready', 260], ['select', 580], ['press', 360], ['listen', 2900],
  ['stop', 300], ['process', 760], ['result', 2840],
]
const wave = [20, 36, 55, 30, 78, 45, 92, 64, 35, 82, 48, 65, 30, 55, 42, 25, 15]
const segmenter = typeof Intl.Segmenter === 'undefined' ? null : new Intl.Segmenter()
const filler = { 'zh-CN': '嗯，那个，', 'zh-TW': '嗯，那個，', 'zh-HK': '嗯，那個，', en: 'Um, uh, ', ja: 'ええと、', ko: '음, 저기, ' }

function typed(text: string, duration: number) {
  const letters = segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text)
  return letters.map((letter, index) => (
    <span key={index} className="nola-caption-change" data-entering="true"
      style={{ animationDelay: `${duration * index / letters.length}ms` }}>{letter}</span>
  ))
}

function useDemoPhase(scene: string, reduced: boolean, onCycle?: () => void) {
  const [phase, setPhase] = useState<Phase>('ready')
  useEffect(() => {
    if (reduced) return
    let timer: number
    function show(index: number) {
      const [next, duration] = sequence[index]
      setPhase(next)
      timer = window.setTimeout(() => {
        if (index === sequence.length - 1 && onCycle) onCycle()
        else show((index + 1) % sequence.length)
      }, duration)
    }
    function restart() {
      window.clearTimeout(timer)
      if (!document.hidden) show(0)
    }
    restart()
    document.addEventListener('visibilitychange', restart)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', restart)
    }
  }, [scene, reduced, onCycle])
  return reduced ? 'result' : phase
}

export function SettingsDemo({ action, binding, settings, target, section = action, renderLayout, onCycle }: {
  action: Action; binding: Binding; settings: AssistantSettings; target: string; section?: VoicePage
  renderLayout?: (stage: ReactNode, steps: readonly string[], active: number) => ReactNode
  onCycle?: () => void
}) {
  const { language, t } = useI18n()
  const l = assistantLabels(language)
  const status = voiceLabels(language)
  const reduced = usePrefersReducedMotion()
  const bubble = section === 'orb'
  const gesture = section === 'gestures'
  const polish = section === 'polish'
  const clickCount = gesture && !settings.orb.shake ? settings.orb.clicks : 0
  const hold = !bubble && !gesture && binding.mode === 'hold'
  const sample = translationExample(language, settings.translate.source, target)
  const spoken = polish ? filler[language] + l.phrase
    : { edit: l.command, ask: l.question, input: l.phrase, translate: sample.spoken }[action]
  const output = polish ? l.phrase : { input: l.phrase, edit: l.polished, ask: l.answer, translate: sample.translated }[action]
  const mode = action === 'ask' ? 'insert' : action === 'edit' && settings.edit.preview ? 'preview'
    : settings.input.output
  const ResultIcon = mode === 'preview' ? Eye : mode === 'copy' ? Copy : ArrowUp
  const Icon = polish ? SpellCheck : { input: Mic, translate: Languages, edit: TextCursorInput, ask: MessageCircleQuestion }[action]
  const phase = useDemoPhase([section, action, language, binding.key, hold, spoken, output, mode, clickCount, settings.orb.direct].join('|'), reduced, onCycle)
  const result = phase === 'result'
  const processing = phase === 'process'
  const listening = phase === 'listen' || phase === 'stop'
  const pressed = phase === 'press' || (hold ? phase === 'listen' : phase === 'stop')
  const active = result ? 2 : processing || listening ? 1 : 0
  const trigger = action === 'edit' ? hold ? l.selectHold : l.selectPress : hold ? l.hold : l.press
  const final = action === 'ask' ? l.answered : mode !== 'insert' ? l[mode]
    : { input: l.insert, translate: l.translated, edit: l.replaced }[action]
  const steps = [
    bubble ? l.pressBubble : gesture ? clickCount ? l.click : l.shake : trigger,
    bubble ? l.finishBubble : gesture ? settings.orb.direct ? l.immediately : l.input : polish ? l.polish : hold ? l.release : l.stop,
    final,
  ]
  const showSpeech = listening || processing || result
  const completed = action === 'ask' ? l[action]
    : mode === 'copy' ? status.copied : mode === 'preview' ? l.preview : status.done
  const working = polish ? status.editing
    : { input: status.recognizing, edit: status.editing, translate: status.translating, ask: status.thinking }[action]
  const content = result ? reduced ? output : typed(output, action === 'ask' ? 1360 : 730) : null
  const stage = <div className="assistant-demo__stage" aria-hidden="true">
    {action === 'ask' ? (
      <article className="voice-panel assistant-demo__answer">
        <header><MessageCircleQuestion /><strong>{l.ask}</strong></header>
        <div className="voice-content">{content ?? (listening ? status.listening : processing ? status.thinking : l.question)}</div>
      </article>
    ) : (
      <InputGroup className="assistant-demo__line">
        <div className="assistant-demo__text">
          {result ? content : polish ? <><span className="assistant-demo__filler">{filler[language]}</span>{l.phrase}</>
            : action === 'edit' ? <mark>{l.source}</mark> : <span className="assistant-demo__caret" />}
        </div>
        <InputGroupAddon align="inline-end"><ResultIcon className="size-5" /></InputGroupAddon>
      </InputGroup>
    )}
    <div className="assistant-demo__speech">
      <span data-visible={showSpeech}>{showSpeech && !reduced ? typed(spoken, 2200) : spoken}</span>
    </div>
    <div className="assistant-demo__tools">
      {bubble ? (
        <span className="voice-orb button" data-pressed={phase === 'press'}
          style={{ width: settings.orb.size, height: settings.orb.size, opacity: settings.orb.opacity / 100 }}>
          <Mic className="size-1/2" />
        </span>
      ) : gesture ? (
        <span className="assistant-demo__pointer" data-click={!!clickCount} data-moving={active === 0}>
          <MousePointer2 className="size-5" style={{ animationIterationCount: clickCount || 3 }} />
          {!!clickCount && <span>× {clickCount}</span>}
        </span>
      ) : <span className="assistant-demo__keys" data-pressed={pressed}>
        {binding.key ? <ShortcutKeys value={binding.key} /> : <Kbd>{t('screen.shortcuts')}</Kbd>}
      </span>}
      <span className="voice-pill" data-visible={showSpeech || gesture && !settings.orb.direct && pressed}>
        {result ? <><Check className="size-4 text-primary" />{completed}</>
          : processing ? <><Spinner />{working}</>
          : <><Icon className="size-4 text-primary" />
            {listening && <span className="voice-wave">
              {wave.map((height, index) => <i key={index} style={{ height: `${height}%`, animationDelay: `${-index * 97}ms` }} />)}
            </span>}
            {bubble && listening && <Check className="size-4 text-primary" />}
          </>}
      </span>
    </div>
  </div>
  return (
    <section className="assistant-demo" data-phase={phase} data-reduced={reduced} aria-label={l[section]}>
      {renderLayout ? renderLayout(stage, steps, active) : <>
        {stage}
        <ol className="assistant-demo__steps type-body">
          {steps.map((label, index) => <li key={index} aria-current={active === index ? 'step' : undefined}>
            <span>{index + 1}</span>{label}
          </li>)}
        </ol>
      </>}
    </section>
  )
}
