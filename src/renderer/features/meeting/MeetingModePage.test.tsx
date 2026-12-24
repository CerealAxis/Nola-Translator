import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NolaBridge } from '@/bridge'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { DEFAULT_MEETING_MODE } from '../../../shared/meeting-mode'
import * as store from '@/store'
import { MeetingModePage } from './MeetingModePage'
import { MeetingReader } from './MeetingReader'
import { notifyError } from '@/components/primitives/notify'
import type { SettingSelectProps } from '../settings/SettingsControls'
import type { AvailableModels } from '@/available-models'
import { buildAvailableModels, gatewayAvailabilityIssue, modelAvailabilityLabel } from '@/available-models'
import type { ModelGatewaySnapshot } from '../../../shared/model-gateway'
import type { ResourceRecord } from '../../../shared/contracts'

vi.mock('@/components/primitives/notify', () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }))

const models = vi.hoisted(() => ({ catalog: { asr: [], mt: [], tts: [], llm: [], ocr: [] } as AvailableModels }))
vi.mock('@/available-models', async importOriginal => ({ ...await importOriginal<typeof import('@/available-models')>(), useAvailableModels: () => models.catalog, useGatewaySnapshot: () => ({ state: 'stopped' }) }))

vi.mock('../settings/SettingsControls', async importOriginal => ({
  ...await importOriginal<typeof import('../settings/SettingsControls')>(),
  SettingSelect: ({ id, value, options, onChange, ariaLabel, isDisabled }: SettingSelectProps) =>
  <select id={id} value={value} disabled={isDisabled} aria-label={ariaLabel} onChange={event => onChange(event.target.value)}>
    {options.map(option => <option key={option.value} value={option.value} disabled={option.isDisabled}>{option.label}</option>)}
  </select> }))

const mode = { ...DEFAULT_MEETING_MODE, microphoneId: 'mic', headphonesId: 'ears', applicationId: 'process:call' }
const settings = {
  ...DEFAULT_SETTINGS,
  uiLanguage: 'zh-CN' as const,
  modelGateway: {
    ...DEFAULT_SETTINGS.modelGateway, asr: true, mt: true, tts: true,
    asrModel: 'resource:qwen3-asr-1.7b-hf', mtModel: 'resource:hy-mt2-1.8b-q4-k-m', ttsModel: 'resource:tts',
  },
  modelPolicy: {
    enabled: { 'asr:resource:qwen3-asr-1.7b-hf': true, 'mt:resource:hy-mt2-1.8b-q4-k-m': true, 'tts:resource:tts': true },
    defaults: {},
    selections: { asr: 'resource:qwen3-asr-1.7b-hf', mt: 'resource:hy-mt2-1.8b-q4-k-m', tts: 'resource:tts' },
  },
}
const installed = { description: '', languages: ['zh', 'en'], installed: true, installedBytes: 1, state: 'idle', cancellable: false } as const
const resources: ResourceRecord[] = [
  { ...installed, languages: [...installed.languages], resourceId: 'qwen3-asr-1.7b-hf', kind: 'recognitionModel', provider: 'qwen3-asr', name: 'Qwen3-ASR' },
  { ...installed, languages: [...installed.languages], resourceId: 'hy-mt2-1.8b-q4-k-m', kind: 'translationModel', provider: 'hy-mt2', name: 'Hy-MT2' },
  { ...installed, languages: [...installed.languages], resourceId: 'tts', kind: 'ttsModel', provider: 'tts', name: 'TTS' },
]
const devices = [
  { deviceId: 'mic', kind: 'microphone', name: 'Studio mic', isDefault: true },
  { deviceId: 'ears', kind: 'systemOutput', name: 'Headphones', isDefault: true },
  { deviceId: 'up', kind: 'systemOutput', name: 'CABLE-A Input (VB-Audio Cable A)', isDefault: false },
  { deviceId: 'up-capture', kind: 'microphone', name: 'CABLE-A Output (VB-Audio Cable A)', isDefault: false },
  { deviceId: 'down-render', kind: 'systemOutput', name: 'CABLE-B Input (VB-Audio Cable B)', isDefault: false },
  { deviceId: 'down', kind: 'microphone', name: 'CABLE-B Output (VB-Audio Cable B)', isDefault: false },
] as const
const standardCable = [
  { deviceId: 'standard-playback', kind: 'systemOutput', name: 'CABLE Input (VB-Audio Virtual Cable)', isDefault: false },
  { deviceId: 'standard-mic', kind: 'microphone', name: 'CABLE Output (VB-Audio Virtual Cable)', isDefault: false },
] as const
const initialSettings = store.stores.settings.getState()
const initialModels = store.stores.models.getState()
const initialSession = store.stores.session.getState()
const initialHash = window.location.hash
const start = vi.fn()

beforeEach(() => {
  models.catalog = {
    asr: [],
    mt: [],
    tts: [{ binding: 'resource:tts', name: 'TTS', kind: 'tts', origin: 'gateway', free: true, targetLanguages: ['zh', 'en', 'ja'] }],
    ocr: [], llm: [],
  }
  store.stores.settings.setState({ settings: { ...settings, meetingMode: mode } })
  store.stores.models.setState({ devices: [...devices], resources })
  vi.spyOn(store.actions.models, 'probeAudioDevices').mockResolvedValue([...devices])
  vi.spyOn(store.actions.settings, 'updateSettings').mockResolvedValue()
  start.mockReset().mockResolvedValue({ state: 'running', passthroughActive: false })
  vi.spyOn(store, 'getBridge').mockReturnValue({ app: {},
    events: { onOverlayVisibilityChanged: () => () => undefined }, overlay: { getVisibility: async () => false },
    meetingMode: {
    snapshot: async () => ({ state: 'idle', passthroughActive: false }),
    onChanged: () => () => undefined,
    start,
    stop: async () => ({ state: 'idle', passthroughActive: false }),
  } } as unknown as NolaBridge)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); store.stores.settings.setState(initialSettings); store.stores.models.setState(initialModels); store.stores.session.setState({ meeting: initialSession.meeting }); window.location.hash = initialHash })
const ready = async () => {
  await act(async () => { render(<MeetingModePage />) })
  expect(store.actions.models.probeAudioDevices).toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: '刷新设备' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: '快捷键设置' })).not.toBeInTheDocument()
}

it('shows caption output switches in settings and moves the overlay action to the live footer', async () => {
  const show = vi.spyOn(store.actions.settings, 'showOverlay').mockResolvedValue(true)
  await ready()
  expect(screen.queryByRole('button', { name: '悬浮字幕' })).not.toBeInTheDocument()
  const obs = screen.getByRole('region', { name: 'OBS 字幕流' })
  const sharing = screen.getByRole('region', { name: '分享字幕' })
  expect(obs.parentElement).toBe(sharing.parentElement)
  expect(obs).toContainElement(screen.getByRole('switch', { name: 'OBS 字幕流' }))
  expect(sharing).toContainElement(screen.getByRole('switch', { name: '分享字幕' }))
  expect(screen.getByRole('switch', { name: '分享字幕' })).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(screen.getByRole('tab', { name: '仅译音' }))
  expect(screen.queryByRole('region', { name: 'OBS 字幕流' })).not.toBeInTheDocument()
  expect(screen.queryByRole('region', { name: '分享字幕' })).not.toBeInTheDocument()
  cleanup()
  store.stores.session.setState({ meeting: { state: 'running', meetingId: 'test-meeting', passthroughActive: false } })
  await act(async () => { render(<MeetingReader />) })
  const overlay = screen.getByRole('button', { name: '悬浮字幕' })
  expect(overlay.closest('footer')).toBeTruthy()
  expect(screen.getByRole('button', { name: '设置' }).closest('footer')).toBe(overlay.closest('footer'))
  fireEvent.click(overlay)
  await waitFor(() => expect(show).toHaveBeenCalledWith('workspace'))
  act(() => store.stores.session.setState({ meeting: {
    state: 'running', meetingId: 'test-meeting', passthroughActive: false, captionsEnabled: false,
  } }))
  expect(screen.queryByRole('button', { name: '悬浮字幕' })).not.toBeInTheDocument()
  expect(notifyError).not.toHaveBeenCalled()
})

it('returns to meeting settings when an active meeting finishes', async () => {
  window.location.hash = '#/meeting/live'
  const meeting = { state: 'running', meetingId: 'test-meeting', passthroughActive: false } as const
  store.stores.session.setState({ meeting })
  await act(async () => { render(<MeetingReader />) })
  act(() => store.stores.session.setState({ meeting: { ...meeting, state: 'stopping' } }))
  expect(window.location.hash).toBe('#/meeting/live')
  act(() => store.stores.session.setState({ meeting: { ...meeting, state: 'idle' } }))
  expect(window.location.hash).toBe('#/meeting')
})

it('supports receive-only application audio without a cable or microphone', async () => {
  const receive = { ...mode, uplinkEnabled: false, applicationId: 'process:call', microphoneId: '' }
  store.stores.settings.setState({ settings: { ...settings, meetingMode: receive } })
  store.stores.models.setState({ devices: [{ deviceId: 'ears', kind: 'systemOutput', name: 'Headphones', isDefault: true }, { deviceId: 'process:call', kind: 'processAudio', name: 'Meeting app', isDefault: false }] })
  await ready()
  expect(screen.queryByRole('combobox', { name: '发送音色' })).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: '麦克风' })).not.toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: '接收音色' })).toBeEnabled()
  expect(screen.getByRole('button', { name: '启动' })).toBeEnabled()
})

it('hides inactive direction controls and restores their selections when switching back', async () => {
  store.stores.models.setState({ devices: [...devices,
    { deviceId: 'process:call', kind: 'processAudio', name: 'Teams', isDefault: false },
  ] })
  await ready()
  expect(screen.queryByRole('heading', { name: '字幕与原声' })).not.toBeInTheDocument()
  expect(screen.getByRole('switch', { name: '讲话人区别' })).toBeEnabled()
  expect(screen.getByRole('combobox', { name: '字幕范围' })).toBeEnabled()

  const direction = screen.getByRole('combobox', { name: '翻译方向' })
  const routingHelp = screen.getByRole('button', { name: '虚拟麦克风, 说明' })
  act(() => routingHelp.focus())
  expect(await screen.findByRole('tooltip')).toHaveTextContent('请在会议软件的音频设置中，将此设备选为麦克风。')
  fireEvent.change(direction, { target: { value: 'downlink' } })
  expect(screen.queryByRole('combobox', { name: '麦克风' })).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: '虚拟麦克风' })).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: '发送音色' })).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: '字幕范围' })).not.toBeInTheDocument()

  fireEvent.change(direction, { target: { value: 'uplink' } })
  expect(screen.getByRole('combobox', { name: '麦克风' })).toHaveValue('mic')
  expect(screen.queryByRole('combobox', { name: '进程选择' })).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: '输出设备' })).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: '接收音色' })).not.toBeInTheDocument()

  fireEvent.change(direction, { target: { value: 'both' } })
  expect(screen.getByRole('combobox', { name: '进程选择' })).toHaveValue('process:call')
  expect(screen.getByRole('combobox', { name: '输出设备' })).toHaveValue('ears')
  expect(screen.getByRole('combobox', { name: '字幕范围' })).toBeEnabled()
})

it.each([
  [{ microphoneId: '', applicationId: '' }, '请选择麦克风。'],
  [{ applicationId: 'process:missing' }, '请选择会议应用。'],
  [{ headphonesId: '' }, '请选择输出设备。'],
  [{ uplinkEnabled: false, downlinkEnabled: false }, '请开启至少一个口译方向。'],
  [{ remoteLanguage: 'zh' }, '请选择两种不同语言。'],
] as const)('reports the first unmet meeting requirement with the public gateway stopped', async (patch, message) => {
  store.stores.settings.setState({ settings: { ...settings, meetingMode: { ...mode, ...patch } } })
  store.stores.models.setState({ devices: [...devices,
    { deviceId: 'process:call', kind: 'processAudio', name: 'Teams', isDefault: false },
  ] })
  await ready()
  fireEvent.click(screen.getByRole('button', { name: '启动' }))
  expect(notifyError).toHaveBeenCalledWith(message)
  expect(start).not.toHaveBeenCalled()
})

it('keeps cloud configuration separate from public gateway and local service state', () => {
  const direct = { ...settings, modelGateway: { ...settings.modelGateway, loadMode: 'direct' as const } }
  const binding = 'resource:qwen3-asr-1.7b-hf'
  const snapshot: ModelGatewaySnapshot = {
    state: 'starting', address: '', port: 0, connections: 0, activeRequests: 0, requests: [],
    services: {
      asr: { state: 'failed', model: binding, name: 'Qwen3-ASR' },
      mt: { state: 'stopped', model: '', name: '' }, tts: { state: 'stopped', model: '', name: '' },
      llm: { state: 'stopped', model: '', name: '' },
    },
  }
  expect(gatewayAvailabilityIssue(null)).toBe('gatewayUnknown')
  expect(gatewayAvailabilityIssue(snapshot)).toBe('gatewayStarting')
  expect(modelAvailabilityLabel('mt', 'cloud:microsoft', settings, resources, snapshot, true)).toBe('gateway.cloudConfigured')
  expect(modelAvailabilityLabel('asr', binding, direct, resources, snapshot, false)).toBe('gateway.starting')
  snapshot.state = 'running'
  expect(modelAvailabilityLabel('asr', binding, direct, resources, snapshot, false)).toBe('gateway.modelLoadFailed')
  snapshot.services.asr.state = 'pending'
  expect(modelAvailabilityLabel('asr', binding, settings, resources, snapshot, true)).toBe('gateway.pending')
})

it('offers installed and enabled local models on demand with the public gateway off', () => {
  const credentials = store.stores.models.getState().credentials
  const catalog = buildAvailableModels({ settings, resources, credentials, snapshot: null })
  expect(catalog.asr.map(model => model.binding)).toContain('resource:qwen3-asr-1.7b-hf')
  const direct = { ...settings, modelGateway: { ...settings.modelGateway, loadMode: 'direct' as const } }
  expect(buildAvailableModels({ settings: direct, resources, credentials, snapshot: null }).asr).toEqual([])
  expect(buildAvailableModels({ settings, resources: resources.map(resource => ({ ...resource, installed: false })), credentials, snapshot: null }).asr).toEqual([])
})


it.each([
  { available: devices, playback: 'up', microphone: 'CABLE-A Output' },
  { available: devices.filter(device => device.deviceId !== 'up-capture'), playback: 'down-render', microphone: 'CABLE-B Output' },
  { available: [...devices, ...standardCable], playback: 'standard-playback', microphone: 'CABLE Output' },
])('copies the recording endpoint for $playback and filters virtual outputs', async ({ available, playback, microphone }) => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  store.stores.models.setState({ devices: [
    ...available,
    { deviceId: '16ch', kind: 'systemOutput', name: 'CABLE In 16ch (VB-Audio Virtual Cable)', isDefault: false },
    { deviceId: 'a-16ch', kind: 'systemOutput', name: 'CABLE-A In 16ch (VB-Audio Cable A)', isDefault: false },
    { deviceId: 'process:call', kind: 'processAudio', name: 'Teams', isDefault: false },
  ] })
  await ready()
  expect(screen.getByRole('combobox', { name: '发送音色' })).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: '接收音色' })).toBeInTheDocument()
  const name = available.find(device => device.name.startsWith(microphone))?.name
  const virtualMicrophone = screen.getByRole('textbox', { name: '虚拟麦克风' })
  expect(virtualMicrophone).toHaveValue(name)
  expect(virtualMicrophone).toHaveAttribute('readonly')
  fireEvent.click(screen.getByRole('button', { name: '复制名称' }))
  expect(writeText).toHaveBeenCalledWith(name)
  const input = screen.getByRole('combobox', { name: '进程选择' })
  expect(input).toHaveValue('process:call')
  expect(input).not.toHaveTextContent('CABLE-B Output')
  const output = screen.getByRole('combobox', { name: '输出设备' })
  expect(output).toHaveTextContent('Headphones')
  expect(output).not.toHaveTextContent('CABLE')
  fireEvent.click(screen.getByRole('button', { name: '启动' }))
  await waitFor(() => expect(start).toHaveBeenCalledWith(expect.objectContaining({ uplinkOutputId: playback, applicationId: 'process:call' })))
})
