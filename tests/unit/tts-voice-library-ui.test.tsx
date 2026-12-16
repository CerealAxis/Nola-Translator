import { stores } from '../../src/renderer/store'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { VoiceLibraryPage } from '../../src/renderer/features/voices/VoiceLibraryPage'
import { I18nProvider } from '../../src/renderer/i18n'
import { ttsCatalogCapabilities } from '../../src/shared/tts/catalog'
import { ttsLanguageCompatibility } from '../../src/shared/tts/compatibility'
import { TtsResolution } from '../../src/tauri/tts/tts-resolution'
import { notifyError, notifySuccess } from '../../src/renderer/components/primitives/notify'
import { TtsVoiceSelector } from '../../src/renderer/components/tts/TtsVoiceSelector'
vi.hoisted(() => {
  window.matchMedia ??= query => ({
    media: query, matches: false, onchange: null, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })
})
const { api, models } = vi.hoisted(() => ({ api: { list: vi.fn(), capabilities: vi.fn(), compatibility: vi.fn(), save: vi.fn(), preview: vi.fn(), prepare: vi.fn(), audio: vi.fn(), addProviderVoice: vi.fn(), bindings: vi.fn() }, models: { tts: [{ binding: 'cloud:preset', name: 'MiMo' }] } }))
vi.mock('@/store', async original => ({ ...await original<typeof import('../../src/renderer/store')>(), getBridge: () => ({ voices: api }) }))
vi.mock('@/available-models', () => ({ useAvailableModels: () => models }))
vi.mock('@/components/primitives/notify', () => ({ notifyError: vi.fn(), notifyInfo: vi.fn(), notifySuccess: vi.fn() }))
beforeEach(() => {
  stores.settings.setState({ settings: null })
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN')
  api.list.mockResolvedValue([])
  api.compatibility.mockImplementation(async (_binding, _language, refs: unknown[]) => refs.map(ref => ({ ref, compatible: true })))
  api.capabilities.mockImplementation(async binding => ttsCatalogCapabilities('mimo', binding === 'cloud:design' ? 'mimo-v2.5-tts-voicedesign' : 'mimo-v2.5-tts', binding))
  models.tts = [{ binding: 'cloud:preset', name: 'MiMo' }]
})
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks() })
it('shows language badges and omits custom profiles on preset-only MiMo', async () => {
  api.list.mockResolvedValue([{ id: 'draft', name: 'Draft voice', revision: 1 }])
  api.compatibility.mockImplementation(async (_binding, _language, refs: Array<{ kind: string }>) => refs.map(ref =>
    ref.kind === 'engine-default' ? { ref, compatible: true }
      : { ref, compatible: false, code: ref.kind === 'profile' ? 'VOICE_PREPARATION_REQUIRED' : 'VOICE_LANGUAGE_UNSUPPORTED' }))
  render(<I18nProvider readSettings={false}><TtsVoiceSelector modelBinding="cloud:preset" targetLanguage="zh"
    value={{ kind: 'engine-default' }} onChange={() => {}} /></I18nProvider>)
  const user = userEvent.setup()
  await user.click(screen.getByRole('combobox', { name: '音色' }))
  expect((await screen.findAllByText('语言不符')).length).toBeGreaterThan(0)
  expect(screen.getByText('兼容')).toBeInTheDocument()
  expect(screen.queryByText('Draft voice')).not.toBeInTheDocument()
  expect(api.list).not.toHaveBeenCalled()
})
it('shows preparation only on a model that accepts custom voices', async () => {
  api.list.mockResolvedValue([{ id: 'draft', name: 'Draft voice', revision: 1 }])
  api.compatibility.mockImplementation(async (_binding, _language, refs: unknown[]) => refs.map(ref =>
    ({ ref, compatible: false, code: 'VOICE_PREPARATION_REQUIRED' })))
  render(<I18nProvider readSettings={false}><TtsVoiceSelector profilesOnly modelBinding="cloud:design" targetLanguage="zh"
    value={{ kind: 'engine-default' }} onChange={() => {}} /></I18nProvider>)
  await userEvent.setup().click(screen.getByRole('combobox', { name: '音色' }))
  expect(await screen.findByText('Draft voice')).toBeInTheDocument()
  expect(screen.getByText('待准备')).toBeInTheDocument()
})
it('rejects a saved custom profile on preset-only MiMo before checking its preparation', async () => {
  const binding = 'cloud:preset'
  const profile = vi.fn()
  const runtime = new TtsResolution({
    capabilities: async () => ttsCatalogCapabilities('mimo', 'mimo-v2.5-tts', binding),
    profile, asset: vi.fn(), bindings: vi.fn(), scopeId: 'test',
  })
  await expect(runtime.resolve({ schemaVersion: 1, requestId: '00000000-0000-4000-8000-000000000001', modelBinding: binding,
    voiceRef: { kind: 'profile', profileId: 'draft' }, text: 'Hello', targetLanguage: 'en' }))
    .rejects.toMatchObject({ code: 'VOICE_CONDITIONING_UNSUPPORTED' })
  expect(profile).not.toHaveBeenCalled()
})
it('recognizes MiMo presets against each output language', () => {
  const capabilities = ttsCatalogCapabilities('mimo', 'mimo-v2.5-tts', 'cloud:preset')
  for (const [names, supported, unsupported] of [
    [['冰糖', '茉莉', '苏打', '白桦'], 'zh-CN', 'en'],
    [['Mia', 'Chloe', 'Milo', 'Dean'], 'en', 'zh-CN'],
  ] as const) {
    for (const name of names) {
      const voice = capabilities.presetVoices.find(preset => preset.name === name)
      expect(voice).toBeDefined()
      expect(ttsLanguageCompatibility(capabilities, supported, voice)).toBe('compatible')
      expect(ttsLanguageCompatibility(capabilities, unsupported, voice)).toBe('incompatible')
    }
  }
})
it('uses the selected voice language for preview without a second language picker', async () => {
  api.preview.mockResolvedValue('data:audio/wav;base64,UklGRg==')
  render(<I18nProvider readSettings={false}><VoiceLibraryPage /></I18nProvider>)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: '试听 Mia' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Mia' }))
  expect(dialog.queryByRole('combobox', { name: '目标语言' })).not.toBeInTheDocument()
  await user.type(dialog.getByRole('textbox', { name: '试听文本' }), 'Hello')
  await user.click(dialog.getByRole('button', { name: '生成试听' }))
  await waitFor(() => expect(api.preview).toHaveBeenCalledWith('cloud:preset',
    { kind: 'preset', modelBinding: 'cloud:preset', voiceId: 'Mia' }, 'Hello', 'en'))
})
it('saves a design in a dialog without synthesis or preparation', async () => {
  models.tts.push({ binding: 'cloud:design', name: 'MiMo Design' })
  api.save.mockImplementation(async profile => profile)
  render(<I18nProvider readSettings={false}><VoiceLibraryPage /></I18nProvider>)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('combobox', { name: '合成模型' }))
  await user.click(await screen.findByRole('option', { name: 'MiMo Design' }))
  await user.click(await screen.findByRole('button', { name: '设计音色' }))
  const editor = within(screen.getByRole('dialog', { name: '设计音色' }))
  expect(editor.queryByRole('combobox', { name: '默认试听语言' })).not.toBeInTheDocument()
  await user.type(editor.getByRole('textbox', { name: '名称' }), '旁白')
  await user.type(editor.getByRole('textbox', { name: '音色描述' }), '温和、清晰的声音')
  expect(screen.queryAllByTestId('voice-tile')).toHaveLength(0)
  await user.click(editor.getByRole('button', { name: '保存音色' }))
  await waitFor(() => expect(notifySuccess).toHaveBeenCalledWith('音色已保存'))
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ kind: 'design', name: '旁白', representations: [expect.objectContaining({ authoringModelBinding: 'cloud:design' })] }), undefined)
  expect(api.preview).not.toHaveBeenCalled()
  expect(api.prepare).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('uses the shared Assistant UI player for an existing recording without synthesis', async () => {
  const now = new Date().toISOString()
  api.list.mockResolvedValue([{ schemaVersion: 1, id: 'recorded', revision: 1, name: 'Recorded', kind: 'clone', primaryReferenceAssetId: 'asset',
    representations: [{ kind: 'reference-audio', assetId: 'asset' }], createdAt: now, updatedAt: now }])
  api.bindings.mockResolvedValue([])
  api.audio.mockResolvedValue('data:audio/wav;base64,UklGRg==')
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  render(<I18nProvider readSettings={false}><VoiceLibraryPage /></I18nProvider>)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: '试听 Recorded' }))
  const player = within(screen.getByRole('dialog', { name: 'Recorded' }))
  expect(player.queryByText('0.5x')).not.toBeInTheDocument()
  const playButton = await player.findByRole('button', { name: 'Play Recorded' })
  expect(player.getByRole('textbox', { name: '试听文本' }).compareDocumentPosition(playButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await user.click(playButton)
  await waitFor(() => expect(play).toHaveBeenCalled())
  expect(await player.findByRole('button', { name: 'Pause Recorded' })).toBeVisible()
  expect(api.audio).toHaveBeenCalledWith('asset')
  expect(api.preview).not.toHaveBeenCalled()
  expect(api.prepare).not.toHaveBeenCalled()
})
