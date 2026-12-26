import type { AgentSummary, TaskDetail, TaskSummary } from '@score/contract'
import { useState } from 'react'
import { Link } from 'react-router'
import { agentDisplayName } from '../bold-agents.ts'
import { boldTaskLink } from '../bold-links.ts'
import { useOpening } from '../OpeningText.tsx'
import { readTask } from '../room/task-queries.ts'
import { ClockIcon } from './ClockIcon.tsx'
import { repeatLink } from './repeat-link.ts'
import { startFormOf, whenOf, withoutTime } from './start-form.ts'
import { heldUp, waitSentence } from './start-words.ts'
import { StartChoice } from './StartChoice.tsx'
import { useMinute } from './use-minute.ts'
import { useStartChange } from './use-start-change.ts'
import { useStartStop } from './use-unwatched.ts'

/** "When it starts" in the details of a task that hasn't begun, and the way to choose something else. */
export function TaskStartSection({
  task,
  detail,
  tasks,
  agents,
  editing,
  onEditing,
}: {
  task: TaskSummary
  detail: TaskDetail | undefined
  tasks: readonly TaskSummary[]
  agents: readonly AgentSummary[]
  editing: boolean
  onEditing: (on: boolean) => void
}) {
  const now = useMinute()
  const change = useStartChange(task)
  const { start } = task
  const blocked = task.hermesStatus === 'blocked'
  if (!start || (blocked && !editing)) return null
  const words = waitSentence(start, now)
  const held = heldUp(start)
  const by =
    start.by === null || start.by === 'you' ? null : agents.find(({ id }) => id === start.by)
  const setBy = start.by && start.by !== 'you' ? (by ? agentDisplayName(by) : start.by) : null
  const waits = start.at !== null || start.after.length > 0
  if (editing)
    return (
      <StartEditor
        key={task.id}
        {...{ task, detail, tasks, agents, now, change }}
        onDone={() => onEditing(false)}
      />
    )
  return (
    <section className="bold-tb-section bold-ts-section" aria-label="When it starts">
      <h3>When it starts</h3>
      <p className="bold-ts-line">
        <ClockIcon />
        <span>
          {start.wanted
            ? (words ?? 'As soon as its agent is free')
            : words
              ? `When you start it. ${words}`
              : 'When you start it'}
          {start.after.length > 0 && start.rule === 'ended' && ', whatever comes out'}
        </span>
      </p>
      {setBy && <p className="bold-tb-hint">Set by {setBy}</p>}
      {held && (
        <p className="bold-ts-held">
          {held.text} <Link to={boldTaskLink(held.id)}>Open it</Link>, or start this one now.
        </p>
      )}
      <span className="bold-tb-actions">
        {/* What has to be read first has its buttons above, below all that its agent gets. */}
        {waits && task.need?.kind !== 'start' && !task.readFirst && (
          <button
            type="button"
            className="btn sm"
            disabled={change.busy}
            onClick={() => void change.save({ kind: 'now' })}
          >
            Start now
          </button>
        )}
        <button
          type="button"
          className="btn sm ghost"
          disabled={change.busy}
          onClick={() => onEditing(true)}
        >
          {start.at ? 'Change time…' : 'Choose when…'}
        </button>
        {start.at && !task.readFirst && (
          <button
            type="button"
            className="btn sm ghost"
            disabled={change.busy}
            onClick={() => void change.save(withoutTime(start))}
          >
            Take the time off
          </button>
        )}
      </span>
      {change.error && (
        <span className="bold-request-error" role="alert">
          {change.error}
        </span>
      )}
    </section>
  )
}

function StartEditor({
  task,
  detail,
  tasks,
  agents,
  now,
  change,
  onDone,
}: {
  task: TaskSummary
  detail: TaskDetail | undefined
  tasks: readonly TaskSummary[]
  agents: readonly AgentSummary[]
  now: Date
  change: ReturnType<typeof useStartChange>
  onDone: () => void
}) {
  const [form, setForm] = useState(() => startFormOf(task.start))
  const [problem, setProblem] = useState<string | null>(null)
  // The task as the person read it when they began; after a refusal, as it stands now.
  const [read, setRead] = useState<Pick<TaskSummary, 'updatedAt' | 'start'>>(task)
  // A time is a Start that comes later: the text of what nobody has read stands above, and that version is the one meant.
  const opening = useOpening(task, task.readFirst === true)
  const agent = agents.find(({ id }) => id === task.assignee)
  const others = tasks.filter(
    (other) => other.id !== task.id && other.by === 'score' && other.column !== 'done',
  )
  const made = whenOf(form, now, read.start?.at ?? null)
  const stop = useStartStop(task.assignee ?? '', form, others)
  async function save() {
    if ('problem' in made) return setProblem(made.problem)
    setProblem(null)
    if (task.readFirst) {
      if (opening.data && (await change.save(made.when, opening.data.updatedAt)) === 'saved')
        onDone()
      return
    }
    let known = read
    // Somebody may change it again while this is sent; after a few times the person looks first.
    for (let tries = 0; tries < 4; tries += 1) {
      const answer = await change.save(made.when, known.updatedAt)
      if (answer === 'saved') return onDone()
      const fresh = answer === 'changed' ? await readTask(task.id).catch(() => null) : null
      if (!fresh) return
      setRead(fresh)
      const same = (one: typeof known) => JSON.stringify([one.start?.at, one.start?.rule, one.start?.wanted, one.start?.after.map(({ id }) => id)]) // prettier-ignore
      if (same(fresh) !== same(known)) {
        change.setError(null)
        const words = fresh.start ? (waitSentence(fresh.start, now) ?? (fresh.start.wanted ? 'now' : 'when you start it')) : 'it has begun' // prettier-ignore
        return setProblem(`Somebody changed when it starts meanwhile: ${words}. Your choice still stands here. Save again to keep it.`) // prettier-ignore
      }
      known = fresh
    }
  }
  const error = problem ?? change.error
  return (
    <form
      className="bold-tb-section bold-ts-section"
      aria-label="When it starts"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <StartChoice
        {...{ form, now, agent, stop }}
        tasks={others}
        repeat={
          detail && (
            <Link
              className="bold-ts-more"
              {...repeatLink({
                ...{ title: detail.title, body: detail.body, agentId: task.assignee ?? '' },
                ...{ roomId: task.roomId ?? '', at: form },
              })}
            >
              Repeat it…
            </Link>
          )
        }
        onChange={(patch) => {
          setProblem(null)
          setForm((old) => ({ ...old, ...patch }))
        }}
      />
      {error && (
        <span className="bold-request-error" role="alert">
          {error}
        </span>
      )}
      <span className="bold-tb-actions">
        <button
          type="submit"
          className="btn sm primary"
          disabled={change.busy || stop !== null || (task.readFirst === true && !opening.data)}
        >
          {change.busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn sm ghost" disabled={change.busy} onClick={onDone}>
          Cancel
        </button>
      </span>
    </form>
  )
}
