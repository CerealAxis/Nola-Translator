import { useEffect, useState, type ReactNode } from 'react'
import { Settings2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { notifyError } from '@/components/primitives/notify'
import { useI18n, type TranslationKey } from '@/i18n'
import type { Route, TextProcessingLibrary } from '@/routes'
import { getBridge } from '@/store'
import type { GlossaryDocument } from '../../../../shared/glossary'
import { HotwordLibraries } from './HotwordLibraries'
import type { HotwordLibrary } from '../../../../shared/text-processing'
import { SettingGroup, SettingSwitch } from '../SettingsPage'
import { SettingsRow } from '../SettingsRow'
import { GlossaryTab } from '../glossary/GlossaryTab'
import { WordRulesTab } from '../word-rules/WordRulesTab'
import { useWordRules } from '../word-rules/useWordRules'
import { ProcessingIconButton, ProcessingNotFound, textProcessingPath, useProcessingNavigate } from './ProcessingPage'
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
  const { api, document: words, failed, refresh } = useWordRules()
  const [busy, setBusy] = useState({ glossary: false, words: false })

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

  async function toggle(library: TextProcessingLibrary, enabled: boolean) {
    const group = library === 'glossary' ? 'glossary' : 'words'
    setBusy(current => ({ ...current, [group]: true }))
    const operationId = crypto.randomUUID()
    try {
      if (library === 'glossary' && glossary && document) {
        const updated = await glossary.command({
          operationId, expectedRevision: document.revision, command: { action: 'setEnabled', enabled },
        })
        setDocument(current => !current || updated.revision >= current.revision ? updated : current)
      } else if (api) {
        await api.command({
          operationId, expectedRevision: words.revision,
          command: { action: 'setEnabled', kind: library === 'preserve-words' ? 'preserve' : 'mask', enabled },
        })
        await refresh()
      }
    } catch (cause) {
      notifyError(t('suite.actionFailed'), { cause })
    } finally {
      setBusy(current => ({ ...current, [group]: false }))
    }
  }

  return Object.entries(libraryLabels).map(([raw, title]) => {
    const library = raw as TextProcessingLibrary
    const label = t(title)
    const checked = library === 'glossary' ? document?.enabled
      : library === 'preserve-words' ? words.preserveEnabled : words.maskEnabled
    const count = library === 'glossary'
      ? document?.libraries.length ?? 0
      : words.libraries.filter(item => item.kind === (library === 'preserve-words' ? 'preserve' : 'mask')).length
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
        <SettingSwitch ariaLabel={label} isSelected={checked ?? false}
          isDisabled={busy[library === 'glossary' ? 'glossary' : 'words'] || (library === 'glossary' ? !document : !api || failed)}
          onChange={value => void toggle(library, value)} />
      </SettingsRow>
    )
  })
}

function RecognitionRules() {
  const { t } = useI18n()
  const [libraries] = usePreviewSetting<HotwordLibrary[]>('hotwordLibraries', [])
  const [enabled, setEnabled] = usePreviewSetting('hotwordsEnabled', true)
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
        <SettingSwitch ariaLabel={label} isSelected={enabled} onChange={setEnabled} />
      </SettingsRow>
    </SettingGroup>
  </div>
}

const optimizePath = textProcessingPath + '/optimization'

export function TextProcessingTab({ route, sectionControl }: { route: Route; sectionControl?: ReactNode }) {
  const navigate = useProcessingNavigate()
  const { t } = useI18n()
  const ready = useTextProcessingReady()
  const [enabled, saveEnabled] = usePreviewSetting<Record<string, boolean>>('enabled', {})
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
        <SettingSwitch
          ariaLabel={label}
          isSelected={enabled[feature.id] ?? false}
          onChange={checked => saveEnabled({ ...enabled, [feature.id]: checked })}
        />
      </SettingsRow>
    )
  }

  return (
    <Tabs data-route-tabs={sectionControl ? undefined : ''} value={route.textProcessingSection ?? 'preprocess'}
      onValueChange={value => navigate(value === 'preprocess' ? textProcessingPath : textProcessingPath + '/' + value)}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <TabsList className="text-processing-tabs">
          <TabsTrigger value="preprocess">{t('suite.textPreprocess')}</TabsTrigger>
          <TabsTrigger value="recognition">{t('suite.recognitionOptimize')}</TabsTrigger>
          <TabsTrigger value="optimization">{t('suite.textOptimize')}</TabsTrigger>
        </TabsList>
        {sectionControl}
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
            {optimization.map(item => row(item))}
          </SettingGroup>
          <SettingGroup legend={t('suite.textLibraries')}>
            <LibraryRows />
          </SettingGroup>
        </div>
      </TabsContent>
    </Tabs>
  )
}
