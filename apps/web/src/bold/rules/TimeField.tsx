import { useState } from 'react'

/** A time of day that counts once it is whole and left, or after Enter: not at every sign that is typed. */
export function TimeField({
  label,
  value,
  max,
  onChange,
}: {
  label: string
  value: string
  max?: string
  onChange: (value: string) => void
}) {
  const [typed, setTyped] = useState<string | null>(null)
  const done = () => {
    setTyped(null)
    if (typed && typed !== value) onChange(typed)
  }
  return (
    <input
      type="time"
      className="field"
      aria-label={label}
      required
      max={max}
      value={typed ?? value}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={done}
      onKeyDown={(event) => {
        if (event.key === 'Enter') done()
      }}
    />
  )
}
