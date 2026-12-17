import { EmptyState } from '@/components/ui/empty'
import { useEffect, useRef, useState } from 'react'
import { Box, Plus, Trash2 } from 'lucide-react'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { getBridge } from '@/store'
import { checkCredential } from '@/store/modelStore'
import { normalizeThrownError, restoreIpcError } from '../../../../shared/ipc-error'
import type { ChatGptPlanRequest, ChatGptPlanResult } from '../../../../shared/chatgpt-plan'
import { customCredentialSlot } from '../../../../shared/custom-models'
import { SettingsRow } from '../../settings/SettingsRow'
import { CloudModelListDialog, CloudModelTest } from './CloudModelTools'
import { CloudSourceHeader } from './CloudPreview'
import { useCloudPreviewCopy } from './cloud-preview-copy'
import type { Connection } from './cloud-preview-data'

export function requestChatGptPlan(sourceId: string, action: ChatGptPlanRequest['action']) {
  const request = getBridge()?.app.chatGptPlan
  if (!request) return Promise.reject(new Error('CHATGPT_PLAN_UNAVAILABLE'))
  return request({ sourceId, action })
}

export function ChatGptPlanDetails({ connection, creating, saving, onSave, onCancel }: {
  connection: Connection; creating: boolean; saving: boolean
  onSave: (value: Connection, edit?: 'connection' | 'models') => Promise<void>
  onCancel: () => void
}) {
  const { t } = useI18n()
  const copy = useCloudPreviewCopy()
  const continueWith = t('chatGptPlan.continueWith')
  const accountLabel = t('chatGptPlan.accountLabel')
  const disconnected = t('chatGptPlan.disconnected')
  const authorize = t('chatGptPlan.authorize')
  const disconnect = t('chatGptPlan.disconnect')
  const waiting = t('chatGptPlan.waiting')
  const failed = t('chatGptPlan.failed')
  const declined = t('chatGptPlan.declined')
  const localOnly = t('chatGptPlan.localOnly')
  const noModels = t('chatGptPlan.noModels')
  const [draft, setDraft] = useState(connection)
  const draftRef = useRef(draft)
  const [savingIdentity, setSavingIdentity] = useState(false)
  const [account, setAccount] = useState<ChatGptPlanResult['account']>()
  const [models, setModels] = useState<ChatGptPlanResult['models']>()
  const [busy, setBusy] = useState<ChatGptPlanRequest['action']>()
  const [notice, setNotice] = useState('')
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [removal, setRemoval] = useState('')
  const id = connection.id

  useEffect(() => {
    let active = true
    void requestChatGptPlan(id, 'status').then(result => { if (active) setAccount(result.account) },
      () => { if (active) setNotice(failed) })
    return () => { active = false; void requestChatGptPlan(id, 'cancel').catch(() => undefined) }
  }, [id, failed])

  const run = async (action: 'sign-in' | 'disconnect' | 'models') => {
    setBusy(action)
    setNotice('')
    try {
      const result = await requestChatGptPlan(id, action)
      if (action === 'sign-in') {
        setAccount(result.account)
        setNeedsSignIn(false)
        if (creating && result.account) await onSave(draftRef.current)
        await checkCredential(customCredentialSlot(id))
      } else if (action === 'disconnect') {
        setAccount(undefined)
        setNeedsSignIn(false)
        if (!result.revocationConfirmed) setNotice(localOnly)
        await checkCredential(customCredentialSlot(id))
      } else if (result.models?.length) setModels(result.models)
      else setNotice(noModels)
    } catch (error) {
      const { code } = normalizeThrownError(restoreIpcError(error))
      if (code === 'CHATGPT_SIGN_IN_REQUIRED') setNeedsSignIn(true)
      if (code !== 'CHATGPT_SIGN_IN_CANCELLED') setNotice(code === 'CHATGPT_SIGN_IN_DENIED' ? declined : failed)
    } finally { setBusy(undefined) }
  }

  const signIn = <Button disabled={!!busy || saving} size="sm" onClick={() => void run('sign-in')}>
    {account && !account.authorized ? authorize : continueWith}
  </Button>

  return <div className="model-settings">
    <CloudSourceHeader connection={creating ? draft : connection} disabled={!!busy || saving || savingIdentity}
      onIdentityChange={fields => {
        if (creating) {
          draftRef.current = { ...draftRef.current, ...fields }
          setDraft(draftRef.current)
        } else {
          setSavingIdentity(true)
          void onSave({ ...connection, ...fields }, 'connection').catch(() => undefined).finally(() => setSavingIdentity(false))
        }
      }}>
      {creating && <>
        <Button variant="secondary" size="sm" disabled={saving} onClick={onCancel}>{t('common.cancel')}</Button>
        {signIn}
      </>}
    </CloudSourceHeader>
    <div className="settings-group">
      <p className="model-settings__heading type-body font-semibold">{copy('connection')}</p>
      <SettingsRow label={accountLabel}>
        <div className="cpv-actions min-w-0">
          <span className="min-w-0 wrap-anywhere">{account?.email || account?.name || disconnected}</span>
          {!creating && (!account?.authorized || needsSignIn) && signIn}
          {!creating && account && <Button disabled={!!busy || saving} variant="secondary" size="sm" onClick={() => void run('disconnect')}>{disconnect}</Button>}
        </div>
      </SettingsRow>
      {busy === 'sign-in' && <p role="status" className="type-muted">{waiting}</p>}
      {notice && <p role="status" className="type-muted">{notice}</p>}
    </div>
    <section className="cpv-models">
      <div className="model-settings__heading">
        <p className="type-body font-semibold">{copy('models')}</p>
        <Button variant="secondary" size="sm" disabled={creating || !account?.authorized || needsSignIn || !!busy || saving} onClick={() => void run('models')}>
          <Plus data-icon="inline-start" />{copy('addModel')}
        </Button>
      </div>
      {connection.models.length ? <ul>{connection.models.map(model => <li key={model.id}>
        <span className="cpv-model-info type-body">{model.name}</span>
        <div className="cpv-actions">
          {removal === model.id ? <>
            <span className="type-small">{copy('confirmRemoval')}</span>
            <Button variant="secondary" size="sm" onClick={() => setRemoval('')}>{t('common.cancel')}</Button>
            <Button variant="danger" size="sm" disabled={saving} onClick={() => {
              void onSave({ ...connection, models: connection.models.filter(item => item.id !== model.id) }, 'models')
                .then(() => setRemoval('')).catch(() => undefined)
            }}>{t('common.confirm')}</Button>
          </> : <>
            <CloudModelTest connection={connection} model={model} disabled={creating || saving || !account?.authorized || needsSignIn || !!busy} />
            <Button variant="bare" size="icon-sm" disabled={saving} tooltip={t('modelsSettingsUi.deleteModel')} aria-label={t('modelsSettingsUi.deleteModel') + ' ' + model.id} onClick={() => setRemoval(model.id)}><Trash2 /></Button>
            <Switch checked={model.enabled} disabled={saving} aria-label={t('workbench.enable') + ' ' + model.id}
              onCheckedChange={enabled => void onSave({ ...connection,
                models: connection.models.map(item => item.id === model.id ? { ...item, enabled } : item),
              }, 'models').catch(() => undefined)}><SwitchThumb /></Switch>
          </>}
        </div>
      </li>)}</ul> : <EmptyState icon={Box} label={copy('noModels')} />}
    </section>
    {models && <CloudModelListDialog connection={connection} models={models} creating={false} onClose={() => setModels(undefined)}
      onAdd={async added => {
        try {
          await onSave({ ...connection, models: [...connection.models, ...added] }, 'models')
          return true
        } catch { return false }
      }} />}
  </div>
}
