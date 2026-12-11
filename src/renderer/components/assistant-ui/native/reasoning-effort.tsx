import type { CSSProperties } from 'react'
import './reasoning-effort.css'

export function ReasoningEffort({ levels, selectedKey, title, onSelect, disabled }: {
  levels: readonly string[]
  selectedKey: string
  title: string
  onSelect: (key: string) => void
  disabled?: boolean
}) {
  const index = Math.max(0, levels.indexOf(selectedKey))
  const selected = levels[index]
  if (!selected) return null

  const last = levels.length - 1
  const position = last ? index / last * 100 : 0
  const filled = index > 0 && !/^(disabled|off|none)$/i.test(selected)
  const style = { '--reasoning-position': `${position}%` } as CSSProperties

  return <div data-slot="reasoning-effort" className="nola-reasoning-track" data-filled={filled || undefined} style={style}>
    <div className="nola-reasoning-travel" aria-hidden="true">
      <div className="nola-reasoning-rail">
        <span className="nola-reasoning-fill" />
      </div>
      <div className="nola-reasoning-ticks">
        {levels.map((level, step) => <span key={level} data-filled={filled && step < index || undefined} />)}
      </div>
      <span className="nola-reasoning-thumb" />
    </div>
    {last > 0 && <input className="nola-reasoning-input" type="range" min={0} max={last} step={1} value={index}
      aria-label={title} aria-valuetext={selected} disabled={disabled}
      onChange={event => {
        const level = levels[event.currentTarget.valueAsNumber]
        if (level && level !== selected) onSelect(level)
      }} />}
  </div>
}
