import { Fragment, useState } from 'react'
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
import XiaomiMiMo from '@lobehub/icons/es/XiaomiMiMo/components/Mono'
import myMemoryIcon from '@/assets/mymemory.svg'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useI18n } from '@/i18n'
import type { ResourceRecord } from '../../../shared/contracts'
import { MIMO_TTS_BINDING, MIMO_TTS_MODEL } from '../../../shared/settings'
import { ModelMark } from '../models/modelBrand'
import { templates } from '../models/preview/cloud-preview-data'
import type { ModelSlot } from './onboarding.store'
import { isOnline, localModelHints, localModelTitle, setupProvider, speechProviders, synthesisProviders, validSetupEndpoint, type ServiceDraft, type ServiceDrafts, type SetupConfiguration, type SetupPlan } from './setup-plan'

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
  mimo: { Logo: XiaomiMiMo, hint: 'mimoTtsHint', tag: 'api' },
  'deepseek-tts': { Logo: DeepSeek, hint: 'deepseekSpeechHint', tag: 'api', url: 'https://platform.deepseek.com/api_keys' },
  mymemory: { Logo: () => <img src={myMemoryIcon} alt="" className="size-5 shrink-0" />, hint: 'memoryHint', tag: 'noKey' },
  microsoft: { Logo: Microsoft, hint: 'microsoftHint', tag: 'noKey' },
  google: { Logo: Google, hint: 'googleHint', tag: 'noKey' },
  'index-translate': { Logo: Bilibili, hint: 'indexHint', tag: 'noKey' },
  openai: { Logo: OpenAI, hint: 'openaiHint', tag: 'api', url: 'https://platform.openai.com/api-keys' },
  deepseek: { Logo: DeepSeek, hint: 'deepseekHint', tag: 'api', url: 'https://platform.deepseek.com/api_keys' },
  'deepseek-ocr': { Logo: DeepSeek, hint: 'screenOcrHint', tag: 'api', url: 'https://platform.deepseek.com/api_keys' },
  moonshot: { Logo: Kimi, hint: 'kimiHint', tag: 'api', url: 'https://platform.kimi.com/console/api-keys' },
  gemini: { Logo: Gemini, hint: 'geminiHint', tag: 'api', url: 'https://aistudio.google.com/app/apikey' },
} as const

function providerId(id: string) {
  const service = id.replace(/^(preset|cloud):/, '').split(':')[0]
  if (service === 'openai-tts-api') return 'openai'
  if (service === MIMO_TTS_MODEL) return 'mimo'
  if (service === 'deepseek-mt') return 'deepseek'
  return service.replace(/-tts$/, '')
}

function providerInfo(id: string) {
  const service = id.replace(/^(preset|cloud):/, '').split(':')[0]
  return Object.hasOwn(providers, service) ? providers[service as keyof typeof providers]
    : providers[providerId(id) as keyof typeof providers]
}

function serviceBinding(service: string) {
  return service === 'mimo' ? MIMO_TTS_BINDING : `cloud:${service}`
}

type ServiceSlot = 'asr' | 'mt' | 'tts' | 'llm' | 'ocr'

function ServiceCards({ slot, plan, configuration, change, resources, drafts, changeDraft }: ServiceProps & { slot: ServiceSlot }) {
  const { t } = useI18n()
  const options = plan.options[slot]
  const current = configuration.defaults[slot]!
  const online = isOnline(current)
  const choices = Object.keys(options)
  const localIds = slot === 'ocr' ? plan.screenOcr?.compatible ?? [] : choices.filter(id => !isOnline(id))
  const cloudIds = choices.filter(isOnline)
  const label = t(`onboarding.modelSlot.${slot}`)
  const [previous, setPrevious] = useState<string>()
  const presets = slot === 'asr' ? speechProviders : slot === 'tts' ? synthesisProviders : []
  const recommended = plan.defaults[slot]
  const fallback = online ? localIds : cloudIds
  const switchSource = () => {
    const next = previous && fallback.includes(previous) ? previous
      : recommended && fallback.includes(recommended) ? recommended
        : slot === 'ocr' && online ? plan.screenOcr?.local ?? fallback[0] : fallback[0]
    if (!next) return
    setPrevious(current)
    change(slot, [next])
  }
  const cards = online ? [...cloudIds] : slot === 'ocr' ? plan.screenOcr?.choices ?? [] : localIds
  if (online) {
    for (const { id, service } of presets) {
      const binding = serviceBinding(service)
      if (!cards.includes(binding) && !cards.includes(id)) cards.push(id)
    }
  }
  return <>
    <div className="flex items-center justify-between gap-2">
      <h2 className="type-body font-semibold">{label}</h2>
      <ToggleGroup indicator={false} className="nola-services__source" aria-label={label} value={[online ? 'online' : 'local']}
        onValueChange={values => { if (values[0]) switchSource() }}>
        <ToggleGroupItem value="local" disabled={!localIds.length}>{t('onboarding.sourceLocal')}</ToggleGroupItem>
        <ToggleGroupItem value="online" disabled={!cloudIds.length}>{t('onboarding.sourceOnline')}</ToggleGroupItem>
      </ToggleGroup>
    </div>
    <ToggleGroup indicator={false} className="nola-setup__tiers nola-services__cards" value={[current]} aria-label={label}
      onValueChange={values => { if (values[0]) change(slot, [values[0]]) }}>
      {cards.map(id => {
        const info = providerInfo(id)
        const Logo = info?.Logo ?? Cloud
        const record = online ? undefined : resources.find(resource => resource.resourceId === id)
        const preset = presets.find(item => id === item.id || id === serviceBinding(item.service))
        const name = preset?.service === 'aliyun' ? t('onboarding.bailian') : preset?.name ?? options[id]
        const configured = id.includes(':') && !id.startsWith('preset:') && id !== 'cloud:mymemory'
        const disabled = !options[id] || (!online && slot === 'ocr' && !localIds.includes(id))
        const tag = disabled ? t('onboarding.unsupportedLanguage') : configured ? t('gateway.cloudConfigured')
          : id === recommended ? t('onboarding.recommended') : info && t(`onboarding.${info.tag}`)
        const title = online ? name : localModelTitle(name)
        const engine = !online && name.includes(' · ') ? name.split(' · ')[1] : undefined
        const hint = online ? slot === 'mt' && providerId(id) === 'deepseek' ? 'deepseekTranslationHint'
          : slot === 'asr' && providerId(id) === 'deepseek' ? 'deepseekAsrHint' : info?.hint
          : localModelHints[id as keyof typeof localModelHints]
        const detail = hint === 'mimoTtsHint' ? t('models.mimoTtsHint') : configured && preset && slot !== 'asr' ? options[id]
          : hint ? t(`onboarding.${hint}`) : label
        return <Fragment key={id}>
          <ToggleGroupItem value={id} disabled={disabled}>
            <span className="flex items-center gap-2">
              {record ? <ModelMark record={record} kind={record.kind} size={20} brandColors />
                : <Logo aria-hidden="true" className="size-5" />}
              <span className="type-body font-semibold truncate">{title}</span>
              {tag && <Badge className="ml-auto" variant="secondary" data-recommended={id === recommended}>{tag}</Badge>}
            </span>
            <span className="type-muted text-muted-foreground">{engine && `${engine} · `}{detail}</span>
          </ToggleGroupItem>
          {id === current && setupProvider(id) &&
            <Credentials id={id} draft={drafts[id] ?? {}} change={patch => changeDraft(id, patch)} />}
        </Fragment>
      })}
    </ToggleGroup>
  </>
}

const modelProtocols = {
  'chat-completions': 'settings.apiFormatChatCompletions',
  'chat-responses': 'settings.apiFormatChatResponses',
  anthropic: 'settings.apiFormatAnthropic',
  ollama: 'settings.apiFormatOllama',
} as const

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
  const template = templates[provider.service]
  const protocol = draft.protocol ?? template.protocol ?? 'chat-completions'
  const endpoint = draft.endpoint ?? template.endpoint
  const endpointInvalid = !validSetupEndpoint(endpoint)
  return <Card size="sm" className="nola-services__credentials">
    <FieldGroup>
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
      {provider.capability === 'LLM' && <>
        <Field>
          <FieldLabel htmlFor={id + '-model'}>{t('settings.modelId')}</FieldLabel>
          <Input id={id + '-model'} maxLength={256} autoComplete="off" value={draft.model ?? provider.model}
            onValueChange={model => change({ model })} />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + '-protocol'}>{t('settings.apiFormat')}</FieldLabel>
          <Select value={protocol} onValueChange={value => { if (value) change({ protocol: value }) }}>
            <SelectTrigger id={id + '-protocol'}>
              <SelectValue>{t(modelProtocols[protocol as keyof typeof modelProtocols])}</SelectValue>
            </SelectTrigger>
            <SelectContent><SelectGroup>
              {Object.entries(modelProtocols).map(([value, message]) =>
                <SelectItem key={value} value={value}>{t(message)}</SelectItem>)}
            </SelectGroup></SelectContent>
          </Select>
        </Field>
        <Field data-invalid={endpointInvalid || undefined}>
          <FieldLabel htmlFor={id + '-endpoint'}>Base URL</FieldLabel>
          <Input id={id + '-endpoint'} type="url" maxLength={2048} autoComplete="off" spellCheck={false}
            aria-invalid={endpointInvalid} value={endpoint} onValueChange={value => change({ endpoint: value })} />
        </Field>
      </>}
      {aliyun && <Field>
        <FieldLabel htmlFor="aliyun-workspace">{t('settings.aliyunWorkspace')}</FieldLabel>
        <Input id="aliyun-workspace" autoComplete="off" maxLength={256} value={draft.workspace ?? ''} onValueChange={workspace => change({ workspace })} />
      </Field>}
    </FieldGroup>
  </Card>
}

export function ServiceForm(props: ServiceProps) {
  const { t } = useI18n()
  const { configuration } = props
  const slots = (['asr', 'mt', 'tts', 'llm', 'ocr'] as const).filter(slot =>
    configuration.defaults[slot] && (slot !== 'ocr' || props.plan.screenOcr))
  return <>{slots.map(slot =>
    <section key={slot} className="nola-services__group" aria-label={t(`onboarding.modelSlot.${slot}`)}>
      <ServiceCards slot={slot} {...props} />
    </section>
  )}</>
}
