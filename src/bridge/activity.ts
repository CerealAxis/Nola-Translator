import { listen } from '@tauri-apps/api/event'
import { FeatureActivity, type FeatureLease } from './feature-activity'
import type { ModelGatewaySnapshot } from '../shared/model-gateway'
import type { ActiveFeature } from '../shared/feature-activity'
import { resolveUiLanguage } from '../shared/languages'
import { sharingLabels } from '../shared/sharing-labels'
import { desktopDictionaries } from '../shared/i18n/desktop'
import { appNameForLanguage } from '../shared/window-titles'
import type { AppSettings } from '../shared/settings'

type Request = (channel: string, ...args: unknown[]) => Promise<unknown>
const sources = new Map<string, { owner: ActiveFeature; stop: () => Promise<unknown> }>()
const leases = new Map<ActiveFeature, FeatureLease>()
let publish = () => {}
export const activity = new FeatureActivity(() => publish())

export function track(source: string, owner: ActiveFeature, stop?: () => Promise<unknown>) {
  const old = sources.get(source)
  if (old && (!stop || owner !== old.owner)) {
    sources.delete(source)
    if (![...sources.values()].some(s => s.owner === old.owner)) {
      leases.get(old.owner)?.release()
      leases.delete(old.owner)
    }
  }
  if (!stop) return
  sources.set(source, { owner, stop })
  if (activity.has(owner)) return
  const lease = activity.acquire(owner, async () => {
    await Promise.all([...sources.values()].filter(s => s.owner === owner).map(s => s.stop()))
  })
  leases.set(owner, lease)
  lease.running()
}

export async function bootActivity(request: Request) {
  let language = resolveUiLanguage('auto', navigator.language)
  let screen = 'ready'
  let sharing = false
  let queue = Promise.resolve()
  const refresh = () => {
    const dict = desktopDictionaries[language]
    const t = { ...dict.gateway, 'voice-assistant': dict.nav.assistant, meeting: dict.meeting.title, 'screen-translation': dict.screen.title,
      'game-translation': dict.suite.gameTitle, 'comic-translation': dict.suite.comicTitle }
    const snapshot = activity.snapshot()
    const items = [
      { id: 'show', label: t.trayOpen },
      ...(sharing ? [{ id: 'unshare', label: sharingLabels(language).stop }] : []),
      { id: 'voice-assistant', label: dict.nav.assistant },
      { id: 'screen', label: dict.screen.title },
      ...(['running', 'waiting', 'paused'].includes(screen) ? [
        { id: 'toggle', label: screen === 'paused' ? dict.screen.resume : dict.screen.pause },
        { id: 'stop-screen', label: dict.screen.stop },
      ] : []),
      null,
      ...snapshot.activities!.map(({ owner, phase }) => ({ label: t[owner] + ' · ' + t[phase] })),
      ...(!snapshot.owner ? [{ label: t.trayIdle }] : []),
      { id: 'stop', label: t.trayStop, enabled: !!snapshot.owner && snapshot.phase !== 'stopping' },
      null, { id: 'exit', label: t.trayExit },
    ]
    queue = queue.then(async () => {
      await request('tray:update', { title: appNameForLanguage(language), items })
    }).catch(console.error)
  }
  publish = () => {
    const snapshot = activity.snapshot()
    queue = queue.then(async () => { await request('desktop:activity', snapshot) }).catch(console.error)
    refresh()
  }
  const stopScreen = () => request('screen:command', { action: 'stop' })
  await Promise.all([
    listen<string>('tray:command', async ({ payload }) => {
      if (payload === 'stop') await activity.stop()
      if (payload === 'stop-screen') await stopScreen()
      if (payload === 'toggle') await request('screen:command', { action: screen === 'paused' ? 'resume' : 'pause' })
      if (payload === 'unshare') await request('share:command', { action: 'stop' })
    }),
    listen<[AppSettings]>('settings:changed', ({ payload: [value] }) => {
      language = resolveUiLanguage(value.uiLanguage, navigator.language)
      refresh()
    }),
    listen('share:changed', async () => {
      const state = await request('share:command', { action: 'status' }) as { url?: string }
      if (sharing !== !!state.url) { sharing = !!state.url; refresh() }
    }),
    listen<[{ status: string; gameId?: string }]>('screen:changed', ({ payload: [value] }) => {
      if (screen === value.status) return
      screen = value.status
      track('screen', 'screen-translation', !value.gameId && ['running', 'waiting', 'paused', 'starting'].includes(screen) ? stopScreen : undefined)
      refresh()
    }),
    listen<[{ status: string }]>('game:changed', ({ payload: [value] }) => {
      track('game', 'game-translation', ['running', 'paused', 'waiting'].includes(value.status)
        ? () => request('game:command', { action: 'stop' }) : undefined)
    }),
    listen<[{ state: string; surface: string }]>('meeting-mode:changed', ({ payload: [value] }) => {
      track('meeting', value.surface === 'game' ? 'game-translation' : 'meeting',
        value.state === 'running' ? () => request('meeting-mode:stop') : undefined)
    }),
    listen<[ModelGatewaySnapshot]>('model-gateway:changed', ({ payload: [value] }) => {
      track('gateway', 'model-gateway', value.loadMode === 'direct' && ['starting', 'running', 'stopping'].includes(value.state)
        ? () => request('model-gateway:stop') : undefined)
    }),
  ])
  const settings = await request('app:get-settings') as AppSettings
  language = resolveUiLanguage(settings.uiLanguage, navigator.language)
  publish()
}
