import { useEffect } from 'react'
import { FolderOpen, LoaderCircle, TriangleAlert } from 'lucide-react'

import { SettingsRow } from '../SettingsRow'
import { notifySuccess, notifyWarning } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useI18n } from '@/i18n'
import { actions, stores, useStore } from '@/store'
import { reportSettingsFailure } from '../settingsErrorChannel'
import { SettingGroup } from '../SettingsPage'
import type { SettingsPanelProps } from '../SettingsPage'
import { OfflineResources } from '../../offline'
import { DesktopDataGroup } from '../DesktopDataGroup'

export function StorageTab({ settings }: SettingsPanelProps) {
  const { t } = useI18n()
  const storage = useStore(stores.settings, (state) => state.storage)
  const busy = useStore(stores.settings, (state) => state.storageBusy)

  const chooseFolderLabel = t('desktopData.chooseFolder')

  useEffect(() => {
    // A failed refresh is recorded in the store's error field rather than rejected, and a
    // successful one clears that field.
    void actions.settings.refreshStorage().then(() => {
      const failure = stores.settings.getState().error
      if (failure === null) return
      reportSettingsFailure(t('settings.storageRefreshFailed'), failure)
    })
  }, [t])

  return (
    <div className="settings-panel">
      <DesktopDataGroup settings={settings} migrationPending={storage?.restartRequired === true}
        location={activeRoot => <SettingGroup legend={t('desktopData.locationTitle')}>
        <SettingsRow label={t('modelsSettingsUi.dataFolder')} desc={t('modelsSettingsUi.dataFolderDescription')} descriptionTooltip>
          <InputGroup className="settings-path-input">
            <InputGroupInput readOnly aria-label={t('modelsSettingsUi.dataFolder')}
              value={(storage?.restartRequired ? storage.configuredPath : activeRoot ?? storage?.activePath) ?? ''} />
            <InputGroupAddon align="inline-end">
              <Button variant="bare" size="icon-sm" disabled={busy}
                aria-label={chooseFolderLabel} tooltip={chooseFolderLabel}
                onClick={() => {
                  void actions.settings.chooseStorageDirectory().then(chosen => {
                    if (chosen?.restartRequired) notifyWarning(t('modelsSettingsUi.dataFolderWillMove'))
                  }).catch(() => undefined)
                }}>
                {busy ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
                  : <FolderOpen aria-hidden="true" />}
              </Button>
            </InputGroupAddon>
          </InputGroup>
        </SettingsRow>

        {storage?.restartRequired && (
          <div className="flex flex-col gap-3 p-4">
            <div role="alert" className="flex items-start gap-3 rounded-nola-ui-lg bg-warning-soft px-4 py-3 text-warning-soft-foreground">
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              <div className="flex min-w-0 flex-col gap-1">
                <p className="type-body font-semibold">{t('settings.restartRequired')}</p>
                <p className="type-muted">{t('errors.storageChangedAction')}</p>
              </div>
            </div>
            <div>
              <Button
                variant="default"
                size="sm"
                disabled={busy}
                onClick={() => {
                  void actions.settings
                    .restartAppForStorage()
                    .then(() => notifySuccess(t('common.done')))
                    .catch(() => undefined)
                }}
              >
                {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
                {t('settings.restartNow')}
              </Button>
            </div>
          </div>
        )}
      </SettingGroup>} />
      <OfflineResources />
    </div>
  )
}

