import '@/index.css'
import { createRoot } from 'react-dom/client'
import { DEFAULT_SETTINGS } from '@/bridge'
import { OverlayRoot } from '@/features/overlay/OverlayRoot'
import { I18nProvider, resolveUiLanguage } from '@/i18n'
import { stores } from '@/store'
import { connectDemo } from './demoBridge'
import './overlay-preview.css'

const locale = resolveUiLanguage('auto', new URLSearchParams(location.search).get('locale') ?? 'en')
const targetLanguage = { en: 'zh', 'zh-CN': 'zh', 'zh-TW': 'zh-Hant', 'zh-HK': 'yue', ja: 'ja', ko: 'ko' }[locale]
const settings = structuredClone(DEFAULT_SETTINGS)
settings.theme = 'dark'
settings.uiLanguage = locale
settings.recognition.sourceLanguage = 'en'
settings.translation.targetLanguage = targetLanguage
connectDemo(settings, () => {})

const sessionId = 'website-overlay-preview'
stores.session.setState({ sessionId, status: 'running', segments: [], interim: null })
let revision = 0

window.addEventListener('message', (event: MessageEvent) => {
  if (event.origin !== location.origin || event.source !== window.parent) return
  const frame = event.data
  if (frame?.type !== 'nola-overlay-preview' || !Number.isSafeInteger(frame.cue)
    || typeof frame.source !== 'string' || typeof frame.translation !== 'string'
    || typeof frame.complete !== 'boolean') return

  stores.session.setState({
    interim: frame.cue < 0 ? null : {
      segmentId: `cue-${frame.cue}`,
      revision: ++revision,
      startedAtMs: frame.cue,
      sourceLanguage: 'en',
      sourceText: frame.source,
      isFinal: frame.complete,
      translations: [{
        targetLanguage,
        text: frame.translation,
        stableText: frame.complete ? frame.translation : '',
        provider: 'demo',
        state: frame.complete ? 'complete' : 'pending',
      }],
    },
  })
})

createRoot(document.getElementById('root')!).render(<I18nProvider><OverlayRoot /></I18nProvider>)
