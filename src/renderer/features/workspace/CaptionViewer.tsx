import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDown, AudioLines, Captions, Languages, Minus, Moon, Plus, Sun } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import logo from '../../../../assets/brand/nola-logo.svg'
import '../../theme/caption-viewer.css'

const labels = {
  'zh-CN': {
    name: '简体中文', ui: '界面语言', light: '浅色模式', dark: '深色模式',
    connecting: '连接中', live: '已连接', paused: '已暂停', reconnecting: '正在重连', ended: '分享已结束',
    waiting: '等待发言…', latest: '回到最新', source: '原文', translation: '译文语言',
    decrease: '缩小字号', reset: '恢复默认字号', increase: '放大字号',
  },
  'zh-TW': {
    name: '繁體中文（台灣）', ui: '介面語言', light: '淺色模式', dark: '深色模式',
    connecting: '連線中', live: '已連線', paused: '已暫停', reconnecting: '重新連線中', ended: '分享已結束',
    waiting: '等待發言…', latest: '回到最新', source: '原文', translation: '譯文語言',
    decrease: '縮小字級', reset: '重設字級', increase: '放大字級',
  },
  'zh-HK': {
    name: '繁體中文（香港）', ui: '介面語言', light: '淺色模式', dark: '深色模式',
    connecting: '連線中', live: '已連線', paused: '已暫停', reconnecting: '正在重新連線', ended: '分享已結束',
    waiting: '等待發言…', latest: '回到最新', source: '原文', translation: '譯文語言',
    decrease: '縮小字體', reset: '重設字體大小', increase: '放大字體',
  },
  'en': {
    name: 'English', ui: 'Interface language', light: 'Light mode', dark: 'Dark mode',
    connecting: 'Connecting', live: 'Live', paused: 'Paused', reconnecting: 'Reconnecting', ended: 'Sharing ended',
    waiting: 'Waiting for speech…', latest: 'Jump to latest', source: 'Original', translation: 'Translation language',
    decrease: 'Decrease text size', reset: 'Reset text size', increase: 'Increase text size',
  },
  'ja': {
    name: '日本語', ui: '表示言語', light: 'ライトモード', dark: 'ダークモード',
    connecting: '接続中', live: '接続済み', paused: '一時停止中', reconnecting: '再接続中', ended: '共有終了',
    waiting: '発言を待っています…', latest: '最新の字幕へ', source: '原文', translation: '翻訳言語',
    decrease: '文字を小さくする', reset: '文字サイズをリセット', increase: '文字を大きくする',
  },
  'ko': {
    name: '한국어', ui: '화면 언어', light: '라이트 모드', dark: '다크 모드',
    connecting: '연결 중', live: '연결됨', paused: '일시 정지', reconnecting: '다시 연결 중', ended: '공유 종료',
    waiting: '발언을 기다리는 중…', latest: '최신 자막으로', source: '원문', translation: '번역 언어',
    decrease: '글자 작게', reset: '글자 크기 초기화', increase: '글자 크게',
  },
}
type Locale = keyof typeof labels
type Status = 'connecting' | 'live' | 'paused' | 'reconnecting' | 'ended'
type Caption = {
  id: string
  time: number
  revision: number
  source: string
  sourceLanguage?: string
  translations: Record<string, string>
}

function browserLocale(): Locale {
  const code = navigator.language
  if (code.startsWith('zh')) return /HK|MO/.test(code) ? 'zh-HK' : /TW|Hant/.test(code) ? 'zh-TW' : 'zh-CN'
  const base = code.split('-')[0]
  return base === 'ja' || base === 'ko' ? base : 'en'
}

function captionName(locale: Locale, code: string) {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code === 'zh' ? 'zh-Hans' : code === 'ns' ? 'nso' : code) || code
  } catch { return code }
}

function useCaptions() {
  const [status, setStatus] = useState<Status>('connecting')
  const [title, setTitle] = useState('')
  const [languages, setLanguages] = useState<string[]>([])
  const [hasSource, setHasSource] = useState(true)
  const [rows, setRows] = useState<Caption[]>([])
  useEffect(() => {
    const positions = new Map<string, number>()
    let stream: EventSource | undefined
    let request: AbortController | undefined
    let timer: number
    let ended = false
    function disconnect() {
      request?.abort()
      stream?.close()
      clearTimeout(timer)
    }
    function retry() {
      disconnect()
      setStatus('reconnecting')
      timer = window.setTimeout(connect, 3000)
    }
    function end() {
      ended = true
      disconnect()
      setStatus('ended')
    }
    function receive(packet: Caption) {
      const index = positions.get(packet.id)
      if (index === undefined) {
        positions.set(packet.id, positions.size)
        setRows(previous => [...previous, packet])
      } else {
        setRows(previous => {
          const row = previous[index]
          if (row.revision > packet.revision) return previous
          const next = previous.slice()
          next[index] = { ...packet, time: row.time }
          return next
        })
      }
    }
    async function connect() {
      if (ended) return
      disconnect()
      request = new AbortController()
      const { signal } = request
      timer = window.setTimeout(retry, 10000)
      try {
        const response = await fetch(location.pathname + '/info', { cache: 'no-store', signal })
        if (response.status === 404) return end()
        if (!response.ok) return retry()
        const info: { title: string; languages: string[] } = await response.json()
        if (signal.aborted) return
        document.title = info.title + ' · Nola Translator'
        setTitle(info.title)
        setHasSource(info.languages.includes('source'))
        setLanguages(info.languages.filter(code => code !== 'source'))
        stream = new EventSource(location.pathname + '/stream')
        stream.onerror = retry
        stream.onmessage = event => {
          clearTimeout(timer)
          const packet = JSON.parse(event.data)
          if (packet.end) return end()
          setStatus(packet.paused ? 'paused' : 'live')
          if (packet.translations) receive(packet)
          timer = window.setTimeout(retry, 10000)
        }
      } catch { if (!signal.aborted) retry() }
    }
    const resume = (event: PageTransitionEvent) => { if (event.persisted) void connect() }
    void connect()
    window.addEventListener('pagehide', disconnect)
    window.addEventListener('pageshow', resume)
    return () => {
      disconnect()
      window.removeEventListener('pagehide', disconnect)
      window.removeEventListener('pageshow', resume)
    }
  }, [])
  return { status, title, languages, hasSource, rows }
}

const CaptionLine = memo(function CaptionLine({ row, language }: { row: Caption; language: string }) {
  const date = new Date(row.time)
  const text = row.translations[language]
  if (!row.source && !text) return null
  return <article>
    <time dateTime={date.toISOString()}>{date.toTimeString().slice(0, 8)}</time>
    <div>
      {row.source && <p dir="auto" lang={row.sourceLanguage === 'auto' ? '' : row.sourceLanguage}>{row.source}</p>}
      {text && text !== row.source && <p dir="auto" lang={language}>{text}</p>}
    </div>
  </article>
})

function CaptionViewer() {
  const { status, title, languages, hasSource, rows } = useCaptions()
  const [locale, setLocale] = useState(browserLocale)
  const [choice, setChoice] = useState('')
  const [size, setSize] = useState(16)
  const [dark, setDark] = useState<boolean>()
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const isDark = dark ?? systemDark
  const words = labels[locale]
  const language = languages.includes(choice) ? choice : languages[0] ?? ''
  const translations = Object.fromEntries(languages.map(code => [code, captionName(locale, code)]))
  const themeLabel = isDark ? words.light : words.dark
  const panel = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ element: Element; offset: number } | null>(null)
  const [following, setFollowing] = useState(true)

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useLayoutEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.classList.toggle('dark', isDark)
  }, [locale, isDark])

  function rememberPosition() {
    const area = panel.current
    if (following || !area) return
    const top = area.getBoundingClientRect().top
    const element = Array.from(area.querySelectorAll('article')).find(item => item.getBoundingClientRect().bottom > top)
    if (element) anchor.current = { element, offset: element.getBoundingClientRect().top - top }
  }
  function trackPosition() {
    const area = panel.current
    if (area) setFollowing(area.scrollHeight - area.clientHeight - area.scrollTop < 16)
  }
  useLayoutEffect(() => {
    const area = panel.current!
    if (following) area.scrollTop = area.scrollHeight
    else if (anchor.current) {
      const { element, offset } = anchor.current
      area.scrollTop += element.getBoundingClientRect().top - area.getBoundingClientRect().top - offset
      trackPosition()
    }
    anchor.current = null
  }, [rows, size, language, following, locale, isDark])
  useEffect(() => {
    const area = panel.current!
    const observer = new ResizeObserver(() => {
      if (following) area.scrollTop = area.scrollHeight
      else trackPosition()
    })
    observer.observe(area)
    return () => observer.disconnect()
  }, [following])

  function resize(next: number) {
    rememberPosition()
    setSize(next)
  }
  return <>
    <header>
      <nav aria-label="Nola Translator">
        <div className="brand"><img src={logo} alt="" />Nola Translator</div>
        <Select items={Object.fromEntries(Object.entries(labels).map(([key, label]) => [key, label.name]))}
          value={locale} onValueChange={value => { if (value) setLocale(value as Locale) }}>
          <SelectTrigger id="ui" aria-label={words.ui}><Languages /><SelectValue /></SelectTrigger>
          <SelectContent align="end"><SelectGroup>
            {Object.entries(labels).map(([key, label]) => <SelectItem key={key} value={key}>{label.name}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>
        <Button id="theme" variant="bare" size="icon" aria-label={themeLabel} tooltip={themeLabel} onClick={() => setDark(!isDark)}>
          {isDark ? <Sun /> : <Moon />}
        </Button>
      </nav>
    </header>
    <main>
      <div className="topic">
        <div className="heading">
          <h1 dir="auto" title={title}>{title}</h1>
          <Badge role="status" variant={status === 'live' ? 'success' : 'secondary'} id="status" data-state={status}>
            <span aria-hidden="true" />{words[status]}
          </Badge>
        </div>
        <div className="reading">
          <div className="sizes">
            <Button variant="bare" size="icon-sm" id="smaller" disabled={size <= 12} aria-label={words.decrease} tooltip={words.decrease} onClick={() => resize(size - 2)}><Minus /></Button>
            <Button variant="bare" size="icon-sm" id="reset" aria-label={words.reset + ' (' + size + 'px)'} tooltip={words.reset} onClick={() => resize(16)}>{size}</Button>
            <Button variant="bare" size="icon-sm" id="larger" disabled={size >= 32} aria-label={words.increase} tooltip={words.increase} onClick={() => resize(size + 2)}><Plus /></Button>
          </div>
          {language && <Select value={language} items={translations} onValueChange={value => {
            if (value) { rememberPosition(); setChoice(value) }
          }}>
            <SelectTrigger id="language" size="sm" aria-label={words.translation}><Captions /><SelectValue /></SelectTrigger>
            <SelectContent align="end"><SelectGroup>
              {languages.map(code => <SelectItem key={code} value={code}>{translations[code]}</SelectItem>)}
            </SelectGroup></SelectContent>
          </Select>}
        </div>
      </div>
      <div id="scroll" ref={panel} onScroll={trackPosition} tabIndex={0} role="region" aria-label={!hasSource ? words.translation : language ? words.source + ' / ' + words.translation : words.source}>
        {rows.length ? <div id="lines" role="log" aria-live="polite" style={{ fontSize: size / 16 + 'rem' }}>
          {rows.map(row => <CaptionLine key={row.id} row={row} language={language} />)}
        </div> : <div id="empty"><AudioLines />{status === 'live' ? words.waiting : words[status]}</div>}
      </div>
      {!following && <Button id="latest" variant="secondary" size="sm" onClick={() => setFollowing(true)}>
        <ArrowDown data-icon="inline-start" />{words.latest}
      </Button>}
    </main>
  </>
}

createRoot(document.getElementById('root')!).render(<CaptionViewer />)
