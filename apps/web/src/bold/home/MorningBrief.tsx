import {
  nothingWords,
  type AgentSummary,
  type Brief,
  type BriefHour,
  type BriefLine,
} from '@score/contract'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import {
  clockIn,
  countWords,
  greeting,
  isEmpty,
  sinceWords,
  weekday,
  wholeDay,
  type BriefBlock,
} from './brief-words.ts'
import { toTop } from './brief-place.ts'
import { useFirst } from './MoreRows.tsx'
import type { Settled } from './SuggestionRow.tsx'
import { Suggestions } from './Suggestions.tsx'
import { WhereRead } from './WhereRead.tsx'
import './morning-brief.css'

/** The morning brief and the suggestions, as one message on Home that folds to a line. */
export function MorningBrief({
  block: { brief, suggestions },
  now,
  settled,
  name,
  agents,
  nameOf,
  folded,
  onFold,
  onSettled,
}: {
  block: BriefBlock
  now: number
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
  const card = useRef<HTMLElement>(null)
  const was = useRef(folded)
  useLayoutEffect(() => {
    if (was.current === folded) return
    was.current = folded
    toTop(card.current)
    // The button that was pressed is another one now.
    if (document.activeElement === document.body)
      card.current?.querySelector<HTMLElement>('[data-fold]')?.focus({ preventScroll: true })
  }, [folded])
  const shown = suggestions.length + settled.length > 0
  const head = brief ? `Your brief for ${weekday(brief.day)}` : `Suggestions from ${name}`
  const nothing = brief && isEmpty(brief) ? nothingWords(brief.unread) : null
  const toggle = (
    <button
      type="button"
      className="btn sm ghost"
      data-fold
      aria-expanded={!folded}
      aria-label={`${folded ? 'Open' : 'Fold'}: ${head}`}
      onClick={() => onFold(!folded)}
    >
      {folded ? 'Open' : 'Fold'}
    </button>
  )
  if (folded)
    return (
      <section
        ref={card}
        className="bold-brief shut"
        data-protected="flex"
        data-held
        aria-label={head}
      >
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
      ref={card}
      className="bold-brief"
      data-protected="block"
      data-held
      aria-labelledby={`${ids}-title`}
    >
      <header className="bold-brief-head">
        <div>
          <h2 id={`${ids}-title`}>{brief ? greeting(now, brief.timezone) : 'Suggestions'}</h2>
          <p className="bold-home-quiet">
            {brief
              ? `${wholeDay(brief.day)} · from ${name} at ${clockIn(brief.at, brief.timezone)}`
              : `From ${name}, while looking around`}
          </p>
        </div>
        {toggle}
      </header>
      {brief?.opening && <p className="bold-brief-opening">{brief.opening}</p>}
      {brief && (
        <Lines title="Needs you" rows={brief.waits} left={brief.more.waits} agents={agents} />
      )}
      {shown && (
        <Part title={brief ? 'Suggestions' : null}>
          <Suggestions {...{ suggestions, settled, nameOf, onSettled }} />
        </Part>
      )}
      {brief && (
        <Lines title="Went wrong" rows={brief.failed} left={brief.more.failed} agents={agents} />
      )}
      {brief && <Day brief={brief} agents={agents} />}
      {brief && nothing && !shown && <p className="bold-brief-opening">{nothing}</p>}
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

const Mark = ({ id, agents }: { id: string | null; agents: AgentSummary[] }) => {
  const agent = agents.find((one) => one.id === id)
  return (
    <span className="bold-brief-mark">
      {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
    </span>
  )
}

/** What needs the person, or what went wrong: each opens where it is decided. */
function Lines({
  title,
  rows,
  left,
  agents,
}: {
  title: string
  rows: BriefLine[]
  left: number
  agents: AgentSummary[]
}) {
  const { shown, more } = useFirst(rows, { of: title, size: ({ count }) => count, left })
  if (rows.length === 0) return null
  return (
    <Part title={title}>
      <ul className="bold-brief-list">
        {shown.map(({ id, text, link, agentId, over, count }) => (
          <li key={id} className={`bold-brief-row${over ? ' bold-brief-over' : ''}`}>
            <Mark id={agentId} agents={agents} />
            <span className="bold-brief-text">
              {text}
              {over ? (
                <span className="bold-brief-why">Not waiting any more</span>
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
      {more}
    </Part>
  )
}

function Day({ brief, agents }: { brief: Brief; agents: AgentSummary[] }) {
  const { today, done, more } = brief
  if (today.length + done.length === 0) return null
  return (
    <div className="bold-brief-two">
      {today.length > 0 && <Today rows={today} left={more.today} />}
      {done.length > 0 && (
        <Done
          title={`Done since ${sinceWords(brief)}`}
          rows={done}
          left={more.done}
          agents={agents}
        />
      )}
    </div>
  )
}

function Today({ rows, left }: { rows: BriefHour[]; left: number }) {
  const { shown, more } = useFirst(rows, { of: 'Today', left })
  return (
    <Part title="Today">
      <ul className="bold-brief-list">
        {shown.map(({ time, text, link, minutes }, index) => (
          <li key={`${index}-${text}`} className="bold-brief-hour">
            <span className="mono">{time ?? 'All day'}</span>
            <WhereRead link={link} className="bold-brief-link">
              {text}
            </WhereRead>
            <span className="bold-home-quiet">{minutes !== null && `${minutes} min`}</span>
          </li>
        ))}
      </ul>
      {more}
    </Part>
  )
}

function Done({
  title,
  rows,
  left,
  agents,
}: {
  title: string
  rows: BriefLine[]
  left: number
  agents: AgentSummary[]
}) {
  const { shown, more } = useFirst(rows, { of: 'Done', left })
  return (
    <Part title={title}>
      <ul className="bold-brief-list">
        {shown.map(({ id, text, link, agentId }) => (
          <li key={id} className="bold-brief-done">
            <Mark id={agentId} agents={agents} />
            <WhereRead link={link} className="bold-brief-link">
              {text}
            </WhereRead>
          </li>
        ))}
      </ul>
      {more}
    </Part>
  )
}
