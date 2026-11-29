import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NolaBridge } from '@/bridge'
import { DEFAULT_SETTINGS } from '../../../shared/settings'
import { DEFAULT_MEETING_MODE } from '../../../shared/meeting-mode'
import * as store from '@/store'
import { notifyError } from '@/components/primitives/notify'
import { MeetingModePage } from './MeetingModePage'
import type { SettingSelectProps } from '../settings/SettingsPage'
import type { AvailableModels } from '@/available-models'

vi.mock('@/components/primitives/notify', () => ({ notifyError: vi.fn() }))

const models = vi.hoisted(() => ({ catalog: { asr: [], mt: [], tts: [], llm: [], ocr: [] } as AvailableModels }))
vi.mock('@/available-models', async importOriginal => ({ ...await importOriginal<typeof import('@/available-models')>(), useAvailableModels: () => models.catalog, useGatewaySnapshot: () => ({ state: 'running' }) }))

vi.mock('../settings/SettingsPage', () => ({ SettingSelect: ({ id, value, options, onChange, ariaLabel, isDisabled }: SettingSelectProps) =>
  <select id={id} value={value} disabled={isDisabled} aria-label={ariaLabel} onChange={event => onChange(event.target.value)}>
    {options.map(option => <option key={option.value} value={option.value} disabled={option.isDisabled}>{option.label}</option>)}
  </select> }))

const mode = { ...DEFAULT_MEETING_MODE, microphoneId: 'mic', headphonesId: 'ears', uplinkOutputId: 'up', downlinkInputId: 'down' }
const devices = [
  { deviceId: 'mic', kind: 'microphone', name: 'Studio mic', isDefault: true },
  { deviceId: 'ears', kind: 'systemOutput', name: 'Headphones', isDefault: true },
  { deviceId: 'up', kind: 'systemOutput', name: 'CABLE-A Input (VB-Audio Cable A)', isDefault: false },
  { deviceId: 'up-capture', kind: 'microphone', name: 'CABLE-A Output (VB-Audio Cable A)', isDefault: false },
  { deviceId: 'down-render', kind: 'systemOutput', name: 'CABLE-B Input (VB-Audio Cable B)', isDefault: false },
  { deviceId: 'down', kind: 'microphone', name: 'CABLE-B Output (VB-Audio Cable B)', isDefault: false },
] as const
const initialSettings = store.stores.settings.getState()
const initialModels = store.stores.models.getState()
const start = vi.fn()

beforeEach(() => {
  models.catalog = {
    asr: [{ binding: 'resource:asr', name: 'ASR', kind: 'asr', origin: 'gateway', free: true, sourceLanguages: ['auto', 'zh', 'en', 'ja'] }],
    mt: [{ binding: 'resource:mt', name: 'MT', kind: 'mt', origin: 'gateway', free: true, sourceLanguages: ['auto', 'zh', 'en', 'ja'], targetLanguages: ['zh', 'en', 'ja'] }],
    tts: [{ binding: 'resource:tts', name: 'TTS', kind: 'tts', origin: 'gateway', free: true, targetLanguages: ['zh', 'en', 'ja'] }],
    ocr: [], llm: [],
  }
  store.stores.settings.setState({ settings: { ...DEFAULT_SETTINGS, uiLanguage: 'zh-CN', meetingMode: mode } })
  store.stores.models.setState({ devices: [...devices] })
  vi.spyOn(store.actions.models, 'probeAudioDevices').mockResolvedValue([...devices])
  vi.spyOn(store.actions.settings, 'updateSettings').mockResolvedValue()
  start.mockReset().mockResolvedValue({ state: 'running', passthroughActive: false })
  vi.spyOn(store, 'getBridge').mockReturnValue({ meetingMode: {
    snapshot: async () => ({ state: 'idle', passthroughActive: false }),
    onChanged: () => () => undefined,
    start,
    stop: async () => ({ state: 'idle', passthroughActive: false }),
  } } as unknown as NolaBridge)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); store.stores.settings.setState(initialSettings); store.stores.models.setState(initialModels) })
const ready = async () => {
  await act(async () => { render(<MeetingModePage />) })
  const refresh = screen.getByText('刷新设备', { selector: 'button' })
  expect(refresh).toHaveRole('button')
  expect(refresh).toHaveAccessibleName('刷新设备')
  expect(refresh).toBeEnabled()
}

it('supports receive-only application audio without a cable or microphone', async () => {
  const receive = { ...mode, uplinkEnabled: false, downlinkSource: 'application' as const, applicationId: 'process:call', microphoneId: '', uplinkOutputId: '', downlinkInputId: '' }
  store.stores.settings.setState({ settings: { ...DEFAULT_SETTINGS, uiLanguage: 'zh-CN', meetingMode: receive } })
  store.stores.models.setState({ devices: [{ deviceId: 'ears', kind: 'systemOutput', name: 'Headphones', isDefault: true }, { deviceId: 'process:call', kind: 'processAudio', name: 'Meeting app', isDefault: false }] })
  await ready()
  expect(screen.getByRole('button', { name: '开始会议口译' })).toBeEnabled()
})


it('selects application or device input in one field and passes the corresponding route', async () => {
  store.stores.models.setState({ devices: [...devices, { deviceId: 'process:call', kind: 'processAudio', name: 'Teams', isDefault: false }] })
  await ready()
  const input = screen.getAllByRole('combobox', { name: '输入声源' })[1]
  fireEvent.change(input, { target: { value: 'application:process:call' } })
  expect(input).toHaveValue('application:process:call')
  fireEvent.change(input, { target: { value: 'device:down' } })
  expect(input).toHaveValue('device:down')
  fireEvent.change(input, { target: { value: 'application:process:call' } })
  fireEvent.click(screen.getByRole('button', { name: '开始会议口译' }))
  await waitFor(() => expect(start).toHaveBeenCalledWith(expect.objectContaining({ downlinkSource: 'application', applicationId: 'process:call' })))
})
