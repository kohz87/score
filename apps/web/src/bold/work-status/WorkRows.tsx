import type { AgentSummary } from '@score/contract'
import { Link } from 'react-router'
import { agentDisplayName } from '../bold-agents.ts'
import { boldAgentScreenLink } from '../bold-links.ts'
import { GoalGlyph } from '../goal/goal-parts.tsx'
import { clock } from '../goal/goal-words.ts'
import { requestPlace } from '../room/press-guard.ts'
import { forWords, stateWord } from '../running/running-model.ts'
import { showOutput } from '../running/running-window.ts'
import { useStop } from '../running/use-stop.ts'
import { useSteady } from './use-steady.ts'
import {
  hasStep,
  SECTION,
  stepWords,
  type Asked,
  type Mark,
  type RunRow,
  type Section,
  type StepRow,
} from './work-model.ts'

const SIGN: Record<Mark, string> = {
  ...{ now: '', next: '○', done: '✓', asks: '?', failed: '×', stopped: '–' },
}
export const WorkMark = ({ mark }: { mark: Mark }) => (
  <span className={`wst-mark is-${mark}`} aria-hidden="true">
    {mark === 'now' ? <i className="goal-spin" /> : SIGN[mark]}
  </span>
)

export const nameIn = (agents: readonly AgentSummary[]) => (agentId: string) => {
  const agent = agents.find(({ id }) => id === agentId)
  return agent ? agentDisplayName(agent) : agentId
}

export interface Shown {
  agents: readonly AgentSummary[]
  /** A name before each line, because more than one agent is at work. */
  several: boolean
  /** The server's time. */
  now: number
  onAnswer: (asked: Asked) => void
}

function Who({ agentId, agents }: { agentId: string; agents: readonly AgentSummary[] }) {
  const name = nameIn(agents)(agentId)
  return (
    <span className="wst-who">
      <GoalGlyph id={agentId} agents={agents} />
      <span className="wst-name" title={name}>
        {name}
      </span>
    </span>
  )
}

function Side({ row, now, agents }: { row: StepRow } & Pick<Shown, 'now' | 'agents'>) {
  if (!row.side) return null
  const words =
    'since' in row.side
      ? forWords(now - Date.parse(row.side.since))
      : 'at' in row.side
        ? clock(row.side.at)
        : 'waitsFor' in row.side
          ? `waits for ${nameIn(agents)(row.side.waitsFor)}`
          : row.side.words
  return <span className="wst-side">{words}</span>
}

function Step({ row, agents, several, now, onAnswer }: { row: StepRow } & Shown) {
  const { ask } = row
  const steady = useSteady(row.text)
  // What it does now changes often; what the agent wrote itself doesn't.
  const text = row.quiet ? steady : row.text
  return (
    <li className={`wst-row is-${row.mark}${row.quiet ? ' is-quiet' : ''}`}>
      {several && row.agentId ? (
        <Who agentId={row.agentId} agents={agents} />
      ) : (
        <WorkMark mark={row.mark} />
      )}
      <span className="wst-text" title={text}>
        {text}
      </span>
      {ask && (
        <span className="wst-press" ref={requestPlace(`go-to:${ask.kind}:${ask.id}`)}>
          <button
            type="button"
            className="link"
            aria-label={`Answer: ${row.text}`}
            onClick={() => onAnswer(ask)}
          >
            Answer
          </button>
        </span>
      )}
      {row.screen && row.agentId && (
        <Link
          className="link"
          to={boldAgentScreenLink(row.agentId)}
          aria-label={`Watch ${nameIn(agents)(row.agentId)}’s ${row.screen}`}
        >
          {row.screen === 'desktop' ? 'Desktop' : 'Browser'}
        </Link>
      )}
      <Side {...{ row, now, agents }} />
    </li>
  )
}

const MARKS = { running: 'now', done: 'done', failed: 'failed', stopped: 'stopped' } as const
/** A command or an own sub-agent, under the step it runs beside. `two`: with a second line for what a sub-agent does now. */
function Run({ row: { item, alone, key }, two, now }: { row: RunRow; two: boolean; now: number }) {
  const { busy, problem, stop } = useStop(item)
  const runs = item.state === 'running'
  const open = item.kind === 'command' ? 'Output' : 'Open'
  const step = useSteady(stepWords(item))
  const isTwo = two && hasStep(item)
  const asks = runs && item.asks === true
  const words = item.only && runs ? `${item.name} · ${stateWord(item).toLowerCase()}` : item.name
  return (
    <li className={`wst-item${isTwo ? ' is-two' : ''}${alone ? ' is-alone' : ''}`} data-run={key}>
      <div className={`wst-row wst-run${alone ? ' is-alone' : ''}`}>
        {alone && <WorkMark mark={MARKS[item.state]} />}
        {problem ? (
          <span className="wst-text is-bad" role="alert" title={problem}>
            {problem}
          </span>
        ) : (
          <span className={`wst-text${item.kind === 'command' ? ' is-command' : ''}`} title={words}>
            {words}
          </span>
        )}
        <button
          type="button"
          className="link"
          aria-label={`${open}: ${item.name}`}
          onClick={() => showOutput(item)}
        >
          {open}
        </button>
        {runs && item.canStop && (
          <span className="wst-press" ref={requestPlace(`stop:${key}`)}>
            <button
              type="button"
              className="link"
              aria-label={`${busy ? 'Stopping' : 'Stop'}: ${item.name}`}
              disabled={busy}
              onClick={stop}
            >
              {busy ? 'Stopping…' : 'Stop'}
            </button>
          </span>
        )}
        <span
          className={`wst-side${item.state === 'failed' ? ' is-bad' : ''}${asks && !isTwo ? ' is-asks' : ''}`}
        >
          {!runs
            ? stateWord(item)
            : asks && !isTwo
              ? 'asks you'
              : forWords(now - Date.parse(item.startedAt))}
        </span>
      </div>
      {/* Nothing announces it: it changes too often to be read out. */}
      {isTwo && (
        <p className={`wst-step${asks ? ' is-asks' : ''}`} title={asks ? undefined : step}>
          {asks ? 'Waits for your yes' : step}
        </p>
      )}
    </li>
  )
}

export function WorkSection({ section, ...shown }: { section: Section } & Shown) {
  const { name, rows, two, of } = section
  return (
    <section>
      <h4 className={`wst-title is-${name}`}>
        {SECTION[name]}
        {of !== null && <span>{`${rows.length} of ${of}`}</span>}
      </h4>
      <ul>
        {rows.map((row) =>
          row.kind === 'run' ? (
            <Run key={row.key} {...{ row, two }} now={shown.now} />
          ) : (
            <Step key={row.key} row={row} {...shown} />
          ),
        )}
      </ul>
    </section>
  )
}
export const runsIn = (sections: readonly Section[]) =>
  sections.flatMap(({ rows }) => rows.flatMap((row) => (row.kind === 'run' ? [row.item] : [])))
