import type { AgentSummary, RunningItem } from '@score/contract'
import { keyOf, stateWord } from './running-model.ts'
import { mayRun, useChatRunning } from './running-queries.ts'
import { showOutput } from './running-window.ts'
import '../goal/goal.css'
import './running.css'

const SIGN = { running: '', done: '✓', failed: '×', stopped: '–' } as const

function Row({ item }: { item: RunningItem }) {
  const open = item.kind === 'command' ? 'Output' : 'Open'
  return (
    <li className="run-row">
      <div className="run-what">
        <span className={`run-mark is-${item.state}`} aria-hidden="true">
          {SIGN[item.state]}
        </span>
        <span
          className={`run-name${item.kind === 'command' ? ' is-command' : ''}`}
          title={item.name}
        >
          {item.name}
        </span>
      </div>
      <div className="run-more">
        <span className={`run-kind${item.state === 'failed' ? ' is-bad' : ''}`}>
          {stateWord(item)}
        </span>
        <button
          type="button"
          className="link"
          aria-label={`${open}: ${item.name}`}
          onClick={() => showOutput(item)}
        >
          {open}
        </button>
      </div>
    </li>
  )
}

/** In Activity: what ran beside the work and is over, the newest first. */
export function RunningOver({
  roomId,
  jobId,
  members,
  visible,
}: {
  roomId: string | null
  jobId: string | null
  members: readonly AgentSummary[]
  /** Out of sight nothing is read. */
  visible: boolean
}) {
  const running = useChatRunning(visible && mayRun(members) ? roomId : null, jobId, true)
  if (!running?.over.length) return null
  return (
    <section className="bold-panel-card run-card" aria-label="Ran in the background">
      <h3>Ran in the background</h3>
      <ul className="run-list">
        {running.over.map((item) => (
          <Row key={keyOf(item)} item={item} />
        ))}
      </ul>
    </section>
  )
}
