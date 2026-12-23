import type { ReactNode } from 'react'
import { PartRow } from '../parts/PartRow.tsx'

/** A row whose button opens that row's form in place: what it is now, and Change, Edit or Add at the end. */
export function ModelRow({
  id,
  label,
  summary,
  action,
  actionLabel,
  open,
  onToggle,
  children,
}: {
  id: string
  label: string
  summary: ReactNode
  /** The button's visible words while the form is closed: Change, Edit, Add fallback. */
  action: string
  /** Its accessible name, so every button on the page says which row it belongs to. */
  actionLabel: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <PartRow
      id={id}
      label={label}
      end={
        <button
          type="button"
          className="btn sm"
          aria-expanded={open}
          aria-controls={`${id}-form`}
          aria-label={open ? `Close ${label.toLowerCase()}` : actionLabel}
          onClick={onToggle}
        >
          {open ? 'Close' : action}
        </button>
      }
      form={open && children}
    >
      {summary}
    </PartRow>
  )
}
