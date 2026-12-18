import { useLayoutEffect, useRef, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogCloseButton, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { TooltipHint } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { parseRoute } from '@/routes'
import { SettingSwitch } from '../SettingsPage'
import { ProcessingNavigation, textProcessingPath } from './ProcessingPage'
import { TextProcessingTab } from './TextProcessingTab'
import type { SceneRule } from './TextProcessingSceneField'

type Group = 'preprocess' | 'recognition' | 'optimization'

export default function LocalRulesDialog({ groups, enabled, disabled, toggle, initial }: {
  groups: Record<Group, SceneRule>
  enabled: boolean
  disabled: boolean
  toggle: (next: boolean) => Promise<void>
  initial: Group
}) {
  const { t } = useI18n()
  const title = t('modelsSettingsUi.textRules')
  const [path, navigate] = useState(initial === 'preprocess' ? textProcessingPath : textProcessingPath + '/' + initial)
  const scroll = useRef<HTMLDivElement>(null)
  const route = parseRoute(path)
  const section = route.textProcessingSection
  const group = groups[section === 'recognition' || section === 'optimization' ? section : 'preprocess']
  const supported = Object.values(groups).some(item => item.supported)
  useLayoutEffect(() => { scroll.current?.scrollTo(0, 0) }, [path])

  const control = <div className="inline-flex items-center gap-2">
    <span>{t('suite.useRuleGroup')}</span>
    <TooltipHint content={group.supported ? group.hint : t('suite.ruleUnavailable')}>
      <button type="button" aria-label={group.label} className="text-muted-foreground hover:text-primary">
        <CircleHelp className="size-4" />
      </button>
    </TooltipHint>
    <SettingSwitch ariaLabel={group.label} isDisabled={disabled || !group.supported}
      isSelected={group.supported && group.selected} onChange={value => void group.save(value)} />
  </div>

  return <DialogContent className="local-rules-dialog nola-settings-main">
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      <DialogCloseButton />
    </DialogHeader>
    <div className="local-rules-body" ref={scroll} onClick={event => {
      const href = event.target instanceof Element ? event.target.closest('a')?.getAttribute('href') : undefined
      if (!href?.startsWith(textProcessingPath) || event.defaultPrevented) return
      event.preventDefault()
      navigate(href)
    }}>
      <ProcessingNavigation.Provider value={navigate}>
        <TextProcessingTab route={route} sectionControl={control} />
      </ProcessingNavigation.Provider>
    </div>
    <DialogFooter className="justify-between">
      <div className="me-auto inline-flex items-center gap-2">
        <SettingSwitch ariaLabel={title} isDisabled={disabled || !supported}
          isSelected={enabled} onChange={value => void toggle(value)} />
        <span>{t(enabled ? 'workbench.enabled' : 'workbench.disabled')}</span>
      </div>
      <DialogClose render={<Button type="button" />}>{t('common.done')}</DialogClose>
    </DialogFooter>
  </DialogContent>
}
