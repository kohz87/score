import { useState } from 'react'
import type { Place } from '../../../components/code-editor-lines.ts'
import { QuickBox } from './QuickBox.tsx'

/** "12" or "12:5"; null for anything else. */
export function placeFrom(typed: string): Place | null {
  const [, line, column] = /^\s*(\d{1,9})(?:\s*[:,]\s*(\d{1,9}))?\s*$/.exec(typed) ?? []
  if (line === undefined) return null
  return { line: Number(line), ...(column === undefined ? {} : { column: Number(column) }) }
}

export function GoToLine({
  now,
  lines,
  onGo,
  onClose,
}: {
  now: number
  /** How many the file has. */
  lines: number
  onGo: (place: Place) => void
  onClose: () => void
}) {
  const [typed, setTyped] = useState('')
  const place = placeFrom(typed)
  return (
    <QuickBox label="Go to a line" onClose={onClose}>
      <form
        className="code-quick-line"
        onSubmit={(event) => {
          event.preventDefault()
          if (place) onGo(place)
        }}
      >
        <input
          className="field code-quick-field"
          aria-label="Line"
          placeholder={`Line, 1 to ${lines}`}
          {...{ inputMode: 'numeric', autoComplete: 'off', autoFocus: true }}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        <button type="submit" className="btn sm" disabled={!place}>
          Go
        </button>
      </form>
      <p className="code-quick-state" role="status">
        {typed.trim() !== '' && !place
          ? 'Type a number, or two as in 12:5.'
          : `You are on line ${now}.`}
      </p>
    </QuickBox>
  )
}
