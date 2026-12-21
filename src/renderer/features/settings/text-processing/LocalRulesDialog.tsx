import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogCloseButton, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useI18n } from '@/i18n'
import { parseRoute } from '@/routes'
import { SettingSwitch } from '../SettingsControls'
import { ProcessingNavigation, RuleSelection, textProcessingPath } from './ProcessingPage'
import { TextProcessingTab } from './TextProcessingTab'
import type { SceneRules } from '../../../../shared/text-processing'

export default function LocalRulesDialog({ support, rules, update, enabled, disabled, toggle, selected }: {
  support: { preprocess: boolean; recognition: boolean; optimization: boolean; mask: boolean }
  rules: SceneRules
  update: (next: SceneRules) => void
  enabled: boolean
  disabled: boolean
  toggle: (next: boolean) => void
  selected: boolean
}) {
  const { t } = useI18n()
  const title = t('modelsSettingsUi.textRules')
  const initial = support.preprocess ? 'preprocess' : support.recognition ? 'recognition' : 'optimization'
  const [path, navigate] = useState(initial === 'preprocess' ? textProcessingPath : textProcessingPath + '/' + initial)
  const scroll = useRef<HTMLDivElement>(null)
  const route = parseRoute(path)
  useLayoutEffect(() => { scroll.current?.scrollTo(0, 0) }, [path])

  return <DialogContent size="wide" className="local-rules-dialog nola-settings-main">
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
        <RuleSelection.Provider value={{ support, rules, update, disabled }}>
          <TextProcessingTab route={route} />
        </RuleSelection.Provider>
      </ProcessingNavigation.Provider>
    </div>
    <DialogFooter className="justify-between">
      <div className="me-auto inline-flex items-center gap-2">
        <SettingSwitch ariaLabel={title} isDisabled={disabled || !selected}
          isSelected={enabled} onChange={value => void toggle(value)} />
        <span>{t(enabled ? 'workbench.enabled' : 'workbench.disabled')}</span>
      </div>
      <DialogClose render={<Button type="button" />}>{t('common.done')}</DialogClose>
    </DialogFooter>
  </DialogContent>
}
