import { useEffect, useRef, useState } from 'react'
import type { AgentSummary } from '@score/contract'
import { Link, useLocation, useSearchParams } from 'react-router'
import { agentDisplayName } from '../bold-agents.ts'
import { useJobResults } from '../bold-results-queries.ts'
import { activityLabel } from './chat-model.ts'
import { FILE_ROWS_SHOWN, fileRows, viewerLink } from './files-model.ts'
import { rememberOpenedRow } from './opened-row.ts'

/**
 * The Results tab's files and results (3.25.0, DECISIONS 161): what the current topic (or direct chat) made, a light
 * card each. A card opens that item in the panel.
 */
export function FilesAndResults({
  jobId,
  agents,
  visible = true,
  agentIds = [],
}: {
  jobId: string | null
  agents: AgentSummary[]
  /** False while the panel is out of sight (a closed phone sheet): nothing is read until it shows. */
  visible?: boolean
  /** The topic's own agents (its holder and who is busy in it), whose screens' frames refresh the section. */
  agentIds?: readonly string[]
}) {
  const location = useLocation()
  const [params] = useSearchParams()
  const { results, pending, failed, retry } = useJobResults(jobId, visible, agentIds)
  const [all, setAll] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const names = new Map(agents.map((agent) => [agent.id, agentDisplayName(agent)]))
  const nameOf = (id: string) => names.get(id) ?? id
  const rows = fileRows(results, (id) => `${nameOf(id)}’s screen`)
  const shown = all ? rows : rows.slice(0, FILE_ROWS_SHOWN)

  // `?work=results` lands here, at the top of the tab.
  const landed = params.get('work') === 'results'
  useEffect(() => {
    if (landed) sectionRef.current?.scrollIntoView?.({ block: 'start' })
  }, [landed])

  return (
    <section
      ref={sectionRef}
      className="bold-panel-files"
      aria-labelledby="chat-info-files"
      data-testid="files-results"
    >
      {/* The tab says "Results" already; the heading is for a screen reader's list of headings. */}
      <h2 id="chat-info-files" className="bold-sr-only">
        Files and results
      </h2>
      {jobId === null || (rows.length === 0 && !pending && !failed) ? (
        <p className="bold-panel-card bold-chat-note">Nothing made in this job yet</p>
      ) : rows.length === 0 && failed ? (
        <p className="bold-panel-card bold-chat-note" role="alert">
          Couldn’t load the files and results.{' '}
          <button type="button" className="btn sm" onClick={retry}>
            Retry
          </button>
        </p>
      ) : rows.length === 0 ? (
        <p className="bold-panel-card bold-chat-note" role="status">
          Looking at what was made…
        </p>
      ) : (
        <>
          <ul className="bold-files-list">
            {shown.map((row) => {
              const who = row.by.map(nameOf).join(', ')
              return (
                <li key={row.key}>
                  <Link
                    to={viewerLink(location.search, jobId, row.tab, row.file)}
                    className="bold-files-row"
                    data-files-row={row.key}
                    data-kind={row.kind}
                    title={row.title}
                    onClick={() => {
                      rememberOpenedRow(row.key)
                    }}
                  >
                    <span className="bold-files-name">{row.name}</span>
                    <span className="bold-files-meta">
                      {[row.kind, who && `by ${who}`, activityLabel(row.at)]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span className="bold-files-open" aria-hidden="true">
                      Open
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
          {rows.length > FILE_ROWS_SHOWN && (
            <button
              type="button"
              className="btn sm"
              aria-expanded={all}
              onClick={() => setAll((open) => !open)}
            >
              {all ? 'Show fewer' : `Show all (${rows.length})`}
            </button>
          )}
        </>
      )}
      {failed && rows.length > 0 && (
        <p className="bold-chat-note" role="alert">
          Some files couldn’t be refreshed.
        </p>
      )}
    </section>
  )
}
