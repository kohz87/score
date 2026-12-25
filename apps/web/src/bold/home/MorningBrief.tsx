import type { AgentSummary, Brief, BriefLine } from '@score/contract'
import { useId, type ReactNode } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import {
  clockIn,
  countWords,
  isEmpty,
  sinceWords,
  weekday,
  wholeDay,
  type BriefBlock,
} from './brief-words.ts'
import type { Settled } from './SuggestionRow.tsx'
import { Suggestions } from './Suggestions.tsx'
import { WhereRead } from './WhereRead.tsx'
import './morning-brief.css'

/** The morning brief and the suggestions, as one message on Home that folds to a line. */
export function MorningBrief({
  block: { brief, suggestions },
  settled,
  name,
  agents,
  nameOf,
  folded,
  onFold,
  onSettled,
}: {
  block: BriefBlock
  settled: Settled[]
  /** Of the main agent. */
  name: string
  agents: AgentSummary[]
  nameOf: (agentId: string) => string
  folded: boolean
  onFold: (folded: boolean) => void
  onSettled: (settled: Settled) => void
}) {
  const ids = useId()
  const shown = suggestions.length + settled.length > 0
  const head = brief ? `Your brief for ${weekday(brief.day)}` : `Suggestions from ${name}`
  const toggle = (
    <button
      type="button"
      className="btn sm ghost"
      aria-expanded={!folded}
      aria-label={`${folded ? 'Open' : 'Fold'}: ${head}`}
      onClick={() => onFold(!folded)}
    >
      {folded ? 'Open' : 'Fold'}
    </button>
  )
  if (folded)
    return (
      <section className="bold-brief shut" data-protected="flex" data-held aria-label={head}>
        <b>{head}</b>
        <span className="bold-home-quiet">
          {countWords(
            brief,
            suggestions.filter(({ id }) => !settled.some((one) => one.id === id)).length,
          )}
        </span>
        {toggle}
      </section>
    )
  return (
    <section
      className="bold-brief"
      data-protected="block"
      data-held
      aria-labelledby={`${ids}-title`}
    >
      <header className="bold-brief-head">
        <div>
          <h2 id={`${ids}-title`}>{brief ? 'Good morning' : 'Suggestions'}</h2>
          <p className="bold-home-quiet">
            {brief
              ? `${wholeDay(brief.day)} · from ${name} at ${clockIn(brief.at, brief.timezone)}`
              : `From ${name}, while looking around`}
          </p>
        </div>
        {toggle}
      </header>
      {brief?.opening && <p className="bold-brief-opening">{brief.opening}</p>}
      {brief && <Waiting brief={brief} agents={agents} />}
      {shown && (
        <Part title={brief ? 'Suggestions' : null}>
          <Suggestions {...{ suggestions, settled, nameOf, onSettled }} />
        </Part>
      )}
      {brief && <Day brief={brief} agents={agents} />}
      {brief && isEmpty(brief) && !shown && (
        <p className="bold-brief-opening">Nothing waits for you, and nothing is due today.</p>
      )}
      {brief?.missing.map((text) => (
        <p key={text} className="bold-home-quiet bold-brief-missing">
          {text}
        </p>
      ))}
    </section>
  )
}

function Part({ title, children }: { title: string | null; children: ReactNode }) {
  return (
    <div className="bold-brief-part">
      {title && <h3>{title}</h3>}
      {children}
    </div>
  )
}

const More = ({ count }: { count: number }) =>
  count > 0 && <p className="bold-home-quiet bold-brief-more">and {count} more</p>

const Mark = ({ id, agents }: { id: string | null; agents: AgentSummary[] }) => {
  const agent = agents.find((one) => one.id === id)
  return (
    <span className="bold-brief-mark">
      {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
    </span>
  )
}

/** What needs the person, and what went wrong: each opens where it is decided. */
function Waiting({
  brief: { waits, failed, more },
  agents,
}: {
  brief: Brief
  agents: AgentSummary[]
}) {
  const lines = (rows: BriefLine[]) => (
    <ul className="bold-brief-list">
      {rows.map(({ id, text, link, agentId, over, count }) => (
        <li key={id} className={`bold-brief-row${over ? ' bold-brief-over' : ''}`}>
          <Mark id={agentId} agents={agents} />
          <span className="bold-brief-text">
            {text}
            {over ? (
              <span className="bold-brief-why">Done since</span>
            ) : (
              count > 1 && <span className="bold-brief-why">{count} times</span>
            )}
          </span>
          {link && !over && (
            <WhereRead link={link} className="btn sm">
              Open<span className="bold-sr-only">: {text}</span>
            </WhereRead>
          )}
        </li>
      ))}
    </ul>
  )
  return (
    <>
      {waits.length > 0 && (
        <Part title="Needs you">
          {lines(waits)}
          <More count={more.waits} />
        </Part>
      )}
      {failed.length > 0 && (
        <Part title="Went wrong">
          {lines(failed)}
          <More count={more.failed} />
        </Part>
      )}
    </>
  )
}

function Day({ brief, agents }: { brief: Brief; agents: AgentSummary[] }) {
  const { today, done, more } = brief
  if (today.length + done.length === 0) return null
  return (
    <div className="bold-brief-two">
      {today.length > 0 && (
        <Part title="Today">
          <ul className="bold-brief-list">
            {today.map(({ time, text, link, minutes }, index) => (
              <li key={`${index}-${text}`} className="bold-brief-hour">
                <span className="mono">{time ?? 'All day'}</span>
                <WhereRead link={link} className="bold-brief-link">
                  {text}
                </WhereRead>
                <span className="bold-home-quiet">{minutes !== null && `${minutes} min`}</span>
              </li>
            ))}
          </ul>
          <More count={more.today} />
        </Part>
      )}
      {done.length > 0 && (
        <Part title={`Done since ${sinceWords(brief)}`}>
          <ul className="bold-brief-list">
            {done.map(({ id, text, link, agentId }) => (
              <li key={id} className="bold-brief-done">
                <Mark id={agentId} agents={agents} />
                <WhereRead link={link} className="bold-brief-link">
                  {text}
                </WhereRead>
              </li>
            ))}
          </ul>
          <More count={more.done} />
        </Part>
      )}
    </div>
  )
}
