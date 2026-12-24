import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { stores } from '@/store'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { SessionSetupDialog, type SetupDraft } from './SessionSetupDialog'
import type { AvailableModels } from '@/available-models'

const state = vi.hoisted(() => ({ catalog: { asr: [], mt: [], tts: [], ocr: [], llm: [] } as AvailableModels }))
vi.mock('@/available-models', async importOriginal => ({ ...await importOriginal<typeof import('@/available-models')>(), useAvailableModels: () => state.catalog }))
vi.mock('../settings/SettingsControls', () => ({
  SettingSwitch: ({ ariaLabel, isSelected, onChange }: { ariaLabel: string; isSelected: boolean; onChange(value: boolean): void }) =>
    <button role="switch" aria-label={ariaLabel} aria-checked={isSelected} onClick={() => onChange(!isSelected)} />,
}))
const initialSettings = stores.settings.getState()
const initialModels = stores.models.getState()
const draft: SetupDraft = { title: '' }
beforeEach(() => {
  state.catalog = { asr: [{ binding: 'resource:new', name: 'Loaded recognition', kind: 'asr', origin: 'gateway', free: true, sourceLanguages: ['auto', 'en'] }], mt: [], tts: [], ocr: [], llm: [] }
  stores.settings.setState({ settings: {
    ...DEFAULT_SETTINGS,
    uiLanguage: 'zh-CN',
    realtime: { ...DEFAULT_SETTINGS.realtime, quickS2sModel: null },
    recognition: { ...DEFAULT_SETTINGS.recognition, modelId: 'sense-voice-small', sourceLanguage: 'en' },
    translation: { ...DEFAULT_SETTINGS.translation, targetLanguage: 'none' },
  } })
  stores.models.setState({ resources: [] })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); stores.settings.setState(initialSettings); stores.models.setState(initialModels) })
const renderDialog = () => {
  const onSubmit = vi.fn()
  const onDraftChange = vi.fn()
  render(<SessionSetupDialog isOpen onOpenChange={vi.fn()} draft={draft} onDraftChange={onDraftChange} devices={[]} language="zh-CN" onSubmit={onSubmit} />)
  return { onSubmit, onDraftChange }
}

it('submits an explicitly selected enabled cloud translation binding and provider', () => {
  state.catalog.mt = [{ binding: 'cloud:mymemory', name: 'MyMemory', kind: 'mt', origin: 'cloud', free: true, targetLanguages: ['zh', 'en'] }]
  const settings = stores.settings.getState().settings!
  stores.settings.setState({ settings: { ...settings, translation: { ...settings.translation, provider: 'mymemory', targetLanguage: 'zh' } } })
  const { onSubmit: submit } = renderDialog()
  fireEvent.click(screen.getByRole('button', { name: '启动' }))
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ translationBinding: 'cloud:mymemory', translationProvider: 'mymemory', targetLanguages: ['zh'] }))
})

it('submits speech settings only for the speech output mode', () => {
  state.catalog.mt = [{ binding: 'cloud:mymemory', name: 'MyMemory', kind: 'mt', origin: 'cloud', free: true, targetLanguages: ['zh', 'en'] }]
  state.catalog.tts = [{ binding: 'resource:tts-model', name: 'Loaded speech model', kind: 'tts', origin: 'gateway', free: true }]
  const settings = stores.settings.getState().settings!
  stores.settings.setState({ settings: {
    ...settings,
    translation: { ...settings.translation, provider: 'mymemory', targetLanguage: 'zh' },
    realtime: { ...settings.realtime, outputMode: 'speech', speechOutputDeviceId: 'web-audio-device' },
    synthesis: { modelId: 'tts-model', voice: 'voice-a' },
  } })
  const { onSubmit: submit } = renderDialog()
  fireEvent.click(screen.getByRole('button', { name: '启动' }))
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    outputMode: 'speech', captionsEnabled: true, speechModelId: 'tts-model', speechVoiceRef: { kind: 'preset', modelBinding: 'resource:tts-model', voiceId: 'voice-a' },
    speechOutputDeviceId: 'web-audio-device', targetLanguages: ['zh'],
  }))
})

it('uses explicitly selected LiveTranslate speech without separate ASR, MT, or TTS models', () => {
  state.catalog = { asr: [], mt: [], tts: [], ocr: [], llm: [] }
  const settings = stores.settings.getState().settings!
  stores.settings.setState({ settings: {
    ...settings,
    recognition: { ...settings.recognition, provider: 'aliyun', aliyunWorkspaceId: 'workspace', aliyunModel: 'qwen3.8-livetranslate-flash-realtime' },
    translation: { ...settings.translation, targetLanguage: 'zh' },
    realtime: { ...settings.realtime, outputMode: 'speech', captionsEnabled: false, quickS2sModel: 'qwen3.5-livetranslate-flash-realtime', workspaceS2sModel: null,
      virtualInputDeviceId: 'recording-endpoint', speechOutputDeviceId: 'chromium-sink' },
  } })
  stores.models.setState({ credentials: { ...initialModels.credentials, 'aliyun-asr': true } })
  const { onSubmit: submit } = renderDialog()
  fireEvent.click(screen.getByRole('button', { name: '启动' }))
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    outputMode: 'speech', captionsEnabled: false, targetLanguages: ['zh'], sourceLanguage: 'en',
    recognitionOptions: expect.objectContaining({ model: 'qwen3.5-livetranslate-flash-realtime' }),
    audioSource: { kind: 'virtualInput', deviceId: 'recording-endpoint' }, speechOutputDeviceId: 'chromium-sink',
  }))
  expect(submit.mock.calls[0][0]).not.toHaveProperty('recognitionBinding')
  expect(submit.mock.calls[0][0]).not.toHaveProperty('speechModelId')
  expect(submit.mock.calls[0][0]).not.toHaveProperty('translationBinding')
})
