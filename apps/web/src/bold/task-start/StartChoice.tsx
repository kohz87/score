import type { AgentSummary, TaskSummary } from '@score/contract'
import { useId, type ReactNode } from 'react'
import { Link } from 'react-router'
import { agentDisplayName } from '../bold-agents.ts'
import { boldAgentAccessLink } from '../bold-links.ts'
import { zoneLabel } from '../repeating/schedule-words.ts'
import { ClockIcon } from './ClockIcon.tsx'
import { hasTasks, hasTime, whenOf, type StartForm, type StartKind } from './start-form.ts'
import type { StartsAlone } from './starts-alone.ts'
import { lastDay, shortCuts, waitSentence } from './start-words.ts'
import { TaskPicker } from './TaskPicker.tsx'

const KINDS: { id: StartKind; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'time', label: 'At a time' },
  { id: 'after', label: 'After other tasks' },
  { id: 'myself', label: 'I start it myself' },
]

/** One question, "When does it start?", in New task and in the details of a task that hasn't begun. */
export function StartChoice({
  form,
  now,
  agent,
  stop,
  tasks,
  repeat,
  onChange,
}: {
  form: StartForm
  now: Date
  agent: AgentSummary | undefined
  /** This agent may not start work that nobody watches, and this would be some. */
  stop: StartsAlone | null
  /** The tasks it can wait for. */
  tasks: readonly TaskSummary[]
  /** The way to a job that comes again. */
  repeat: ReactNode
  onChange: (patch: Partial<StartForm>) => void
}) {
  const id = useId()
  const [time, others] = [hasTime(form), hasTasks(form)]
  const chosen = whenOf(form, now)
  const wait = 'when' in chosen && chosen.when.kind === 'wait' ? chosen.when : null
  const sentence =
    wait &&
    waitSentence(
      {
        ...{ at: wait.at ?? null, rule: wait.rule ?? 'done' },
        after: (wait.after ?? []).map((one) => ({ key: tasks.find((task) => task.id === one)?.key ?? 'a task' })), // prettier-ignore
      },
      now,
    )
  const timeField = time && (
    <div className="bold-ts-part" key="time">
      <div className="bold-ts-cuts" role="group" aria-label="Short cuts">
        {shortCuts(now).map(({ label, form: cut }) => (
          <button
            key={label}
            type="button"
            aria-pressed={form.date === cut.date && form.time === cut.time}
            onClick={() => onChange(cut)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="bold-ts-row">
        <input
          type="date"
          className="bold-tb-field"
          aria-label="Day"
          value={form.date}
          max={lastDay(now)}
          onChange={(event) => onChange({ date: event.target.value })}
        />
        <input
          type="time"
          className="bold-tb-field"
          aria-label="Time"
          value={form.time}
          onChange={(event) => onChange({ time: event.target.value })}
        />
        <span className="bold-tb-hint">your time ({zoneLabel(now)})</span>
      </div>
    </div>
  )
  const tasksField = others && (
    <div className="bold-ts-part" key="tasks">
      <TaskPicker tasks={tasks} picked={form.after} onPick={(after) => onChange({ after })} />
      <label className="bold-ts-check">
        <input
          type="checkbox"
          checked={form.rule === 'ended'}
          onChange={(event) => onChange({ rule: event.target.checked ? 'ended' : 'done' })}
        />
        <span>Also when one went wrong or still waits for your look</span>
      </label>
    </div>
  )
  return (
    <fieldset className="bold-tb-start bold-ts">
      <legend className="bold-tb-label">When does it start?</legend>
      <div className="bold-ts-kinds">
        {KINDS.map(({ id: kind, label }) => (
          <label key={kind} data-on={form.kind === kind}>
            <input
              type="radio"
              name={`${id}-start`}
              checked={form.kind === kind}
              onChange={() => onChange({ kind, both: false })}
            />
            {label}
          </label>
        ))}
      </div>
      {form.kind === 'after' ? [tasksField, timeField] : [timeField, tasksField]}
      {(time || others) && (
        <button
          type="button"
          className="bold-ts-more"
          onClick={() => onChange({ both: !form.both })}
        >
          {form.kind === 'time'
            ? form.both
              ? 'Don’t wait for other tasks'
              : '+ Also wait for other tasks'
            : form.both
              ? 'Without a time'
              : '+ Also not before a time'}
        </button>
      )}
      {stop ? (
        <p className="bold-ts-stop" role="alert">
          {agent ? agentDisplayName(agent) : 'This agent'} works only while you ask it to, so it
          can’t{' '}
          {stop.key === null ? (
            'start at a set time.'
          ) : (
            <>
              go on after <span className="bold-ts-whole">{stop.key}</span>, which{' '}
              {stop.how === 'outside'
                ? 'was started from outside Score. Choose another agent, or start this yourself.'
                : 'starts by itself.'}
            </>
          )}
          {stop.how === 'schedule' && (
            <>
              {' '}
              To allow it, turn on “May work on schedules”{' '}
              {agent && <Link to={boldAgentAccessLink(agent.id)}>on its page, under Access</Link>}.
            </>
          )}
        </p>
      ) : (
        sentence && (
          <p className="bold-ts-says" role="status">
            <ClockIcon />
            <span>
              {sentence}
              {time && '. You don’t have to be here; what it asks waits in Needs you.'}
            </span>
          </p>
        )
      )}
      {time && repeat}
    </fieldset>
  )
}
