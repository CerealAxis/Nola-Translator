import { useRef, useState } from 'react'
import { FileAudio, FileUp, Play } from 'lucide-react'
import { useAvailableModels } from '@/available-models'
import { PageHeader } from '@/components/primitives'
import { ChoiceLabel } from '@/components/primitives/ChoiceField'
import { LanguageDirectionSelect } from '@/components/primitives/LanguageDirectionSelect'
import { notifyError, notifyGatewayStartIssue, notifySuccess } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ContentProgress, EmptyState } from '@/components/ui/empty'
import { Field, FieldDescription, FieldGroup } from '@/components/ui/field'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { useI18n } from '@/i18n'
import { pathOf, recordPath, useRoute } from '@/routes'
import { swappedLanguagesOf } from '@/session-config'
import { getBridge, actions, stores, useStore } from '@/store'
import { createStore } from '@/store/createStore'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { bindingIsLocal } from '../../../shared/model-gateway'
import { followGatewayBinding } from '../../../shared/model-policy'
import { DEFAULT_SETTINGS, NO_TRANSLATION_LANGUAGE } from '../../../shared/settings'
import { TextProcessingSceneField } from '../settings/text-processing/TextProcessingSceneField'
import { useMeetingCopy } from '../meeting/meeting-copy'
import { generateRecordMinutes, useMinutesModel } from './RecordMinutes'
import '../video/video.css'

const formats = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma', 'aiff', 'webm', 'amr']
const sources = ['auto', ...LANGUAGE_CODES]
const targets = [NO_TRANSLATION_LANGUAGE, ...LANGUAGE_CODES]
const importTask = createStore({ progress: '' })

export default function RecordingTranslationPage() {
  const { t } = useI18n()
  const copy = useMeetingCopy()
  const { navigate } = useRoute()
  const settings = useStore(stores.settings, state => state.settings) ?? DEFAULT_SETTINGS
  const models = useAvailableModels()
  const minutesModel = useMinutesModel(models.llm)
  const progress = useStore(importTask, state => state.progress)
  const [source, setSource] = useState('auto')
  const [target, setTarget] = useState(settings.translation.targetLanguage)
  const [speaker, setSpeaker] = useState(false)
  const [minutes, setMinutes] = useState(false)
  const [file, setFile] = useState<File>()
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const asr = followGatewayBinding(settings, 'asr')
  const translate = target !== NO_TRANSLATION_LANGUAGE
  const mt = translate ? followGatewayBinding(settings, 'mt') : ''
  const swapped = swappedLanguagesOf(source, target, sources, targets)
  const cloudNotice = [
    asr && !bindingIsLocal(asr) && copy('cloudAudio'),
    mt && !bindingIsLocal(mt) && copy('cloudText'),
    minutes && minutesModel?.origin === 'cloud' && copy('cloudMinutes'),
  ].filter(Boolean).join(' ')

  function choose(files: FileList | null) {
    if (!files?.length || importTask.getState().progress) return
    const next = files[0]
    if (files.length !== 1 || !next.size || !formats.includes(next.name.split('.').at(-1)?.toLowerCase() ?? '')) {
      notifyError(t('recording.invalidFile'))
      return
    }
    setFile(next)
  }

  async function start() {
    if (!file || importTask.getState().progress) return
    if (minutes && !minutesModel) {
      notifyError(copy('noChat'), { action: { label: t('nav.models'), onPress: () => navigate(pathOf('models')) } })
      return
    }
    importTask.setState({ progress: copy('readingRecording') })
    try {
      if (!asr) { await notifyGatewayStartIssue(t, 'asr'); return }
      if (translate && !mt) { await notifyGatewayStartIssue(t, 'mt'); return }
      const api = getBridge()?.meetings
      if (!api?.importRecording) throw new Error('MEETING_UNAVAILABLE')
      const saved = await api.importRecording(file, { source, target, speaker, onProgress: event => {
        const count = 'current' in event ? ` ${event.current} / ${event.total}` : ''
        importTask.setState({ progress: copy(event.stage) + count })
      } })
      void actions.meetings.loadMeetings().catch(cause => notifyError(t('errors.meetingsLoadFailed'), { cause }))
      if (minutes && minutesModel) {
        importTask.setState({ progress: copy('working') })
        try {
          const rows = await api.read(saved.meetingId)
          await generateRecordMinutes(saved, rows, minutesModel.binding, (current, total) => {
            importTask.setState({ progress: copy('working') + (total > 1 ? ` ${current} / ${total}` : '') })
          })
        } catch (cause) {
          notifyError(t('recording.minutesFailed'), { cause })
        }
      }
      const open = () => navigate(recordPath(saved.meetingId))
      if (window.location.hash === pathOf('recording-translation')) open()
      else notifySuccess(t('recording.saved'), { action: { label: t('recording.open'), onPress: open } })
    } catch (cause) {
      notifyError(t('recording.failed'), { cause })
    } finally {
      importTask.setState({ progress: '' })
    }
  }

  return <div className="nola-overlay-page">
    <PageHeader title={t('recording.title')} subtitle={t('recording.description')} actions={
      <Button disabled={!file || !!progress} onClick={() => void start()}>
        <Play data-icon="inline-start" />{t(translate ? 'recording.translate' : 'recording.transcribe')}
      </Button>
    } />
    <Card className="nola-overlay-preview" role="region" aria-label={t('recording.file')}
      onDragOver={event => {
        event.preventDefault()
        if (!progress) setDragging(true)
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
      }}
      onDrop={event => {
        event.preventDefault()
        setDragging(false)
        choose(event.dataTransfer.files)
      }}>
      <CardContent>
        <input ref={input} type="file" accept={formats.map(ext => `.${ext}`).join(',')} hidden
          onChange={event => { choose(event.currentTarget.files); event.currentTarget.value = '' }} />
        <div className="video-canvas" style={{ minHeight: 'var(--feature-preview-height)' }} data-loaded="false" data-dragging={dragging}>
          {progress ? <ContentProgress label={progress} /> :
            <EmptyState icon={FileAudio} label={file?.name ?? t('recording.drop')} className="wrap-anywhere">
              <Button variant="secondary" tooltip={formats.join(' · ').toUpperCase()} onClick={() => input.current?.click()}>
                <FileUp data-icon="inline-start" />{t(file ? 'recording.replace' : 'recording.select')}
              </Button>
            </EmptyState>}
        </div>
      </CardContent>
    </Card>
    <Card className="nola-section-card nola-settings-card">
      <CardContent className="nola-settings-content">
        <FieldGroup className="nola-settings-fields">
          <h4 className="nola-settings-heading">{t('session.processingGroup')}</h4>
          <Field className="nola-settings-field nola-language-pair-field">
            <ChoiceLabel label={t('shellUi.languageDirection')} hint={t('recording.languageHint')} />
            <LanguageDirectionSelect source={source} target={target} sourceCodes={sources} targetCodes={targets}
              disabled={!!progress} onSourceChange={setSource} onTargetChange={setTarget}
              onSwap={swapped ? () => {
                setSource(swapped.sourceLanguage)
                setTarget(swapped.targetLanguage)
              } : undefined} />
          </Field>
          <Field className="nola-settings-field">
            <ChoiceLabel id="recording-speakers" label={t('recording.speakers')} hint={copy('speakerHint')} />
            <Switch id="recording-speakers" checked={speaker} onCheckedChange={setSpeaker} disabled={!!progress}>
              <SwitchThumb />
            </Switch>
          </Field>
          <Field className="nola-settings-field">
            <ChoiceLabel id="recording-minutes" label={copy('minutes')} hint={t('recording.minutesHint')} />
            <Switch id="recording-minutes" checked={minutes} onCheckedChange={setMinutes} disabled={!!progress}>
              <SwitchThumb />
            </Switch>
          </Field>
          <TextProcessingSceneField scene="recording" asrModel={asr} model={mt} disabled={!!progress} />
        </FieldGroup>
        {cloudNotice && <FieldDescription>{cloudNotice}</FieldDescription>}
      </CardContent>
    </Card>
  </div>
}
