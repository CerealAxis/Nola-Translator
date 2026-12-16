import { CircleHelp } from 'lucide-react'
import { Field, FieldLabel } from '@/components/ui/field'
import { TooltipHint } from '@/components/ui/tooltip'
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
    <TooltipHint content={hint}>
      <button type="button" className="inline-flex shrink-0 text-muted" aria-label={label}>
        <CircleHelp className="size-3.5" aria-hidden="true" />
      </button>
    </TooltipHint>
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
  items: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <Field>
      <ChoiceLabel id={id} label={label} hint={hint} />
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next)
        }}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
