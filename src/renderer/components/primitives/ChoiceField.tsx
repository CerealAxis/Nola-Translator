import { Field, FieldLabel } from '@/components/ui/field'
import { HelpTooltip } from './HelpTooltip'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export function ChoiceLabel({ id, label, hint }: { id?: string; label: string; hint?: string }) {
  const text = id ? <FieldLabel htmlFor={id}>{label}</FieldLabel> : <span>{label}</span>
  return hint ? <span className="inline-flex items-center gap-1">
    {text}
    <HelpTooltip label={label}>{hint}</HelpTooltip>
  </span> : text
}

export function ChoiceField({
  id,
  label,
  hint,
  value,
  items,
  onChange,
}: {
  id: string
  label: string
  hint?: string
  value: string
  items: { value: string; label: string; isDisabled?: boolean; detail?: string }[]
  onChange: (value: string) => void
}) {
  return (
    <Field>
      <ChoiceLabel id={id} label={label} hint={hint} />
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next !== null && !items.find(item => item.value === next)?.isDisabled) onChange(next)
        }}
      >
        <SelectTrigger id={id}>
          <SelectValue>{current => items.find(item => item.value === current)?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value} disabled={item.isDisabled} detail={item.detail}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
