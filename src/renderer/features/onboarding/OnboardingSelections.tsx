import { EmptyState } from '@/components/ui/empty'
import { useMemo, useRef, useState } from 'react'
import { Clapperboard, FileAudio, FileText, FolderOpen, Mic, MessageSquareText, SearchX, AudioLines, BookOpen, Check, ChevronDown, ChevronUp, Gamepad2, Headphones, MessagesSquare, ScanText, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useI18n } from '@/i18n'
import { Card } from '@/components/ui/card'
import { FieldLabel } from '@/components/ui/field'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { LANGUAGE_CODES, languageName } from '../../../shared/languages'
import { MODES, ONBOARDING_FEATURES, type OnboardingFeature, type SetupMode } from './onboarding.store'

export const features = {
  'voice-input': { title: 'workbench.voiceInput', Icon: Mic },
  'voice-assistant': { title: 'nav.assistant', Icon: MessageSquareText },
  video: { title: 'suite.videoTitle', Icon: Clapperboard },
  recording: { title: 'recording.title', Icon: FileAudio },
  document: { title: 'documents.title', Icon: FileText },
  'game-offline': { title: 'onboarding.gameOffline', Icon: FolderOpen },
  'realtime-video': { title: 'nav.workspace', Icon: AudioLines },
  bidirectional: { title: 'meeting.navTitle', Icon: Headphones },
  game: { title: 'onboarding.gameLive', Icon: Gamepad2 },
  screen: { title: 'screen.title', Icon: ScanText },
  manga: { title: 'suite.comicTitle', Icon: BookOpen },
  assistant: { title: 'workbench.title', Icon: MessagesSquare },
} as const
const commonLanguages = ['zh', 'en', 'ja', 'ko', 'zh-Hant', 'fr', 'de', 'es', 'ru', 'pt']
const orderedLanguages = [...new Set([...commonLanguages, ...LANGUAGE_CODES])]

function languageEndonym(code: string): string {
  if (code === 'zh') return '简体中文'
  if (code === 'zh-Hant') return '繁體中文'
  try {
    return new Intl.DisplayNames([code], { type: 'language', fallback: 'none' }).of(code) ?? languageName(code, 'en')
  } catch {
    return languageName(code, 'en')
  }
}

function searchText(text: string) {
  return text.normalize('NFKC').toLowerCase()
}

export function featureHint(feature: OnboardingFeature) {
  return feature === 'game' ? 'suite.gamePageDescription' : feature === 'game-offline'
    ? 'suite.gameOfflinePageDescription' : `onboarding.featureHint.${feature}` as const
}

export function FeatureSelection({ selected, toggle }: { selected: OnboardingFeature[]; toggle: (feature: OnboardingFeature) => void }) {
  const { t } = useI18n()
  return <div className="nola-onboarding__options" role="group" aria-labelledby="nola-onboarding-heading">
    {ONBOARDING_FEATURES.map(feature => {
      const { title, Icon } = features[feature]
      return <Card key={feature} className="nola-choice">
        <FieldLabel htmlFor={feature} className="nola-choice__label">
          <span className="nola-choice__top">
            <Icon aria-hidden="true" />
            <span className="type-body font-semibold grow">{t(title)}</span>
            <Checkbox id={feature} checked={selected.includes(feature)} onCheckedChange={() => toggle(feature)} />
          </span>
          <span className="type-muted font-normal">{t(featureHint(feature))}</span>
        </FieldLabel>
      </Card>
    })}
  </div>
}

export function ModeSelection({ mode, recommended, reasons, select }: {
  mode?: SetupMode
  recommended?: SetupMode
  reasons: Partial<Record<SetupMode, string>>
  select: (mode: SetupMode) => void
}) {
  const { t } = useI18n()
  return <ToggleGroup className="nola-onboarding__modes" aria-labelledby="nola-onboarding-heading"
    value={mode ? [mode] : []} onValueChange={values => { if (values[0]) select(values[0]) }}>
    {MODES.map(value => <ToggleGroupItem key={value} value={value} disabled={!!reasons[value]}>
      <span className="nola-choice__top">
        <span className="type-body font-semibold">{t(`onboarding.${value}`)}</span>
        {recommended === value && <Badge variant="secondary">{t('onboarding.recommended')}</Badge>}
        <span aria-hidden="true" className="nola-choice__indicator" />
      </span>
      <span className="type-muted text-muted-foreground">{t(`onboarding.${value}Info`)}</span>
      <span className="nola-choice__benefits">
        <span><Check aria-hidden="true" />{t(`onboarding.${value}Benefit`)}</span>
        <span><Check aria-hidden="true" />{t(`onboarding.${value}Benefit2`)}</span>
      </span>
      <span className="nola-choice__note type-muted text-muted-foreground">{reasons[value] || t(`onboarding.${value}Note`)}</span>
    </ToggleGroupItem>)}
  </ToggleGroup>
}

export function LanguageSelection({ target = false, selected, toggle }: {
  target?: boolean
  selected: string[]
  toggle: (code: string) => void
}) {
  const { language, t } = useI18n()
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const options = useMemo(() => orderedLanguages.map(code => {
    const name = languageEndonym(code)
    const localized = languageName(code, language)
    return { code, name, localized, search: searchText(`${code} ${name} ${localized} ${languageName(code, 'en')}`) }
  }), [language])
  const filter = searchText(query.trim())
  const matches = options.filter(({ code, search }) => filter ? search.includes(filter) : showAll || commonLanguages.includes(code))
  const visible = filter || showAll ? matches : options.filter(({ code }) => selected.includes(code) || commonLanguages.includes(code))
  const title = t(target ? 'suite.targetLanguage' : 'settings.sourceLanguage')
  return <section className="nola-onboarding__languages" aria-label={title}>
    <div className="flex items-center gap-2">
      <h2 className="type-body font-semibold">{title}</h2>
      <span className="type-muted text-muted-foreground tabular-nums">{selected.length}{target && ' / 3'}</span>
      <Button className="ml-auto" variant="bare" size="sm" aria-expanded={showAll} onClick={() => {
        setQuery('')
        setShowAll(!showAll)
        if (list.current) list.current.scrollTop = 0
      }}>
        {t(showAll ? 'onboarding.commonLanguages' : 'onboarding.allLanguages')}
        {showAll ? <ChevronUp data-icon="inline-end" /> : <ChevronDown data-icon="inline-end" />}
      </Button>
    </div>
    {showAll && <InputGroup>
      <InputGroupAddon aria-hidden="true"><Search /></InputGroupAddon>
      <InputGroupInput autoFocus type="search" aria-label={`${title} · ${t('onboarding.searchLanguages')}`} placeholder={t('onboarding.searchLanguages')}
        value={query} onChange={event => {
          setQuery(event.target.value)
          if (list.current) list.current.scrollTop = 0
        }} />
    </InputGroup>}
    <ToggleGroup ref={list} multiple value={selected} className="nola-onboarding__chips nola-scrollbar" aria-label={title}
      onValueChange={values => {
        const changed = values.find(value => !selected.includes(value)) ?? selected.find(value => !values.includes(value))
        if (changed) toggle(changed)
      }}>
      {visible.map(({ code, name, localized }) => {
        const checked = selected.includes(code)
        return <ToggleGroupItem key={code} value={code} disabled={!checked && target && selected.length >= 3}
          title={name} aria-label={localized}>
          <span className="min-w-0 truncate">{localized}</span>
          {checked && <Check data-icon="inline-end" />}
        </ToggleGroupItem>
      })}
    </ToggleGroup>
    {!matches.length && <EmptyState icon={SearchX} label={t('onboarding.noLanguages')} />}
  </section>
}
