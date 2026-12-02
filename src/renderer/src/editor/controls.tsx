import type { ReactNode } from 'react'

export function Section({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <section className="insp-section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

interface SliderProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  format?: (v: number) => string
  onChange(v: number): void
}

export function Slider({ label, value, min, max, step, format, onChange }: SliderProps): React.JSX.Element {
  return (
    <label className="slider">
      <span className="slider-head">
        <span>{label}</span>
        <span className="muted">{format ? format(value) : value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}

interface SegmentedProps<T extends string> {
  value: T
  options: { value: T; label: string }[]
  onChange(v: T): void
}

export function Segmented<T extends string>({ value, options, onChange }: SegmentedProps<T>): React.JSX.Element {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }): React.JSX.Element {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}
