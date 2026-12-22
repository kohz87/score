import type { ReactNode } from 'react'
import './tasks-tabs.css'

/** The Tasks header: the title, the board's action and its "needs you", and the page's line under them. */
export function TasksHeader({
  action,
  aside,
  children,
}: {
  /** The page's own button ("New task"). */
  action?: ReactNode
  /** What sits at the end of the row (the board's "needs you"). */
  aside?: ReactNode
  /** The page's line under the header. */
  children?: ReactNode
}) {
  return (
    <header className="bold-th">
      <div className="bold-th-row">
        <h1>Tasks</h1>
        {action}
        <span className="bold-th-gap" aria-hidden />
        {aside}
      </div>
      {children ? <p className="bold-th-sub">{children}</p> : null}
    </header>
  )
}
