import { needButton, type AgentSummary, type TaskSummary } from '@score/contract'
import { useState } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { agentDisplayName, agentNameColor } from './bold-agents.ts'
import {
  BOARD_PLACES,
  buttonMove,
  cardButtons,
  cardLine,
  DONE_LIMIT,
  elapsedLabel,
  isFinished,
  moveTo,
  placeOf,
  placeTitle,
  taskChat,
  taskMoves,
  type BoardPlace,
} from './bold-tasks-model.ts'
import { agentOf, type Lookup } from './bold-tasks-page-model.ts'
import { SeveralTasks } from './SeveralTasks.tsx'
import { ClockIcon } from './task-start/ClockIcon.tsx'
import { withoutTime } from './task-start/start-form.ts'
import {
  cardStart,
  gaveOutWords,
  heldUp,
  lateWords,
  waitsForAnything,
} from './task-start/start-words.ts'
import { useMinute } from './task-start/use-minute.ts'
import { useStartChange, type StartChange } from './task-start/use-start-change.ts'
import type { BoardDrag } from './use-board-drag.ts'
import type { TaskMover } from './use-task-mover.ts'

export function AgentTag({ agent }: { agent: AgentSummary | undefined }) {
  if (!agent) return <span className="bold-tb-agent bold-tb-agent--none">Unassigned</span>
  return (
    <span className="bold-tb-agent" style={{ color: agentNameColor(agent) }}>
      <AgentGlyph agent={agent} size="xs" bare decorative />
      {agentDisplayName(agent)}
    </span>
  )
}

/** The one chip of a card: "In review" (shown in Doing), else the task's badge. "Needs you" is the column's own name. */
function TaskChip({ task }: { task: TaskSummary }) {
  const { badge } = task
  if (task.resultNew) return <span className="bold-tb-badge">New result</span>
  // Score's badge of a blocked task says only "Blocked", which its column says too; the card's line says why.
  if (badge?.kind === 'blocked' && (task.need || cardLine(task))) return null
  // Said on a line of its own.
  if (badge?.kind === 'starts_after' && task.start) return null
  if (badge && badge.kind !== 'needs_you')
    return (
      <span className={`bold-tb-badge bold-tb-badge--${badge.kind}`} title={badge.label}>
        {badge.label}
      </span>
    )
  return task.column === 'in_review' && !isFinished(task) ? (
    <span className="bold-tb-badge">In review</span>
  ) : null
}

/** Where the task stands and where it can go from here: the menu of a phone, a keyboard and anyone who doesn't drag. */
function PlaceChoice({
  task,
  mover,
  change,
  onWhen,
}: {
  task: TaskSummary
  mover: TaskMover
  change: StartChange
  onWhen: () => void
}) {
  const here = placeOf(task)
  const moving = mover.moving(task)
  const places = BOARD_PLACES.filter(({ id }) => id === here || moveTo(task, id))
  const { start } = task
  const starts = start !== undefined && here === 'todo'
  if (places.length < 2) return null
  return (
    <select
      className="bold-tb-place"
      aria-label={`Move ${task.key} ${task.title}`}
      value={mover.placeOf(task)}
      disabled={moving || change.busy}
      onChange={(event) => {
        if (event.target.value === 'when') return onWhen()
        if (event.target.value === 'off') return void change.save(withoutTime(start!))
        const move = moveTo(task, event.target.value as BoardPlace)
        if (move) mover.choose(task, move)
      }}
    >
      {places.map(({ id, title }) => (
        <option key={id} value={id}>
          {id === 'doing' && moveTo(task, id)?.action === 'start_now' ? 'Start now' : title}
        </option>
      ))}
      {starts && (
        <optgroup label="When it starts">
          <option value="when">{start.at ? 'Change time…' : 'Choose when…'}</option>
          {start.at && !task.readFirst && <option value="off">Take the time off</option>}
        </optgroup>
      )}
    </select>
  )
}

function sentText(to: BoardPlace, status: string | null, who: string): string {
  if (to !== 'doing') return `Asked. It moves to ${placeTitle(to)} in a moment.`
  if (status === 'todo') return 'Asked. It moves when the tasks it waits for are done.'
  if (status === 'scheduled') return 'Asked. It moves when the pause is over.'
  return `Asked. It moves when ${who} begins.`
}

function TaskCard({
  task,
  lookup,
  mover,
  drag,
  now,
  onPick,
  onWhen,
}: {
  task: TaskSummary
  lookup: Lookup
  mover: TaskMover
  drag: BoardDrag
  now: Date
  onPick: () => void
  onWhen: () => void
}) {
  const change = useStartChange(task)
  const needs = placeOf(task) === 'needs_you'
  const agent = agentOf(lookup, task.assignee)
  const { busy, stopping, sent, status, error } = mover.stateOf(task)
  const movable = taskMoves(task).some((move) => move.to)
  const chat = taskChat(task, lookup.agents)
  const late = lateWords(task, now)
  const line = late ?? (cardLine(task) || gaveOutWords(task, now))
  const starts = cardStart(task, now)
  // A sentence of its own; "You start it" stands beside the agent's name.
  const waits = starts !== null && waitsForAnything(task)
  const byHand = !waits && task.start?.wanted === false && task.hermesStatus === 'todo'
  const held = heldUp(starts && task.start?.wanted ? task.start : undefined)
  const refused = drag.refusalOf(task)
  return (
    <article
      className={`bold-tb-card${needs ? ' bold-tb-need' : ''}`}
      // A card that waits for the person is a decision marker no theme may hide.
      data-protected={needs ? 'flex' : undefined}
      data-dragging={drag.task?.id === task.id || undefined}
      aria-label={task.title}
      data-task-card={task.id}
    >
      <div className="bold-tb-card-head">
        {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
        <button
          type="button"
          className="bold-tb-card-title"
          data-lifts=""
          aria-label={`${task.key} ${task.title}`}
          aria-haspopup="dialog"
          onClick={onPick}
        >
          {task.title}
        </button>
      </div>
      <div className="bold-tb-card-line">
        <span className="bold-tb-who" data-by-hand={byHand || undefined}>
          {[
            agent ? agentDisplayName(agent) : 'Unassigned',
            ...(waits || byHand ? [] : [starts ?? elapsedLabel(task)].filter(Boolean)),
          ].join(' · ')}
          {byHand && <span className="bold-ts-hand"> · {starts}</span>}
        </span>
        <PlaceChoice {...{ task, mover, change, onWhen }} />
      </div>
      {waits && (
        <p className="bold-ts-when">
          <ClockIcon />
          <span>{starts}</span>
        </p>
      )}
      {held && <p className="bold-tb-said">{held.text}</p>}
      {line && (
        <p className="bold-tb-said" title={line}>
          {line}
        </p>
      )}
      <div className="bold-tb-card-foot">
        {needs &&
          !busy &&
          cardButtons(task).map((button, index) => (
            <button
              key={button}
              type="button"
              className={index === 0 ? 'btn sm bold-tb-decide' : 'btn sm ghost'}
              aria-label={`${needButton(task.need!.kind, button)}: ${task.title}`}
              onClick={() => mover.choose(task, buttonMove(task, button)!)}
            >
              {needButton(task.need!.kind, button)}
            </button>
          ))}
        {needs && !task.need && !movable && !busy && (
          <button type="button" className="btn sm bold-tb-decide" onClick={onPick}>
            Review and decide
          </button>
        )}
        {chat && (
          <Link
            className="btn sm ghost bold-tb-chat"
            to={chat}
            draggable={false}
            aria-label={`Open chat of ${task.title}`}
          >
            Open chat
          </Link>
        )}
        <TaskChip task={task} />
      </div>
      {refused && (
        <p className="bold-tb-note" role="status">
          {refused}
        </p>
      )}
      {sent?.to && (
        <p className="bold-tb-note" role="status">
          {sentText(sent.to, status, agent ? agentDisplayName(agent) : 'an agent')}
        </p>
      )}
      {stopping && (
        <p className="bold-tb-note" role="status">
          Stopping the work…
        </p>
      )}
      {(error ?? change.error) && (
        <p className="bold-request-error" role="alert">
          {error ?? change.error}
        </p>
      )}
    </article>
  )
}

export function Column({
  id,
  title,
  tasks,
  none,
  lookup,
  mover,
  drag,
  onPick,
  onWhen,
}: {
  id: BoardPlace
  title: string
  tasks: TaskSummary[]
  /** What the column says while it holds no task. */
  none: string
  lookup: Lookup
  mover: TaskMover
  drag: BoardDrag
  onPick: (id: string) => void
  /** Opens the details where the person chooses when it starts. */
  onWhen: (id: string) => void
}) {
  const now = useMinute()
  const [all, setAll] = useState(false)
  const shown = id === 'done' && !all ? tasks.slice(0, DONE_LIMIT) : tasks
  const hidden = tasks.length - shown.length
  const word = drag.wordOf(id)
  const waits = id === 'needs_you' && tasks.length > 0
  return (
    <section
      className="bold-tb-col"
      aria-label={title}
      data-column={id}
      data-drop={word ? (word.move ? (drag.over === id ? 'over' : 'open') : 'no') : undefined}
    >
      <h2>
        <span>{title}</span>
        <span
          className={waits ? 'bold-tb-count bold-tb-pill' : 'bold-tb-count'}
          data-protected={waits ? 'inline-flex' : undefined}
        >
          {tasks.length}
        </span>
      </h2>
      {word && (
        <p className="bold-tb-drop" aria-hidden="true">
          {word.says}
        </p>
      )}
      {tasks.length === 0 && <p className="bold-tb-nothing">{none}</p>}
      {id === 'needs_you' &&
        (['start', 'complete'] as const).map((kind) => (
          <SeveralTasks key={kind} {...{ kind, tasks }} agents={lookup.agents} />
        ))}
      {shown.map((task) => (
        <TaskCard
          key={task.id}
          task={task}
          lookup={lookup}
          mover={mover}
          drag={drag}
          now={now}
          onPick={() => onPick(task.id)}
          onWhen={() => onWhen(task.id)}
        />
      ))}
      {hidden > 0 && (
        <button type="button" className="btn sm ghost" onClick={() => setAll(true)}>
          {/* One text: in pieces it doesn't read as centred. */}
          {`Show more (${hidden})`}
        </button>
      )}
    </section>
  )
}
