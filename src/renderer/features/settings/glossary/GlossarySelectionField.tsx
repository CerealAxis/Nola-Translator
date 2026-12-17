import { useEffect, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { useI18n } from '@/i18n'
import { getBridge } from '@/store'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch, SwitchThumb } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { notifyError } from '@/components/primitives/notify'
import type { GlossaryDocument, GlossarySelection } from '../../../../shared/glossary'

export function GlossarySelectionField({ value, onChange, disabled = false, className, showSettings = false, compact = false }: { value: GlossarySelection; onChange: (selection: GlossarySelection) => void; disabled?: boolean; className?: string; showSettings?: boolean; compact?: boolean }) {
  const { t } = useI18n()
  const api = getBridge()?.glossary
  const [document, setDocument] = useState<GlossaryDocument>()
  const [loadAttempt, setLoadAttempt] = useState(0)
  useEffect(() => {
    if (!api) return
    let live = true
    const load = () => { void api.snapshot().then(value => { if (live) setDocument(previous => !previous || value.revision >= previous.revision ? value : previous) }).catch(cause => {
      if (live) notifyError(t('suite.actionFailed'), { cause, action: { label: t('suite.retry'), onPress: () => setLoadAttempt(value => value + 1) } })
    }) }
    load(); const unsubscribe = api.onChanged(load)
    return () => { live = false; unsubscribe() }
  }, [api, loadAttempt, t])
  const labels = { auto: t('suite.auto'), off: t('suite.glossaryOff'), selected: t('suite.chooseLibraries') }
  const manageLabel = t('suite.manageGlossary')
  return <Field className={className}><FieldLabel>{t('suite.glossaryTitle')}</FieldLabel><div className={compact ? 'nola-inline-field-controls' : 'flex min-w-0 flex-wrap items-center gap-2'}>
    <Select value={value.mode} disabled={disabled} onValueChange={mode => { if (mode === 'auto' || mode === 'off') onChange({ mode }); else if (mode === 'selected') onChange({ mode, libraryIds: value.mode === 'selected' ? value.libraryIds : [] }) }}>
      <SelectTrigger aria-label={t('suite.glossaryTitle')}><SelectValue>{labels[value.mode]}</SelectValue></SelectTrigger><SelectContent><SelectGroup><SelectItem value="auto">{labels.auto}</SelectItem><SelectItem value="off">{labels.off}</SelectItem><SelectItem value="selected" disabled={!document?.libraries.length}>{labels.selected}</SelectItem></SelectGroup></SelectContent>
    </Select>
    {value.mode === 'selected' && <Popover><PopoverTrigger render={<Button variant="secondary" size="sm" className="min-w-0 max-w-full" disabled={disabled || !document} aria-label={t('suite.selectedLibraries', { count: value.libraryIds.length })} />}><span className="truncate">{t('suite.selectedLibraries', { count: value.libraryIds.length })}</span></PopoverTrigger><PopoverContent className="flex max-h-80 flex-col gap-3 overflow-y-auto">{document?.libraries.map(library => <div key={library.id} className="flex items-center justify-between gap-3"><span>{library.name}</span><Switch checked={value.libraryIds.includes(library.id)} disabled={disabled || !library.enabled} aria-label={library.name} onCheckedChange={checked => onChange({ mode: 'selected', libraryIds: checked ? [...value.libraryIds, library.id] : value.libraryIds.filter(id => id !== library.id) })}><SwitchThumb /></Switch></div>)}</PopoverContent></Popover>}
    {showSettings && (compact
      ? <Tooltip><TooltipTrigger render={<Button nativeButton={false} variant="bare" size="icon-sm" aria-label={manageLabel} render={<a role="link" href="#/settings/glossary" />}><Settings2 /></Button>} /><TooltipContent>{manageLabel}</TooltipContent></Tooltip>
      : <Button nativeButton={false} variant="secondary" size="sm" render={<a href="#/settings/glossary" />}>{manageLabel}</Button>)}
  </div></Field>
}
