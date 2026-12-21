import { useContext, useEffect, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useI18n, type TranslationKey } from '@/i18n'
import type { Route, TextProcessingLibrary } from '@/routes'
import { getBridge } from '@/store'
import type { GlossaryDocument } from '../../../../shared/glossary'
import { HotwordLibraries } from './HotwordLibraries'
import type { HotwordLibrary } from '../../../../shared/text-processing'
import { SettingGroup } from '../SettingsControls'
import { SettingsRow } from '../SettingsRow'
import { GlossaryTab } from '../glossary/GlossaryTab'
import { WordRulesTab } from '../word-rules/WordRulesTab'
import { useWordRules } from '../word-rules/useWordRules'
import { ProcessingIconButton, ProcessingNotFound, RuleSelection, RuleSwitch, textProcessingPath, useProcessingNavigate } from './ProcessingPage'
import { TextProcessingEditor } from './TextProcessingEditor'
import { LocalRules } from './LocalRules'
import { optimization, pythonPre, type ProcessingFeature } from './text-processing-features'
import { readPreviewSetting, usePreviewSetting, useTextProcessingReady, type RuleTable } from './text-processing-preview'

const libraryLabels = {
  glossary: 'suite.glossaryTitle',
  'preserve-words': 'suite.preserveWords',
  'subtitle-words': 'suite.subtitleBlockedWords',
} satisfies Record<TextProcessingLibrary, TranslationKey>

function useFeatureSummary() {
  const { t } = useI18n()
  return (feature: ProcessingFeature): string | null => {
    if (feature.editor === 'replace') {
      const tables = readPreviewSetting<RuleTable[]>('tables:' + feature.id, [])
      return t('suite.textTablesSummary', { tables: tables.length })
    }
    if (feature.editor === 'script') {
      const script = readPreviewSetting<string | null>('script:' + feature.id, null)
      return t(script?.trim() ? 'suite.textScriptSummaryCustom' : 'suite.textScriptSummaryDefault')
    }
    return null
  }
}

function LibraryRows() {
  const { t } = useI18n()
  const glossary = getBridge()?.glossary
  const [document, setDocument] = useState<GlossaryDocument>()
  const { document: words } = useWordRules()

  useEffect(() => {
    if (!glossary) return
    let active = true
    const load = () => {
      void glossary.snapshot().then(value => {
        if (active) setDocument(current => !current || value.revision >= current.revision ? value : current)
      }).catch(() => undefined)
    }
    load()
    const unsubscribe = glossary.onChanged(load)
    return () => { active = false; unsubscribe() }
  }, [glossary])

  return Object.entries(libraryLabels).map(([raw, title]) => {
    const library = raw as TextProcessingLibrary
    const label = t(title)
    const group = library === 'glossary' ? 'glossary' : library === 'preserve-words' ? 'protect' : 'mask'
    const items = group === 'glossary' ? document?.libraries ?? []
      : words.libraries.filter(item => item.kind === (group === 'protect' ? 'preserve' : 'mask'))
    const count = items.length
    return (
      <SettingsRow key={library} label={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{label}</span>
          <Badge variant="secondary">{t('suite.textLibrariesSummary', { count })}</Badge>
        </span>
      }>
        <ProcessingIconButton label={t('suite.textOptions') + ' ' + label}
          nativeButton={false} render={<a href={textProcessingPath + '/' + library} />}>
          <Settings2 />
        </ProcessingIconButton>
        <RuleSwitch group={group} label={label} ids={items.map(item => item.id)} />
      </SettingsRow>
    )
  })
}

function RecognitionRules() {
  const { t } = useI18n()
  const [libraries] = usePreviewSetting<HotwordLibrary[]>('hotwordLibraries', [])
  const label = t('suite.hotwordLibraries')
  return <div className="settings-panel">
    <SettingGroup legend={t('suite.recognitionOptimize')}>
      <SettingsRow label={<span className="inline-flex flex-wrap items-center gap-2">
        <span>{label}</span>
        <Badge variant="secondary">{t('suite.textLibrariesSummary', { count: libraries.length })}</Badge>
      </span>}>
        <ProcessingIconButton label={t('suite.textOptions') + ' ' + label} nativeButton={false}
          render={<a href={textProcessingPath + '/hotwords'} />}>
          <Settings2 />
        </ProcessingIconButton>
        <RuleSwitch group="hotwords" label={label} ids={libraries.map(item => item.id)} />
      </SettingsRow>
    </SettingGroup>
  </div>
}

const optimizePath = textProcessingPath + '/optimization'

export function TextProcessingTab({ route }: { route: Route }) {
  const navigate = useProcessingNavigate()
  const { t } = useI18n()
  const ready = useTextProcessingReady()
  const selection = useContext(RuleSelection)
  const summarize = useFeatureSummary()

  const library = route.textProcessingLibrary
  const featureId = route.textProcessingFeature

  if (!ready) return <Spinner />
  if (route.textProcessingSection === 'hotwords') return <HotwordLibraries />
  if (library === 'glossary') return <GlossaryTab libraryId={route.glossaryLibraryId} />
  if (library) {
    return <WordRulesTab key={library} kind={library === 'preserve-words' ? 'preserve' : 'mask'}
      libraryId={route.glossaryLibraryId} />
  }
  if (featureId) {
    const feature = [pythonPre, ...optimization].find(item => item.id === featureId)
    return feature?.editor ? (
      <TextProcessingEditor feature={feature} back={feature === pythonPre ? textProcessingPath : optimizePath}
        sectionLabel={t(feature === pythonPre ? 'suite.textPreprocess' : 'suite.textOptimize')} tableId={route.textProcessingTableId} />
    ) : (
      <ProcessingNotFound back={textProcessingPath} />
    )
  }

  function renderFeatureAction(feature: ProcessingFeature, label: string) {
    if (!feature.editor) return null
    return (
      <Tooltip>
        <TooltipTrigger render={
          <ProcessingIconButton label={t('suite.textOptions') + ' ' + label}
            nativeButton={false} render={<a href={textProcessingPath + '/config/' + feature.id} />}>
            <Settings2 />
          </ProcessingIconButton>
        } />
        <TooltipContent>{t('suite.textOptions')}</TooltipContent>
      </Tooltip>
    )
  }

  function row(feature: ProcessingFeature) {
    const label = t(feature.label)
    const summary = summarize(feature)
    const tooltipDesc = feature.id === 'skip-punctuation'
      ? t('suite.textSkipPunctuationDesc')
      : feature.id === 'arabic'
        ? t('suite.textArabicDesc')
        : undefined

    const labelNode = (
      <span className="inline-flex flex-wrap items-center gap-2">
        <span>{label}</span>
        {summary && <Badge variant="secondary">{summary}</Badge>}
      </span>
    )

    return (
      <SettingsRow
        key={feature.id}
        label={labelNode}
        desc={tooltipDesc}
        descriptionTooltip={Boolean(tooltipDesc)}
      >
        {renderFeatureAction(feature, label)}
        <RuleSwitch group="features" label={label} ids={[feature.id]} />
      </SettingsRow>
    )
  }

  return (
    <Tabs data-route-tabs={selection ? undefined : ''} value={route.textProcessingSection ?? 'preprocess'}
      onValueChange={value => navigate(value === 'preprocess' ? textProcessingPath : textProcessingPath + '/' + value)}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <TabsList className="text-processing-tabs">
          <TabsTrigger disabled={selection?.support.preprocess === false} value="preprocess">{t('suite.textPreprocess')}</TabsTrigger>
          <TabsTrigger disabled={selection?.support.recognition === false} value="recognition">{t('suite.recognitionOptimize')}</TabsTrigger>
          <TabsTrigger disabled={!!selection && !selection.support.optimization && !selection.support.mask} value="optimization">{t('suite.textOptimize')}</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="recognition" className="text-processing-panel">
        <RecognitionRules />
      </TabsContent>
      <TabsContent value="preprocess" className="text-processing-panel">
        <LocalRules pythonRule={row(pythonPre)} />
      </TabsContent>
      <TabsContent value="optimization" className="text-processing-panel">
        <div className="settings-panel">
          <SettingGroup legend={t('suite.textRules')}>
            {optimization.filter(item => selection || item.editor).map(item => row(item))}
          </SettingGroup>
          <SettingGroup legend={t('suite.textLibraries')}>
            <LibraryRows />
          </SettingGroup>
        </div>
      </TabsContent>
    </Tabs>
  )
}
