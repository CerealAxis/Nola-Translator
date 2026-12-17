import { useState } from 'react'
import { ArrowUpRight, Cloud, Eye, EyeOff } from 'lucide-react'
import Bailian from '@lobehub/icons/es/Bailian/components/Color'
import MiniMax from '@lobehub/icons/es/Minimax/components/Color'
import OpenAI from '@lobehub/icons/es/OpenAI/components/Mono'
import Google from '@lobehub/icons/es/Google/components/Color'
import Microsoft from '@lobehub/icons/es/Microsoft/components/Color'
import Bilibili from '@lobehub/icons/es/Bilibili/components/Color'
import DeepSeek from '@lobehub/icons/es/DeepSeek/components/Color'
import Gemini from '@lobehub/icons/es/Gemini/components/Color'
import Kimi from '@lobehub/icons/es/Kimi/components/Mono'
import myMemoryIcon from '@/assets/mymemory.svg'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useI18n } from '@/i18n'
import type { ResourceRecord } from '../../../shared/contracts'
import { ModelMark } from '../models/modelBrand'
import type { ModelSlot } from './onboarding.store'
import { isOnline, localModelHints, localModelTitle, setupProvider, speechProviders, synthesisProviders, type ServiceDraft, type ServiceDrafts, type SetupConfiguration, type SetupPlan } from './setup-plan'

export interface ServiceProps {
  resources: readonly ResourceRecord[]
  plan: SetupPlan
  configuration: SetupConfiguration
  drafts: ServiceDrafts
  changeDraft: (id: string, patch: ServiceDraft) => void
  change: (slot: ModelSlot, selection: string[]) => void
}

const providers = {
  aliyun: { Logo: Bailian, hint: 'aliyunHint', tag: 'streaming', url: 'https://bailian.console.aliyun.com/cn-beijing?tab=globalset#/efm/api_key' },
  minimax: { Logo: MiniMax, hint: 'minimaxHint', tag: 'segmented', url: 'https://platform.minimaxi.com/console/access?tab=api-keys' },
  'edge-tts': { Logo: Microsoft, hint: 'edgeHint', tag: 'noKey' },
  'openai-tts-api': { Logo: OpenAI, hint: 'openaiSpeechHint', tag: 'api', url: 'https://platform.openai.com/api-keys' },
  'minimax-tts': { Logo: MiniMax, hint: 'minimaxSpeechHint', tag: 'api', url: 'https://platform.minimaxi.com/console/access?tab=api-keys' },
  'gemini-tts': { Logo: Gemini, hint: 'geminiSpeechHint', tag: 'api', url: 'https://aistudio.google.com/app/apikey' },
  mymemory: { Logo: () => <img src={myMemoryIcon} alt="" className="size-5 shrink-0" />, hint: 'memoryHint', tag: 'noKey' },
  microsoft: { Logo: Microsoft, hint: 'microsoftHint', tag: 'noKey' },
  google: { Logo: Google, hint: 'googleHint', tag: 'noKey' },
  'index-translate': { Logo: Bilibili, hint: 'indexHint', tag: 'noKey' },
  openai: { Logo: OpenAI, hint: 'openaiHint', tag: 'api', url: 'https://platform.openai.com/api-keys' },
  deepseek: { Logo: DeepSeek, hint: 'deepseekHint', tag: 'api', url: 'https://platform.deepseek.com/api_keys' },
  moonshot: { Logo: Kimi, hint: 'kimiHint', tag: 'api', url: 'https://platform.kimi.com/console/api-keys' },
  gemini: { Logo: Gemini, hint: 'geminiHint', tag: 'api', url: 'https://aistudio.google.com/app/apikey' },
} as const

function providerId(id: string) {
  const service = id.replace(/^(preset|cloud):/, '').split(':')[0]
  if (service === 'openai-tts-api') return 'openai'
  if (service === 'deepseek-mt') return 'deepseek'
  return service.replace(/-tts$/, '')
}

function providerInfo(id: string) {
  const service = id.replace(/^(preset|cloud):/, '').split(':')[0]
  return Object.hasOwn(providers, service) ? providers[service as keyof typeof providers]
    : providers[providerId(id) as keyof typeof providers]
}

type ServiceSlot = 'asr' | 'mt' | 'tts' | 'llm'

function ServiceCards({ slot, plan, configuration, change, resources }: ServiceProps & { slot: ServiceSlot }) {
  const { t } = useI18n()
  const options = plan.options[slot]
  const current = configuration.defaults[slot]!
  const online = isOnline(current)
  const choices = Object.keys(options)
  const localIds = choices.filter(id => !isOnline(id))
  const cloudIds = choices.filter(isOnline)
  const label = t(`onboarding.modelSlot.${slot}`)
  const [previous, setPrevious] = useState<string>()
  const presets = slot === 'asr' ? speechProviders : slot === 'tts' ? synthesisProviders : []
  const recommended = plan.defaults[slot]
  const fallback = online ? localIds : cloudIds
  const switchSource = () => {
    const next = previous && fallback.includes(previous) ? previous
      : recommended && fallback.includes(recommended) ? recommended : fallback[0]
    if (!next) return
    setPrevious(current)
    change(slot, [next])
  }
  const cards = online ? [...cloudIds] : localIds
  if (online) {
    for (const { service } of presets) {
      if (!cards.includes(`cloud:${service}`) && !cards.includes(`preset:${service}`)) cards.push(`preset:${service}`)
    }
  }
  return <>
    <div className="flex items-center justify-between gap-2">
      <h2 className="type-body font-semibold">{label}</h2>
      <ToggleGroup className="nola-services__source" aria-label={label} value={[online ? 'online' : 'local']}
        onValueChange={values => { if (values[0]) switchSource() }}>
        <ToggleGroupItem value="local" disabled={!localIds.length}>{t('onboarding.sourceLocal')}</ToggleGroupItem>
        <ToggleGroupItem value="online" disabled={!cloudIds.length}>{t('onboarding.sourceOnline')}</ToggleGroupItem>
      </ToggleGroup>
    </div>
    <ToggleGroup className="nola-setup__tiers nola-services__cards" value={[current]} aria-label={label}
      onValueChange={values => { if (values[0]) change(slot, [values[0]]) }}>
      {cards.map(id => {
        const info = providerInfo(id)
        const Logo = info?.Logo ?? Cloud
        const record = online ? undefined : resources.find(resource => resource.resourceId === id)
        const preset = presets.find(item => id === `preset:${item.service}` || id === `cloud:${item.service}`)
        const name = preset?.service === 'aliyun' ? t('onboarding.bailian') : preset?.name ?? options[id]
        const configured = id.includes(':') && !id.startsWith('preset:') && id !== 'cloud:mymemory'
        const tag = !options[id] ? t('onboarding.unsupportedLanguage') : configured ? t('gateway.cloudConfigured')
          : id === recommended ? t('onboarding.recommended') : info && t(`onboarding.${info.tag}`)
        const title = online ? name : localModelTitle(name)
        const hint = online ? slot === 'mt' && providerId(id) === 'deepseek' ? 'deepseekTranslationHint' : info?.hint
          : localModelHints[id as keyof typeof localModelHints]
        const detail = configured && preset ? options[id] : hint ? t(`onboarding.${hint}`) : label
        return <ToggleGroupItem key={id} value={id} disabled={!options[id]}>
          <span className="flex items-center gap-2">
            {record ? <ModelMark record={record} kind={record.kind} size={20} brandColors />
              : <Logo aria-hidden="true" className="size-5" />}
            <span className="type-body font-semibold truncate">{title}</span>
            {tag && <Badge className="ml-auto" variant="secondary" data-recommended={id === recommended}>{tag}</Badge>}
          </span>
          <span className="type-muted text-muted-foreground">{detail}</span>
        </ToggleGroupItem>
      })}
    </ToggleGroup>
  </>
}

function Credentials({ id, draft, change }: {
  id: string
  draft: ServiceDraft
  change: (patch: ServiceDraft) => void
}) {
  const { t } = useI18n()
  const [visible, setVisible] = useState(false)
  const info = providerInfo(id)
  const Logo = info?.Logo ?? Cloud
  const label = t(visible ? 'modelsSettingsUi.hideApiKey' : 'modelsSettingsUi.showApiKey')
  const provider = setupProvider(id)!
  const aliyun = provider.service === 'aliyun'
  return <Card size="sm" className="nola-services__credentials">
    <Field>
      <div className="flex items-center gap-2">
        <Logo aria-hidden="true" className="size-4" />
        <FieldLabel htmlFor={id}>{aliyun ? t('onboarding.bailian') : provider.name} {t('settings.apiKey')}</FieldLabel>
        {info && 'url' in info && <a className="inline-flex items-center gap-1 type-muted text-primary hover:underline"
          href={info.url} target="_blank" rel="noreferrer">{t('onboarding.getKey')}<ArrowUpRight className="size-3.5" aria-hidden="true" /></a>}
      </div>
      <InputGroup>
        <InputGroupInput id={id} type={visible ? 'text' : 'password'} autoComplete="off" spellCheck={false}
          value={draft.key ?? ''} onChange={event => change({ key: event.target.value })} placeholder={t('settings.apiKeyPlaceholder')} />
        <InputGroupAddon align="inline-end">
          <Button variant="bare" size="icon-xs" aria-label={label} aria-pressed={visible} onClick={() => setVisible(!visible)}>
            {visible ? <EyeOff /> : <Eye />}
          </Button>
        </InputGroupAddon>
      </InputGroup>
    </Field>
    {provider.capability === 'LLM' && <Field>
      <FieldLabel htmlFor={id + '-model'}>{t('settings.modelId')}</FieldLabel>
      <Input id={id + '-model'} maxLength={256} autoComplete="off" value={draft.model ?? provider.model}
        onValueChange={model => change({ model })} />
    </Field>}
    {aliyun && <Field>
      <FieldLabel htmlFor="aliyun-workspace">{t('settings.aliyunWorkspace')}</FieldLabel>
      <Input id="aliyun-workspace" autoComplete="off" maxLength={256} value={draft.workspace ?? ''} onValueChange={workspace => change({ workspace })} />
    </Field>}
  </Card>
}

export function ServiceForm(props: ServiceProps) {
  const { t } = useI18n()
  const { configuration, drafts, changeDraft } = props
  const slots = (['asr', 'mt', 'tts', 'llm'] as const).filter(slot => configuration.defaults[slot])
  const shown = new Set<string>()
  return <>{slots.map(slot => {
    const id = configuration.defaults[slot]!
    const needsKey = !!setupProvider(id) && !shown.has(id)
    shown.add(id)
    return <section key={slot} className="nola-services__group" aria-label={t(`onboarding.modelSlot.${slot}`)}>
      <ServiceCards slot={slot} {...props} />
      {needsKey && <Credentials key={id} id={id} draft={drafts[id] ?? {}} change={patch => changeDraft(id, patch)} />}
    </section>
  })}</>
}
