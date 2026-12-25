import type { DatabaseSync } from 'node:sqlite'
import type { TaskNeedKind, TaskOutcome } from '@score/contract'
import { childrenOf, getTask, isOpen, needTask, type TaskRow } from './rows.ts'
import { nextState, refusal, saidOf, STARTS, type TaskMove } from './states.ts'
import { conflict, say, settle, stored, writing, type TaskWrite, type Write } from './write.ts'

// The moves of a task from one state to the next (RT.R5-4), and what its running work says of itself. Beside `store.ts` the only
// file that writes `score_tasks`.

const MAX_NOTE = 4_000

export interface MoveFacts {
  text?: string | undefined
  /** `you`, an agent, or Score itself (default). */
  author?: string | undefined
  /** Only with `begin`: the job and the opening message that do it. */
  work?: { jobId: string; messageId: string } | undefined
  /** Only with `finish` and `fail`: what its agent said. Without a word on it `finish` is no success. */
  outcome?: TaskOutcome | undefined
  /** Why it needs the person, when it does. */
  need?: Exclude<TaskNeedKind, 'start' | 'check'> | undefined
  choices?: readonly string[] | undefined
  /** The question goes to the agent that gave the task first. */
  asksGiver?: boolean | undefined
}

export function moveTask(
  sqlite: DatabaseSync,
  id: string,
  move: TaskMove,
  now: string,
  facts: MoveFacts = {},
): TaskWrite {
  const row = needTask(sqlite, id)
  const to = nextState(row.status, move, {
    ...{ open: isOpen(sqlite, id), wanted: row.wanted },
    ends: facts.outcome !== 'done' ? 'needs' : row.check_result ? 'check' : 'done',
  })
  if (to === null) throw conflict(refusal(row.status, move), { hermesStatus: row.status })
  if (STARTS.has(move) && row.assignee === null) throw conflict('Choose who does this task first.')
  if (move === 'start' && to === row.status && row.wanted)
    return { task: getTask(sqlite, id, now)!, drafts: [] }
  if (move === 'leave' && row.status !== 'blocked' && row.asks_start === null)
    throw conflict('This task doesn’t ask for you any more.', { hermesStatus: row.status })
  return writing(sqlite, now, id, (w) => apply(w, row, move, to, facts))
}

function noteAfter(row: TaskRow, move: TaskMove, text: string | undefined): string | null {
  const said = text?.trim() ? stored(text, MAX_NOTE) : null
  if (['block', 'fail', 'finish', 'stop'].includes(move)) return said
  if (move === 'complete' || move === 'request_review' || move === 'request_changes')
    return said ?? row.note
  return ['start', 'unblock', 'begin', 'reopen', 'restart', 'answer'].includes(move)
    ? null
    : row.note
}

/** Whoever made or left it doesn't ask for a Start any more; a pause and its end change nothing about that. */
const KEEPS_ASKING: ReadonlySet<TaskMove> = new Set(['park', 'unpark'])
const UNWANTED: ReadonlySet<TaskMove> = new Set(['reopen', 'stop', 'leave'])

function apply(
  w: Write,
  row: TaskRow,
  move: TaskMove,
  to: TaskRow['status'],
  facts: MoveFacts,
): void {
  const { sqlite, now } = w
  const { text, author = 'score', work } = facts
  if (move === 'begin' && !work) throw new Error('A task begins with its job and opening message')
  const starts = STARTS.has(move)
  // A person who starts it makes it theirs, and a chain of agents begins anew with it.
  const theirs = Number(starts && author === 'you')
  const ends = move === 'finish' || move === 'fail' || move === 'stop' || move === 'begin'
  const need = to === 'review' ? 'check' : to === 'blocked' ? (facts.need ?? 'problem') : null
  w.touched.add(row.id)
  // The job first: the database takes no running task without it.
  if (work)
    sqlite
      .prepare(
        `UPDATE score_tasks SET job_id = ?, message_id = ?, run_id = NULL, tries = tries + 1, started_at = ? WHERE id = ?`,
      )
      .run(work.jobId, work.messageId, now, row.id)
  sqlite
    .prepare(
      `UPDATE score_tasks SET status = ?1, wanted = ?2, note = ?3, answer = NULL, updated_at = ?4, waits = 0,
         completed_at = CASE ?1 WHEN 'done' THEN ?4 WHEN 'archived' THEN completed_at END,
         began = iif(?5, NULL, began), depth = iif(?5, 0, depth), root = iif(?5, NULL, root),
         asks_start = iif(?6, asks_start, NULL), outcome = iif(?7, ?8, outcome), need = ?9, choices = ?10,
         asks_giver = ?11, result_new = ?12 WHERE id = ?13`,
    )
    .run(
      to,
      Number(starts || (row.wanted && !UNWANTED.has(move))),
      noteAfter(row, move, text),
      now,
      theirs,
      Number(KEEPS_ASKING.has(move)),
      Number(ends),
      facts.outcome ?? null,
      need,
      need === 'question' && facts.choices?.length ? JSON.stringify(facts.choices) : null,
      Number(need === 'question' && facts.asksGiver === true),
      Number(to === 'done' && move === 'finish'),
      row.id,
    )
  say(w, row.id, move, text?.trim() ? text : saidOf(row.status, move), author)
  if (to === 'done') for (const child of childrenOf(sqlite, row.id)) settle(w, child.id, 'free')
  // Reopened: whoever still waits to begin waits for it again. One that has begun or ended had its result and stays as it is.
  if (row.status === 'done' && to !== 'archived')
    for (const child of childrenOf(sqlite, row.id)) settle(w, child.id, 'depend')
  // Archived without being done: nothing may wait for it for ever.
  if (to === 'archived' && row.completed_at === null)
    for (const child of childrenOf(sqlite, row.id)) {
      sqlite
        .prepare('DELETE FROM score_task_links WHERE task_id = ? AND depends_on = ?')
        .run(child.id, row.id)
      const lost = child.wanted && (child.status === 'todo' || child.status === 'scheduled')
      if (lost) apply(w, child, 'block', 'blocked', { text: `T-${row.n} was archived.` })
      else settle(w, child.id, 'free')
    }
}

/** Small things about a task that change no state: its result was opened, it waits for work it gave out, its question goes to the person. */
export function markTask(
  sqlite: DatabaseSync,
  id: string,
  change: { opened?: true; waits?: boolean; asksPerson?: true },
  now: string,
): TaskWrite {
  const row = needTask(sqlite, id)
  const next = {
    result_new: row.result_new && !change.opened,
    waits: change.waits ?? row.waits,
    asks_giver: row.asks_giver && !change.asksPerson,
  }
  if (
    next.result_new === row.result_new &&
    next.waits === row.waits &&
    next.asks_giver === row.asks_giver
  )
    return { task: getTask(sqlite, id, now)!, drafts: [] }
  return writing(sqlite, now, id, () => {
    sqlite
      .prepare('UPDATE score_tasks SET result_new = ?, waits = ?, asks_giver = ? WHERE id = ?')
      .run(Number(next.result_new), Number(next.waits), Number(next.asks_giver), id)
  })
}

/** The person skipped its call in "Next up": nobody wants it any more, so no later wake queues it again. */
export function unwantTask(sqlite: DatabaseSync, id: string, now: string): TaskWrite {
  const row = needTask(sqlite, id)
  if (!row.wanted || !['todo', 'ready', 'scheduled'].includes(row.status))
    return { task: getTask(sqlite, id, now)!, drafts: [] }
  return writing(sqlite, now, id, (w) => {
    sqlite
      .prepare(
        `UPDATE score_tasks SET wanted = 0, asks_start = NULL, updated_at = ?,
           status = CASE status WHEN 'ready' THEN 'todo' ELSE status END WHERE id = ?`,
      )
      .run(now, id)
    say(w, id, 'skipped', 'Skipped', 'you')
  })
}

/** What the running work says about itself: its run once the turn starts, and the agent's answer (kept until it is quiet). */
export function noteWork(
  sqlite: DatabaseSync,
  id: string,
  work: { runId?: string; answer?: unknown },
  now: string,
): TaskWrite {
  const row = needTask(sqlite, id)
  if (row.status !== 'running') throw conflict('This task isn’t being worked on.')
  return writing(sqlite, now, id, () => {
    sqlite
      .prepare('UPDATE score_tasks SET run_id = ?, answer = ?, updated_at = ? WHERE id = ?')
      .run(
        work.runId ?? row.run_id,
        work.answer === undefined ? row.answer : JSON.stringify(work.answer),
        now,
        id,
      )
  })
}
