import { useMemo } from 'react'
import { RotateCcw, ShieldCheck } from 'lucide-react'
import { useAvailableModels } from '@/available-models'
import { liveText } from '@/i18n/live-translation'
import { migrateLegacyVoice } from '../../../shared/tts/migration'
import { PageHeader } from '@/components/primitives/PageHeader'
import { PageLoading } from '@/components/primitives/PageLoading'
import { LanguageDirectionSelect, LanguageSelect } from '@/components/primitives/LanguageDirectionSelect'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogCloseButton, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { TtsVoiceSelector } from '@/components/tts/TtsVoiceSelector'
import { useI18n } from '@/i18n'
import { useRoute } from '@/routes'
import { stores, useStore } from '@/store'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { followGatewayBinding } from '../../../shared/model-policy'
import { customModelsOf } from '../../../shared/custom-models'
import { workspaceChatConnection } from '../../../shared/model-workspace'
import { DEFAULT_ASSISTANT, type Action, type AssistantSettings } from '../../../shared/voice-assistant'
import { polishPrompt } from '../../../shared/voice-templates'
import { StyleNumberField } from '../settings/tabs/BrowserTab'
import { TextProcessingSceneField, VoiceRulesField } from '../settings/text-processing/TextProcessingSceneField'
import { callableModels, installedPlaygroundModels, playgroundReasoningLevels } from '../workbench/installed-models'
import { assistantLabels } from './SettingsCopy'
import { SettingsDemo } from './SettingsDemo'
import { SettingsCard, SettingsField, outputOptions, selectRow, switchRow, type Change } from './SettingsFields'
import { useAssistantChange } from './SettingsBinding'
import { VoiceModelField, VoiceModelsProvider, VoiceTranslationField } from './SettingsModels'
import { useOrbSettings } from './SettingsOrb'
import { SettingsShortcut } from './SettingsShortcut'
import { SettingsTemplates } from './SettingsTemplates'
import { SettingsTrial } from './SettingsTrial'
import './surface.css'
import './settings.css'

export default function SettingsPage() {
  const { language, t } = useI18n()
  const { voicePage = 'input' } = useRoute()
  const l = assistantLabels(language)
  const app = useStore(stores.settings, state => state.settings)
  const resources = useStore(stores.models, state => state.resources)
  const credentials = useStore(stores.models, state => state.credentials)
  const settings = app?.voiceAssistant ?? DEFAULT_ASSISTANT
  const { input, translate, edit, ask, bindings } = settings
  const catalog = useAvailableModels()
  const models = useMemo(() => callableModels(catalog, installedPlaygroundModels(resources, app, credentials, t))
    .filter(model => model.id !== 'cloud:recognition'), [catalog, resources, app, credentials, t])
  const change = useAssistantChange(settings)
  const { orb, gestures, appearance } = useOrbSettings(settings.orb, change)
  const section = voicePage === 'gestures' && !gestures ? 'orb' : voicePage
  if (!app) return <PageLoading />

  const tts = ask.tts || followGatewayBinding(app, 'tts')

  const updateInput = (patch: Partial<AssistantSettings['input']>) => change({ input: { ...input, ...patch } })
  const updateTranslation = (patch: Partial<AssistantSettings['translate']>) => change({ translate: { ...translate, ...patch } })
  const updateAsk = (patch: Partial<AssistantSettings['ask']>) => change({ ask: { ...ask, ...patch } })
  const asrModel = input.asr || followGatewayBinding(app, 'asr')
  const asr = models.find(model => model.kind === 'asr' && model.id === asrModel)
  const translationKind = translate.llm ? 'llm' : 'mt'
  const translationModel = translate.model || followGatewayBinding(app, translationKind)
  const target = translate.target || app.translation.targetLanguage
  const mt = models.find(model => model.kind === translationKind && model.id === translationModel)
  const sources = (codes?: readonly string[]) => [...new Set(['auto', ...(codes?.length ? codes : LANGUAGE_CODES)])]
  const from = sources(mt?.sourceLanguages)
  const to = (mt?.targetLanguages?.length ? mt.targetLanguages : LANGUAGE_CODES).filter(code => code !== 'auto')
  const askModel = ask.model || followGatewayBinding(app, 'llm')
  const profile = customModelsOf(app.translation).find(item => 'custom:' + item.id === askModel)
  const searchable = !!profile && (profile.apiFormat === 'chat-responses' || workspaceChatConnection(app.modelWorkspace, profile.id)?.protocol === 'google-native')
  const levels = playgroundReasoningLevels(models.find(model => model.kind === 'llm' && model.id === askModel))
  const effortNames: Record<string, string> = {
    low: t('workbench.low'), medium: t('workbench.medium'), high: t('workbench.high'),
    auto: t('workbench.auto'), enabled: t('workbench.enabled'), disabled: t('workbench.disabled'),
  }
  const task = section === 'translate' || section === 'edit' || section === 'ask' ? section : undefined
  const demoAction = task ?? 'input'
  const assistantSwitch = switchRow(t('workbench.enable'), settings.assistantEnabled, assistantEnabled => change({ assistantEnabled }))
  const shortcut = (action: Action) => <SettingsShortcut key={action} action={action} bindings={bindings} change={change} />
  const title = section === 'input' ? t('workbench.voiceInput') : l[section]
  const link = section === 'edit' || section === 'ask' ? (
    <Dialog>
      <DialogTrigger render={<Button variant="secondary" />}>
        <ShieldCheck data-icon="inline-start" />{l.access}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{l.access}</DialogTitle>
          <DialogDescription>{l.privacy}</DialogDescription>
          <DialogCloseButton />
        </DialogHeader>
        <FieldGroup>
          {switchRow(l.allowSelection, settings.allowOnlineSelection, allowOnlineSelection => change({ allowOnlineSelection }))}
          {switchRow(l.screen, ask.screen, screen => updateAsk({ screen }))}
        </FieldGroup>
      </DialogContent>
    </Dialog>
  ) : undefined

  return (
    <VoiceModelsProvider value={models}>
      <div className="nola-overlay-page assistant-settings">
        <PageHeader title={title} subtitle={l[`${section}Description`]} actions={link} />
        <Card className="nola-overlay-preview" role="region" aria-label={title}>
          <CardContent className="nola-overlay-stage assistant-preview">
            <SettingsDemo section={section} action={demoAction} settings={{ ...settings, orb }} target={target}
              binding={bindings[task ?? 'input']} />
          </CardContent>
        </Card>
        {section === 'input' && <SettingsCard legend={l.inputSettings}>
          {switchRow(t('workbench.enable'), settings.inputEnabled, inputEnabled => change({ inputEnabled }))}
          {shortcut('input')}
          <VoiceModelField kind="asr" value={input.asr} onChange={asr => updateInput({ asr })} />
          <SettingsField label={l.recognize}>
            <LanguageSelect label={l.recognize} value={input.source} codes={sources(asr?.sourceLanguages)}
              onChange={source => updateInput({ source })} />
          </SettingsField>
          {selectRow(l.output, input.output, outputOptions(language), output => updateInput({ output }))}
          <VoiceRulesField asrModel={asrModel} />
        </SettingsCard>}
        {section === 'translate' && <SettingsCard legend={t('session.processingGroup')}>
          {assistantSwitch}
          {shortcut('translate')}
          <SettingsField label={t('shellUi.languageDirection')} desc={t('shellUi.languageDirectionHint')}>
            <LanguageDirectionSelect source={translate.source} target={target} sourceCodes={from} targetCodes={to}
              onSourceChange={source => updateTranslation({ source })}
              onTargetChange={target => updateTranslation({ target })}
              onSwap={from.includes(target) && to.includes(translate.source)
                ? () => updateTranslation({ source: target, target: translate.source }) : undefined} />
          </SettingsField>
          <VoiceTranslationField llm={translate.llm} value={translate.model} onChange={(llm, model) => updateTranslation({ llm, model })} />
          {switchRow(l.followTarget, !translate.target, follow => updateTranslation({ target: follow ? '' : target }))}
          <TextProcessingSceneField scene="voice-translate" model={translationModel} asrModel={asrModel} />
        </SettingsCard>}
        {section === 'edit' && <SettingsCard legend={l.editSettings}>
          {assistantSwitch}
          {shortcut('edit')}
          <VoiceModelField kind="llm" value={edit.model} onChange={model => change({ edit: { ...edit, model } })} />
          {input.output === 'insert' && switchRow(l.replace, !edit.preview, replace => change({ edit: { ...edit, preview: !replace } }))}
        </SettingsCard>}
        {section === 'ask' && <>
          <SettingsCard legend={l.askSettings}>
            {assistantSwitch}
            {shortcut('ask')}
            <VoiceModelField kind="llm" value={ask.model} onChange={model => updateAsk({ model, web: false, effort: 'auto' })} />
            {!!levels.length && selectRow(l.effort, ask.effort,
              [...new Set(['auto', ...levels])].map(value => ({ value, label: effortNames[value] ?? value })), effort => updateAsk({ effort }))}
            {switchRow(l.fold, ask.fold, fold => updateAsk({ fold }))}
            {searchable && switchRow(l.web, ask.web, web => updateAsk({ web }))}
            {switchRow(l.history, ask.history, history => updateAsk({ history }))}
          </SettingsCard>
          <SettingsCard legend={l.readSettings}>
            {switchRow(l.speak, ask.speak, speak => updateAsk({ speak }))}
            <VoiceModelField kind="tts" value={ask.tts} onChange={tts => updateAsk({ tts, voice: '', voiceRef: undefined })} />
            {tts && <SettingsField label={t('tts.voice')} desc={liveText(language, 'voiceHint')}>
              <TtsVoiceSelector modelBinding={tts} targetLanguage={app.translation.targetLanguage}
                value={ask.voiceRef ?? migrateLegacyVoice(ask.voice, tts).voiceRef}
                onChange={voiceRef => updateAsk({ voiceRef, voice: '' })} />
            </SettingsField>}
          </SettingsCard>
        </>}
        {section === 'orb' && appearance}
        {section === 'gestures' && gestures}
        {section === 'polish' && <PolishSettings input={input} change={change} />}
        {task && <>
          {(task !== 'translate' || translate.llm) && <SettingsTemplates task={task} library={settings[task]} save={change} />}
          {settings.assistantEnabled && <SettingsTrial settings={settings} action={task} target={target} />}
        </>}
      </div>
    </VoiceModelsProvider>
  )
}

function PolishSettings({ input, change }: { input: AssistantSettings['input']; change: Change }) {
  const { language, t } = useI18n()
  const l = assistantLabels(language)
  const update = (patch: Partial<typeof input>) => change({ input: { ...input, ...patch } })
  const original = polishPrompt(language)
  const prompt = input.polishPrompt || original
  return <>
    <SettingsCard legend={l.inputSettings}>
      {switchRow(l.cleanup, input.polish, polish => update({ polish }))}
      <VoiceModelField kind="llm" value={input.model} onChange={model => update({ model })} />
      <SettingsField label={l.minLength}>
        <StyleNumberField label={l.minLength} min={1} max={10000} step={1} value={input.minLength}
          onCommit={minLength => update({ minLength })} />
      </SettingsField>
    </SettingsCard>
    <SettingsCard legend={l.polishPrompt} headingAction={
      <Button variant="bare" size="sm" disabled={!input.polishPrompt} onClick={() => update({ polishPrompt: '' })}>
        <RotateCcw data-icon="inline-start" />{t('shortcuts.restoreAll')}
      </Button>
    }>
      <Textarea className="col-span-full min-h-28 max-h-72 resize-y" key={prompt} aria-label={l.polishPrompt}
        rows={6} defaultValue={prompt} maxLength={12000} onBlur={event => {
          const value = event.currentTarget.value.trim()
          if (!value) event.currentTarget.value = original
          if (value !== prompt) update({ polishPrompt: value === original ? '' : value })
        }} />
    </SettingsCard>
  </>
}
