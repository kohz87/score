import { GOAL_TEXT_MAX, type AgentSummary, type GoalEnd, type GoalView } from '@score/contract'
import { useEffect, useId, useRef, useState } from 'react'
import { PHONE_QUERY, useMediaQuery, useTouchPhone } from '../../data/use-media.ts'
import { requestPlace } from '../room/press-guard.ts'
import {
  dayWords,
  lastRound,
  listOf,
  namesAt,
  nextAt,
  ordersOf,
  roundsOf,
} from './goal-form-model.ts'
import { GoalFoot } from './GoalBefore.tsx'
import { useGoalWork } from './goal-work-queries.ts'
import { GoalAgents } from './GoalAgents.tsx'
import { GoalGit } from './GoalGit.tsx'
import { turnsWords } from './goal-words.ts'
import { GoalFolder } from './GoalFolder.tsx'
import { GoalRoomAgents } from './GoalRoomAgents.tsx'
import { GoalMore } from './GoalMore.tsx'
import { Choice, GoalGlyph, Tick } from './goal-parts.tsx'
import { toMessageBox, useGoalForm, type GoalForm as Form } from './use-goal-form.ts'
import { useGoalGit } from './use-goal-git.ts'

const ENDS = [
  ['rounds', 'After rounds'],
  ['time', 'At a time'],
  ['me', 'When I stop it'],
] as const

/** The card of a goal (decision 240): what the person wants, who works on it, and when it ends. */
export function GoalForm({
  goal,
  agents,
  mode,
  onClose,
}: {
  goal: GoalView
  agents: readonly AgentSummary[]
  mode: 'fill' | 'change'
  onClose?: () => void
}) {
  const id = useId()
  const form = useGoalForm(goal, mode)
  const { problem, busy } = form
  const change = mode === 'change'
  const [now] = useState(() => new Date())
  const phone = useMediaQuery(PHONE_QUERY)
  const only = change && phone
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    if (problem && problem.at !== 'card')
      root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [problem])
  const agentsOn = listOf(form.filled.orders, goal.offers, goal.room).length
  const starter = goal.agents.find(({ starts }) => starts)?.name ?? 'The agent'
  const { noStart } = goal.offers
  const work = useGoalWork(change ? null : goal.id)
  const { starts } = form.filled.orders
  const git = useGoalGit(goal, starts, !change && noStart === null && agentsOn > 0)
  /** The card is filled in anywhere, and started on a computer (decision 257). The server says what may start. */
  const phoneHere = useTouchPhone()
  /** Why it can't start is said once: by the card where nobody is on it or Git is missing, else by the line under the buttons. */
  const elsewhere = phoneHere && noStart === null && agentsOn > 0 && !git.missing
  /** What was pressed took the card away. */
  const over = (act: Promise<boolean>) =>
    void act.then((done) => {
      if (!done) return
      onClose?.()
      toMessageBox()
    })
  const wrong = (at: 'text' | 'end') =>
    problem?.at === at && (
      <p className="goal-error" role="alert" id={`${id}-${at}`}>
        {problem.words}
      </p>
    )
  return (
    <section
      ref={root}
      className="goal-card bold-goal-form"
      data-protected="flex"
      data-decision
      aria-labelledby={`${id}-title`}
    >
      <div className="goal-head">
        <h2 id={`${id}-title`} tabIndex={-1} data-goal-title>
          {change ? 'Change the goal' : 'Goal'}
        </h2>
        {change ? (
          <span className="goal-quiet">
            {lastRound(goal.orders, goal.round, now)
              ? 'This is the last round'
              : `Holds from round ${goal.round + 1}`}
          </span>
        ) : busy === 'draft' ? (
          <span className="goal-quiet goal-busy" role="status">
            <i className="goal-spin" /> {starter} writes a draft…
          </span>
        ) : (
          goal.offers.draft && (
            <button type="button" className="goal-link" onClick={() => void form.draft()}>
              Draft it for me
            </button>
          )
        )}
      </div>
      {!only && (
        <>
          <GoalText {...{ id, form, goal, agents }}>{wrong('text')}</GoalText>
          {goal.room ? (
            <GoalRoomAgents {...{ form, goal, agents }} />
          ) : (
            <GoalAgents {...{ form, goal, agents }} />
          )}
          {agentsOn > 0 && (
            <>
              <GoalFolder goal={goal} starts={starts} />
              <GoalGit goalId={goal.id} state={git} form={form} />
            </>
          )}
        </>
      )}
      <GoalEnds {...{ id, form, goal }}>{wrong('end')}</GoalEnds>
      <GoalMore {...{ form, goal, only }} />
      <div>
        {!change && noStart && <p className="goal-no-start">{noStart}</p>}
        <div className="goal-acts" ref={requestPlace(`goal-${mode}:${goal.id}`)}>
          {change ? (
            <>
              <button
                type="button"
                className="btn primary"
                disabled={busy !== null}
                onClick={() => void form.save().then((saved) => saved && onClose?.())}
              >
                Save
              </button>
              <button type="button" className="btn ghost" onClick={onClose}>
                Close
              </button>
              {!phone && (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy !== null}
                  onClick={() => over(form.end())}
                >
                  End the goal
                </button>
              )}
            </>
          ) : (
            <>
              {!noStart && !phoneHere && (
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy !== null || agentsOn === 0 || git.missing || git.looking}
                  onClick={() => over(form.start())}
                >
                  Start
                </button>
              )}
              <button
                type="button"
                className="btn ghost"
                disabled={busy !== null}
                onClick={() => over(form.end())}
              >
                Discard
              </button>
            </>
          )}
        </div>
        {problem?.at === 'card' && (
          <p className="goal-error" role="alert">
            {problem.words}{' '}
            {form.behind() && (
              <button type="button" className="goal-link" onClick={form.readAgain}>
                Show the newer card
              </button>
            )}
          </p>
        )}
        {!change && (
          <GoalFoot
            {...{ work, elsewhere }}
            lowDisk={Object.keys(form.filled.orders.screens).length ? git.place?.lowDisk : null}
          />
        )}
      </div>
    </section>
  )
}

function GoalText({
  id,
  form,
  goal,
  agents,
  children,
}: {
  id: string
  form: Form
  goal: GoalView
  agents: readonly AgentSummary[]
  children: React.ReactNode
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState<number | null>(null)
  const { text } = form.filled.orders
  const names = caret === null ? null : namesAt(text, caret, goal.offers)
  const say = (words: string) =>
    form.write((filled) => ({ ...filled, orders: { ...filled.orders, text: words } }))
  const failed = form.problem?.at === 'text'
  return (
    <div
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setCaret(null)
      }}
    >
      <label className="bold-sr-only" htmlFor={`${id}-goal`}>
        Goal
      </label>
      <textarea
        ref={field}
        id={`${id}-goal`}
        className="goal-field goal-text"
        rows={4}
        maxLength={GOAL_TEXT_MAX}
        placeholder="What do you want? Name agents with @ if you like, and say who does what."
        value={text}
        aria-invalid={failed || undefined}
        aria-describedby={failed ? `${id}-text` : undefined}
        onChange={(event) => {
          say(event.target.value)
          setCaret(event.target.selectionStart)
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
      />
      {names && (
        <div className="goal-chips goal-names" role="group" aria-label="Agents to name">
          {names.agents.map(({ agentId, name }) => (
            <button
              key={agentId}
              type="button"
              className="goal-chip"
              onClick={() => {
                const front = `${text.slice(0, names.start)}${agentId} `
                say(front + text.slice(caret ?? names.start).replace(/^ /, ''))
                setCaret(null)
                requestAnimationFrame(() => {
                  field.current?.focus()
                  field.current?.setSelectionRange(front.length, front.length)
                })
              }}
            >
              <GoalGlyph id={agentId} agents={agents} />
              {name}
            </button>
          ))}
        </div>
      )}
      {children}
    </div>
  )
}

function GoalEnds({
  id,
  form,
  goal,
  children,
}: {
  id: string
  form: Form
  goal: GoalView
  children: React.ReactNode
}) {
  const { orders, rounds, time } = form.filled
  const { end } = orders
  const [now] = useState(() => new Date())
  const sent = ordersOf(form.filled, now).end
  const failed = form.problem?.at === 'end'
  const invalid = {
    'aria-invalid': failed || undefined,
    'aria-describedby': failed ? `${id}-end` : undefined,
  }
  const choose = (kind: GoalEnd['kind']) =>
    form.write((filled) => {
      const at = nextAt(filled.time, new Date()) ?? nextAt('18:00', new Date())!
      const next: GoalEnd = kind === 'me' ? { kind } : kind === 'time' ? { kind, at } : { kind, rounds: 10 } // prettier-ignore
      return { ...filled, orders: { ...filled.orders, end: next } }
    })
  return (
    <div>
      <span className="goal-label" aria-hidden="true">
        Ends
      </span>
      <div className="goal-ends">
        <Choice
          name={`${id}-ends`}
          label="Ends"
          options={ENDS}
          value={end.kind}
          onChange={choose}
        />
        {end.kind === 'rounds' && (
          <label className="goal-end">
            <span className="bold-sr-only">Rounds</span>
            <input
              className="goal-field"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={rounds}
              {...invalid}
              onChange={({ target }) =>
                form.write((filled) => ({ ...filled, rounds: target.value }))
              }
            />
            <span>
              {turnsWords(
                roundsOf(rounds),
                listOf(orders, goal.offers, goal.room).length,
                goal.round,
              )}
            </span>
          </label>
        )}
        {end.kind === 'time' && (
          <label className="goal-end">
            <span>Until</span>
            <input
              className="goal-field"
              type="time"
              value={time}
              {...invalid}
              onChange={({ target }) => form.write((filled) => ({ ...filled, time: target.value }))}
            />
          </label>
        )}
        {sent.kind === 'time' && (
          <span className="goal-quiet goal-end">{dayWords(sent.at, now)}</span>
        )}
        {end.kind === 'me' && (
          <p className="goal-quiet goal-end">It still pauses when it gets nowhere.</p>
        )}
      </div>
      {children}
      <Tick
        on={orders.stopEarly}
        onChange={(on) =>
          form.write((filled) => ({ ...filled, orders: { ...filled.orders, stopEarly: on } }))
        }
      >
        Stop early when nothing is left to do
      </Tick>
    </div>
  )
}
