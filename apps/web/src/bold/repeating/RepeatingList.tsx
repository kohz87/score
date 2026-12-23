import type { AgentSummary } from '@score/contract'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { boldRecipesLink } from '../bold-links.ts'
import { NO_CHAT, type Row } from './repeating-rows.ts'
import { nextWords } from './schedule-words.ts'

// Workflows › Scheduled (RT.U1-10): one card a schedule, across the page, as docs/design/v2/prototype `sched()`: on or
// paused, what runs, when and where to, and what to do with it.

type Props = {
  rows: readonly Row[]
  agents: readonly AgentSummary[]
  now: Date
  busy: boolean
  /** A browser that isn't paired only reads: nothing here to run, edit or turn off. */
  readOnly: boolean
  onRun: (row: Row) => void
  onEdit: (row: Row) => void
  onToggle: (row: Row) => void
}

/** A workflow's schedule is changed in the form of how it starts. */
const editPath = (row: Row) => `${boldRecipesLink(row.id)}#start`

/** Only an agent's job turns on and off here: resuming a workflow asks for its agents again, in its own form. */
function OnOff({
  row,
  busy,
  readOnly,
  onToggle,
}: Pick<Props, 'busy' | 'readOnly' | 'onToggle'> & { row: Row }) {
  return row.kind === 'job' && !readOnly ? (
    <button
      type="button"
      role="switch"
      aria-checked={row.enabled}
      aria-label={`Turn ${row.title} on or off`}
      className="bold-rj-switch"
      disabled={busy}
      onClick={() => onToggle(row)}
    >
      <span className="bold-rj-knob" aria-hidden="true" />
    </button>
  ) : (
    <span className={`bold-rj-state${row.enabled ? ' is-on' : ''}`}>
      {row.enabled ? 'On' : 'Paused'}
    </span>
  )
}

function whereTo(row: Row, now: Date) {
  const next = nextWords(row.nextRunAt, now)
  const when = row.enabled ? next && next.charAt(0).toUpperCase() + next.slice(1) : 'Paused'
  const where = row.results === NO_CHAT || !row.results ? row.results : `to ${row.results}`
  return [when, where].filter(Boolean).join(' · ')
}

function Who({ row, agent }: { row: Row; agent: AgentSummary | undefined }) {
  return (
    <span className="bold-rj-who">
      {row.kind === 'job' && (
        <span className="bold-rj-assigned">
          {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
          {agent ? agentDisplayName(agent) : row.agentId}
        </span>
      )}
      {(row.kind === 'recipe' || row.model) && (
        <span className={`bold-rj-model${row.pinned ? ' is-pinned' : ''}`}>
          {row.kind === 'recipe' ? 'a model per step' : row.model}
        </span>
      )}
    </span>
  )
}

export function RepeatingList(props: Props) {
  const { rows, agents, now, busy, readOnly, onRun, onEdit, onToggle } = props
  return (
    <ul className="bold-rj-list" aria-label="Schedules">
      {rows.map((row) => (
        <li key={row.key} aria-label={row.title}>
          <OnOff row={row} busy={busy} readOnly={readOnly} onToggle={onToggle} />
          <div className="bold-rj-job">
            <span className="bold-rj-name">
              {row.kind === 'recipe' ? (
                <Link className="bold-rj-title" to={boldRecipesLink(row.id)}>
                  {row.title}
                </Link>
              ) : readOnly ? (
                <span className="bold-rj-title">{row.title}</span>
              ) : (
                <button type="button" className="bold-rj-title" onClick={() => onEdit(row)}>
                  {row.title}
                </button>
              )}
              <span className="bold-rj-kind">{row.kind === 'recipe' ? 'Workflow' : 'Prompt'}</span>
              {row.hermes && <span className="bold-rj-kind">Hermes</span>}
            </span>
            {row.what && <span className="bold-rj-sub">{row.what}</span>}
            <Who row={row} agent={agents.find((agent) => agent.id === row.agentId)} />
          </div>
          <div className="bold-rj-when">
            <span>{row.when}</span>
            <span className="bold-rj-sub">{whereTo(row, now)}</span>
            {row.last && <span className="bold-rj-sub">{row.last}</span>}
          </div>
          {!readOnly && (
            <span className="bold-rj-actions">
              <button
                type="button"
                className="btn sm ghost"
                disabled={busy}
                aria-label={`Run ${row.title} now`}
                onClick={() => onRun(row)}
              >
                Run now
              </button>
              {row.kind === 'recipe' ? (
                <Link className="btn sm ghost" to={editPath(row)} aria-label={`Edit ${row.title}`}>
                  Edit
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`Edit ${row.title}`}
                  onClick={() => onEdit(row)}
                >
                  Edit
                </button>
              )}
            </span>
          )}
          {row.problem && (
            <span className="bold-rj-problem" data-protected="block">
              {row.problem}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
