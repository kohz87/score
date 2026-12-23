import type { ReactNode } from 'react'

/** One line of a Settings card: what it is and a hint on the left, its control on the right. */
export function SettingRow({
  name,
  hint,
  children,
}: {
  name: ReactNode
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="setrow">
      <span className="setrow-text">
        <b>{name}</b>
        {hint && <span className="small muted">{hint}</span>}
      </span>
      {children}
    </div>
  )
}

/** The same line for a yes or no: the whole line is the switch's label. */
export function SettingSwitch({
  name,
  hint,
  on,
  onChange,
}: {
  name: string
  hint?: string
  on: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label className="setrow">
      <span className="setrow-text">
        <b>{name}</b> {hint && <span className="small muted">{hint}</span>}
      </span>
      <input
        type="checkbox"
        className="setswitch"
        checked={on}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  )
}
