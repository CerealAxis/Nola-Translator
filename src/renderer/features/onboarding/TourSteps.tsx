import { Button } from '@/components/ui/button'

export function TourSteps({ labels, active, onSelect }: {
  labels: readonly string[]
  active: number
  onSelect?: (index: number) => void
}) {
  return <ol className="nola-tour__steps type-body">
    {labels.map((label, index) => {
      const content = <><span className="nola-tour__step-number" aria-hidden="true">{index + 1}</span><span>{label}</span></>
      return <li key={index} aria-current={active === index ? 'step' : undefined}>
        {onSelect ? <Button variant="bare" size="sm" className="nola-tour__step" onClick={() => onSelect(index)}>{content}</Button>
          : <span className="nola-tour__step">{content}</span>}
      </li>
    })}
  </ol>
}
