import { useMemo } from 'react'
import { ArrowLeftRight, BookOpen, Check, Gamepad2, MessagesSquare, ScanText, Search, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useI18n } from '@/i18n'
import { LanguageSelect } from '@/components/primitives/LanguageDirectionSelect'
import { Field, FieldLabel } from '@/components/ui/field'
import { LANGUAGE_CODES, languageName } from '../../../shared/languages'
import { ONBOARDING_FEATURES, type OnboardingFeature } from './onboarding.store'

const featureIcons = { 'realtime-video': Video, bidirectional: ArrowLeftRight, game: Gamepad2, screen: ScanText, manga: BookOpen, assistant: MessagesSquare }
const commonLanguages = ['zh', 'zh-Hant', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'pt', 'it', 'ar', 'hi', 'vi', 'th', 'id']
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

export function FeatureSelection({ selected, toggle }: { selected: OnboardingFeature[]; toggle: (feature: OnboardingFeature) => void }) {
  const { t } = useI18n()
  return <div className="nola-onboarding__options" role="group" aria-labelledby="nola-onboarding-heading">
    {ONBOARDING_FEATURES.map(feature => {
      const Icon = featureIcons[feature]
      const checked = selected.includes(feature)
      return <Button key={feature} type="button" variant="secondary" className="nola-onboarding__choice"
        aria-pressed={checked} tooltip={t(`onboarding.featureHint.${feature}`)} onClick={() => toggle(feature)}>
        <Icon data-icon="inline-start" aria-hidden="true" />
        <span className="min-w-0 truncate">{t(`onboarding.feature.${feature}`)}</span>
        <Check className="nola-onboarding__check" aria-hidden="true" />
      </Button>
    })}
  </div>
}

interface LanguageSelectionProps {
  target: string
  setTarget: (code: string) => void
  selected: string[]
  toggle: (code: string) => void
  query: string
  setQuery: (query: string) => void
  showAll: boolean
  setShowAll: (value: boolean) => void
}

export function LanguageSelection({ target, setTarget, selected, toggle, query, setQuery, showAll, setShowAll }: LanguageSelectionProps) {
  const { language, t } = useI18n()
  const options = useMemo(() => orderedLanguages.map(code => {
    const name = languageEndonym(code)
    const localized = languageName(code, language)
    return { code, name, localized, search: searchText(`${code} ${name} ${localized} ${languageName(code, 'en')}`) }
  }), [language])
  const filter = searchText(query.trim())
  const visible = options.filter(({ code, search }) => filter ? search.includes(filter)
    : showAll || commonLanguages.includes(code) || selected.includes(code))

  return <div className="nola-onboarding__stack">
    <Field>
      <FieldLabel>{t('suite.targetLanguage')}</FieldLabel>
      <LanguageSelect label={t('suite.targetLanguage')} codes={orderedLanguages} value={target} onChange={setTarget} />
    </Field>
    <p className="type-body font-medium">{t('settings.sourceLanguage')}</p>
    <InputGroup>
      <InputGroupAddon aria-hidden="true"><Search /></InputGroupAddon>
      <InputGroupInput type="search" aria-label={t('onboarding.searchLanguages')} placeholder={t('onboarding.searchLanguages')}
        value={query} onChange={event => setQuery(event.target.value)} />
    </InputGroup>
    {visible.length ? <div className="nola-onboarding__options nola-onboarding__languages" role="group" aria-labelledby="nola-onboarding-heading">
      {visible.map(({ code, name, localized }) => {
        const checked = selected.includes(code)
        return <Button key={code} type="button" variant="secondary" className="nola-onboarding__choice"
          aria-pressed={checked} tooltip={localized} onClick={() => toggle(code)}>
          <span className="min-w-0 truncate">{name}</span>
          <Check className="nola-onboarding__check" aria-hidden="true" />
        </Button>
      })}
    </div> : <p className="text-muted-foreground" role="status">{t('onboarding.noLanguages')}</p>}
    {!filter && <Button type="button" variant="link" className="self-start" onClick={() => setShowAll(!showAll)}>
      {t(showAll ? 'onboarding.commonLanguages' : 'onboarding.allLanguages')}
    </Button>}
  </div>
}
