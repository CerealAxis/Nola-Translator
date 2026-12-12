import { useRef } from 'react'
import { Download, Upload } from 'lucide-react'
import { useI18n } from '@/i18n'
import { notifyError } from '@/components/primitives/notify'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ProcessingIconButton } from './ProcessingPage'

export function TableVersion({ value, onChange }: { value?: string; onChange: (version: string) => void }) {
  const { t } = useI18n()
  return <Field>
    <FieldLabel htmlFor="rule-version">{t('suite.tableVersion')}</FieldLabel>
    <Input id="rule-version" required pattern=".*\S.*" maxLength={40} value={value ?? '1.0.0'}
      onChange={event => onChange(event.target.value)} />
  </Field>
}

export function ImportTable({ disabled, onImport }: { disabled?: boolean; onImport: (value: unknown) => void }) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  return <>
    <input hidden type="file" accept=".json,application/json" ref={input} onChange={async event => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (!file) return
      try {
        if (file.size > 40 * 1024 * 1024) throw new Error('capReached')
        onImport(JSON.parse(await file.text()))
      } catch (cause) { notifyError(t('suite.invalidTable'), { cause }) }
    }} />
    <Button size="sm" variant="secondary" disabled={disabled} onClick={() => input.current?.click()}>
      <Upload />{t('suite.importTable')}
    </Button>
  </>
}

export function ExportTable({ table }: { table: { name: string; version?: string } }) {
  const { t } = useI18n()
  return <ProcessingIconButton className="relative z-10" label={t('suite.exportJson') + ' ' + table.name} onClick={() => {
    const version = table.version || '1.0.0'
    const file = new Blob([JSON.stringify({ ...table, version }, null, 2)], { type: 'application/json' })
    const link = document.createElement('a')
    link.download = (table.name + '-' + version).replace(/[<>:"/\\|?*]/g, '_') + '.json'
    link.href = URL.createObjectURL(file)
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }}><Download /></ProcessingIconButton>
}
