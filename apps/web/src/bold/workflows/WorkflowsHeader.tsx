import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import './workflows-page.css'

// RT.U1-3: the Workflows title and its three views. Plain links, not NavLink: a NavLink on `/b/workflows` would also
// light Designer on Scheduled and Runs, and Designer stays current on a workflow's own address (`/b/workflows/:id`).
const VIEWS = [
  { key: 'designer', label: 'Designer', to: '/b/workflows' },
  { key: 'scheduled', label: 'Scheduled', to: '/b/workflows/scheduled' },
  { key: 'runs', label: 'Runs', to: '/b/workflows/runs' },
] as const

export function WorkflowsHeader(props: { action?: ReactNode }) {
  const location = useLocation()
  // A trailing slash is the same page.
  const pathname = location.pathname.replace(/\/+$/u, '')
  const current =
    pathname === '/b/workflows/scheduled'
      ? 'scheduled'
      : pathname === '/b/workflows/runs'
        ? 'runs'
        : 'designer'
  return (
    <header className="bold-wfp-head">
      <h1>Workflows</h1>
      {/* The action sits before the gap, so the views stay where they are whether a page has one or not. */}
      {props.action}
      <div className="bold-wfp-gap" />
      <nav aria-label="Workflows views" className="seg">
        {VIEWS.map((view) => (
          <Link
            key={view.key}
            to={view.to}
            aria-current={current === view.key ? 'page' : undefined}
            className={current === view.key ? 'on' : undefined}
          >
            {view.label}
          </Link>
        ))}
      </nav>
    </header>
  )
}
