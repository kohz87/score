import type { ReactNode } from 'react'

/**
 * One row of a card (RT.U1-23): its label, what it is now, a button at the end and the form that button opens. Every page
 * draws its rows with this, so labels, values and buttons stand on the same lines. In `.bold-rows[data-wide]` the label has
 * a column of its own.
 */
export function PartRow({
  id,
  label,
  end,
  form,
  children,
}: {
  /** Names the label (`<id>-label`) and the form (`<id>-form`). */
  id?: string
  label: ReactNode
  end?: ReactNode
  form?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="bold-row">
      <span className="bold-row-label" id={id && `${id}-label`}>
        {label}
      </span>
      <div className="bold-row-value">{children}</div>
      {end && <div className="bold-row-end">{end}</div>}
      {form && (
        <div className="bold-row-form" id={id && `${id}-form`}>
          {form}
        </div>
      )}
    </div>
  )
}
