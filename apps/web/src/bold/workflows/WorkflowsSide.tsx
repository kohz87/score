import type { WorkflowSummary } from '@score/contract'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { useArchiveWorkflow, useWorkflows } from '../../routes/workflows/workflow-queries.ts'
import { boldRecipesLink } from '../bold-links.ts'
import { PlusIcon } from '../BoldIcons.tsx'
import { useRecipeSchedules } from '../repeating/recipe-schedule-queries.ts'
import './workflows-side.css'

// RT.U1-10: the workflows down the left of the Designer, as the prototype's `.wfside`: a name and how it starts. On a
// narrow page this list is the page, and a workflow opens on its own.

export const LEAD_DECIDES = 'lead-decides'

/** A list this long gets a search field. */
const MANY = 7

function Row({
  to,
  name,
  tag,
  current,
  going = 0,
}: {
  to: string
  name: string
  tag: string | null
  current: boolean
  going?: number
}) {
  return (
    <Link
      className="bold-wfs-row"
      to={to}
      aria-current={current ? 'page' : undefined}
      // The open workflow stays as it is: opening it again would ask about its unsaved changes.
      onClick={(event) => {
        if (current && !event.metaKey && !event.ctrlKey) event.preventDefault()
      }}
    >
      <span className="bold-wfs-name">{name}</span>
      {going > 0 && (
        <span className="bold-wfs-going">
          <span className="wf-visually-hidden">
            {going} {going === 1 ? 'run' : 'runs'} going
          </span>
        </span>
      )}
      {tag && <span className="bold-wfs-tag">{tag}</span>}
    </Link>
  )
}

export function WorkflowsSide({
  current,
  deleted,
}: {
  current: string | undefined
  /** A workflow was just deleted: say so. */
  deleted: boolean
}) {
  const workflows = useWorkflows()
  const schedules = useRecipeSchedules().data
  const archive = useArchiveWorkflow()
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const searchId = useId()
  const all = workflows.data?.items ?? []
  const needle = query.trim().toLowerCase()
  const matches = all.filter((item) => item.name.toLowerCase().includes(needle))
  const live = matches.filter((item) => !item.archivedAt)
  const archived = matches.filter((item) => item.archivedAt)
  const showLead = 'lead decides'.includes(needle)
  const howItStarts = (item: WorkflowSummary) => {
    if (!schedules) return null
    const schedule = schedules.find((entry) => entry.workflowId === item.id)
    return !schedule ? 'Manual' : schedule.enabled ? 'Schedule' : 'Paused'
  }

  return (
    <nav className="bold-wfs" aria-label="Workflows">
      <div className="bold-wfs-head">
        <h2>Workflows</h2>
        <Link className="bold-wfs-new" to={boldRecipesLink('new')} aria-label="New workflow">
          <PlusIcon />
        </Link>
      </div>
      {all.length > MANY && (
        <>
          <label htmlFor={searchId} className="wf-visually-hidden">
            Find a workflow
          </label>
          <input
            id={searchId}
            className="bold-wfs-find"
            type="search"
            placeholder="Find a workflow"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </>
      )}
      {deleted && <p role="status">Deleted the workflow.</p>}
      {workflows.isError ? (
        <p role="alert" className="bold-error">
          Couldn’t load workflows.{' '}
          <button type="button" className="link" onClick={() => void workflows.refetch()}>
            Try again
          </button>
        </p>
      ) : workflows.isPending ? (
        <p role="status">Loading workflows…</p>
      ) : (
        <>
          <ul>
            {all.length === 0 && (
              <li>
                <Row
                  to={boldRecipesLink('example')}
                  name="Release notes"
                  tag="Example"
                  current={current === 'example'}
                />
              </li>
            )}
            {live.map((item) => (
              <li key={item.id}>
                <Row
                  to={boldRecipesLink(item.id)}
                  name={item.name}
                  tag={howItStarts(item)}
                  current={item.id === current}
                  going={item.activeRuns}
                />
              </li>
            ))}
            {showLead && (
              <li>
                <Row
                  to={boldRecipesLink(LEAD_DECIDES)}
                  name="lead decides"
                  tag="Built in"
                  current={current === LEAD_DECIDES}
                />
              </li>
            )}
          </ul>
          {matches.length === 0 && all.length > 0 && !showLead && (
            <p role="status">No workflow matches “{query}”.</p>
          )}
          {all.some((item) => item.archivedAt) && (
            <>
              <button
                type="button"
                className="bold-wfs-archived"
                aria-expanded={showArchived}
                onClick={() => setShowArchived((value) => !value)}
              >
                Archived workflows · {all.filter((item) => item.archivedAt).length}
              </button>
              {showArchived && (
                <ul aria-label="Archived workflows">
                  {archived.map((item) => (
                    <li key={item.id} className="bold-wfs-old">
                      <Row
                        to={boldRecipesLink(item.id)}
                        name={item.name}
                        tag={null}
                        current={item.id === current}
                      />
                      <button
                        type="button"
                        className="link"
                        aria-label={`Unarchive ${item.name}`}
                        disabled={archive.isPending}
                        onClick={() => archive.mutate({ id: item.id, archived: false })}
                      >
                        Unarchive
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </nav>
  )
}
