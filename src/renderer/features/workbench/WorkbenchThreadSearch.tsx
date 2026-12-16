import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import './workbench-thread-search.css'

export function WorkbenchThreadSearch({ value, onChange }: {
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(Boolean(value))
  const previousOpen = useRef(open)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const label = t('workbench.searchThreads')

  useLayoutEffect(() => {
    if (previousOpen.current === open) return
    previousOpen.current = open
    const focusTarget = open ? input.current : trigger.current
    focusTarget?.focus({ preventScroll: true })
  }, [open])

  function close() {
    onChange('')
    setOpen(false)
  }

  return (
    <div className="nola-workbench-sidebar__search nola-workbench-thread-search" data-open={open}>
      <Button ref={trigger} variant="bare" className="nola-workbench-thread-search__trigger"
        aria-controls={inputId} aria-expanded={open} inert={open} onClick={() => setOpen(true)}>
        <Search aria-hidden="true" />
        {label}
      </Button>
      <div className="nola-workbench-thread-search__panel" inert={!open} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}>
        <Input ref={input} id={inputId} type="search" className="ps-9 pe-9" value={value}
          onChange={event => onChange(event.target.value)} placeholder={label} aria-label={label} />
        <Search className="nola-workbench-thread-search__icon" aria-hidden="true" />
        <Button variant="bare" size="icon-xs" className="nola-workbench-thread-search__close"
          tooltip={t('common.close')} aria-label={t('common.close')} onClick={close}>
          <X aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
