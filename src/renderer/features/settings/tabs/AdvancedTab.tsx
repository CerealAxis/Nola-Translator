import { SettingsRow } from '../SettingsRow'
import { PROTOCOL_VERSION } from '@/bridge'
import { StatusPill } from '@/components/primitives'
import { Button } from '@/components/ui/button'
import type { StatusPillTone } from '@/components/primitives'
import { useI18n } from '@/i18n'
import type { TranslationKey } from '@/i18n'
import { openLogs, stores, useStore } from '@/store'
import type { EngineStatus } from '@/store'
import { SettingGroup } from '../SettingsControls'

/**
 * Engine state, keyed exhaustively: a new `EngineStatus` fails to compile here instead of
 * falling through to a catch-all label. Same intent as `sessionStore`'s
 * `ENGINE_PROCESS_STATE_TO_UI`.
 */
const ENGINE_STATUS_ROW: Record<EngineStatus, { label: TranslationKey; tone: StatusPillTone }> = {
  idle: { label: 'titleBar.engineIdle', tone: 'neutral' },
  booting: { label: 'titleBar.engineStarting', tone: 'warning' },
  ready: { label: 'titleBar.engineReady', tone: 'success' },
  recovering: { label: 'titleBar.engineRecovering', tone: 'warning' },
  failed: { label: 'titleBar.engineFailed', tone: 'danger' },
}

export function EngineDiagnostics() {
  const { t } = useI18n()
  const engineVersion = useStore(stores.models, (state) => state.engineVersion)
  const engineStatus = useStore(stores.session, (state) => state.engineStatus)
  const storage = useStore(stores.settings, (state) => state.storage)
  const engineRow = ENGINE_STATUS_ROW[engineStatus]

  return (
    <div className="settings-panel">
      <SettingGroup legend={t('settings.groupEngine')}>
        <SettingsRow label={t('settings.engineStatus')}>
          <StatusPill label={t(engineRow.label)} tone={engineRow.tone} />
          {engineStatus !== 'ready' && <>
            <Button variant="secondary" size="sm" onClick={() => void openLogs().catch(() => undefined)}>{t('startup.logs')}</Button>
            <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>{t('errors.pageCrashedAction')}</Button>
          </>}
        </SettingsRow>
        <CodeRow label={t('settings.engineVersion')} value={engineVersion ?? '-'} />
        <CodeRow label={t('settings.enginePath')} value={storage?.activePath ?? '-'} />
        <CodeRow label={t('settings.protocolVersion')} value={String(PROTOCOL_VERSION)} />
      </SettingGroup>
    </div>
  )
}

function CodeValue({ value }: { value: string }) {
  return (
    <span className="settings-code rounded-md border border-border px-3 py-1">
      <span className="settings-code type-body text-foreground">{value}</span>
    </span>
  )
}

function CodeRow({ label, value }: { label: string; value: string }) {
  return (
    <SettingsRow label={label}>
      <CodeValue value={value} />
    </SettingsRow>
  )
}

