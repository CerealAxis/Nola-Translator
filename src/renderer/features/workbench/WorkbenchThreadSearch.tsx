import { useRef } from 'react'
import { Search, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { useI18n } from '@/i18n'

export function WorkbenchThreadSearch({ value, onChange }: {
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const label = t('workbench.searchThreads')

  function clear() {
    onChange('')
    input.current?.focus({ preventScroll: true })
  }

  return (
    <InputGroup className="nola-workbench-sidebar__search" onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (value) clear()
      else input.current?.blur()
    }}>
      <InputGroupInput ref={input} type="search" value={value} aria-label={label} placeholder={label}
        onChange={event => onChange(event.target.value)} className="[&::-webkit-search-cancel-button]:hidden" />
      <InputGroupAddon className="-ms-px me-0.5"><Search aria-hidden="true" /></InputGroupAddon>
      {value && (
        <InputGroupAddon align="inline-end">
          <Button variant="bare" size="icon-xs" tooltip={t('records.clearSearch')} aria-label={t('records.clearSearch')} onClick={clear}>
            <X aria-hidden="true" />
          </Button>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}
