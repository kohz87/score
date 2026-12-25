import type { DatabaseSync } from 'node:sqlite'
import type { TaskNeedKind, TaskOutcome } from '@score/contract'
import { childrenOf, getTask, isOpen, needTask, parentsOf, type TaskRow } from './rows.ts'
import { nextState, refusal, saidOf, STARTS, type TaskMove } from './states.ts'
import { conflict, say, settle, stored, tellChildren, unlink, writing, type TaskWrite, type Write } from './writing.ts' // prettier-ignore

// The moves of a task from one state to the next (RT.R5-4), and what its running work says of itself.

const MAX_NOTE = 4_000
/** What the person can do about it. */
const LOST = 'Start this one without it, or choose when it starts.'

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

/** The person starts one that asked for it, and its time went by meanwhile: it starts now, and nothing of that time counts. */
const timeLapsed = (row: TaskRow, move: TaskMove, now: string, author = 'score'): boolean =>
  STARTS.has(move) && author === 'you' && row.start_at !== null && row.start_at <= now

/**
 * When its work came to an end, for those that wait for “all have ended” (decision 229). A question and “couldn’t do it” are none:
 * they wait for the person, whose Leave or Stop is one.
 */
function endedAt(
  row: TaskRow,
  move: TaskMove,
  to: TaskRow['status'],
  need: string | null,
  now: string,
): string | null {
  const first = row.ended_at ?? now
  if (to === 'review' || to === 'done' || move === 'stop') return first
  if (move === 'fail' || move === 'finish')
    return need === 'question' || need === 'couldnt' ? null : first
  if (move === 'leave' && row.status === 'blocked') return first
  return to === 'archived' || ['park', 'unpark', 'leave'].includes(move) ? row.ended_at : null
}

export function moveTask(
  sqlite: DatabaseSync,
  id: string,
  move: TaskMove,
  now: string,
  facts: MoveFacts = {},
): TaskWrite {
  const row = needTask(sqlite, id)
  const lapsed = timeLapsed(row, move, now, facts.author)
  const open = lapsed ? parentsOf(sqlite, id).some((one) => one.open === 1) : isOpen(sqlite, id)
  const to = nextState(row.status, move, {
    ...{ open, wanted: row.wanted },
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
  const wanted = starts || (row.wanted && !UNWANTED.has(move))
  const keepsTime = move !== 'reopen' && !timeLapsed(row, move, now, author)
  sqlite
    .prepare(
      `UPDATE score_tasks SET status = $to, wanted = $wanted, note = $note, answer = NULL, updated_at = $now, waits = 0,
         completed_at = CASE $to WHEN 'done' THEN $now WHEN 'archived' THEN completed_at END,
         ended_at = $ended, late_at = NULL,
         start_at = iif($to IN ('todo', 'scheduled', 'blocked') AND $keepsTime, start_at, NULL),
         due_at = iif($to IN ('todo', 'ready', 'scheduled', 'running') AND $wanted AND NOT $theirs, due_at, NULL),
         began = iif($theirs, NULL, began), depth = iif($theirs, 0, depth), root = iif($theirs, NULL, root),
         asks_start = iif($keepsAsking, asks_start, NULL), outcome = iif($ends, $outcome, outcome), need = $need,
         choices = $choices, asks_giver = $asksGiver, result_new = $resultNew WHERE id = $id`,
    )
    .run({
      ...{ $id: row.id, $to: to, $now: now, $theirs: theirs, $need: need },
      ...{ $wanted: Number(wanted), $keepsTime: Number(keepsTime) },
      $note: noteAfter(row, move, text),
      $ended: endedAt(row, move, to, need, now),
      $keepsAsking: Number(KEEPS_ASKING.has(move)),
      ...{ $ends: Number(ends), $outcome: facts.outcome ?? null },
      $choices: need === 'question' && facts.choices?.length ? JSON.stringify(facts.choices) : null,
      $asksGiver: Number(need === 'question' && facts.asksGiver === true),
      $resultNew: Number(to === 'done' && move === 'finish'),
    })
  say(w, row.id, move, text?.trim() ? text : saidOf(row.status, move), author)
  // Archived without having come to what they wait for: nothing may wait for it for ever.
  if (to === 'archived')
    for (const child of childrenOf(sqlite, row.id)) {
      if ((child.start_rule === 'ended' ? row.ended_at : row.completed_at) !== null) continue
      unlink(w, child.id, [row.id])
      const lost = child.wanted && (child.status === 'todo' || child.status === 'scheduled')
      if (lost) apply(w, child, 'block', 'blocked', { text: `T-${row.n} was archived. ${LOST}` })
      else settle(w, child.id)
    }
  tellChildren(w, row)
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
  // What its agent said before it waited was said without that work: it has to say anew how the task ended.
  const answer = next.waits && !row.waits ? null : row.answer
  return writing(sqlite, now, id, () => {
    sqlite
      .prepare(
        'UPDATE score_tasks SET result_new = ?, waits = ?, asks_giver = ?, answer = ? WHERE id = ?',
      )
      .run(Number(next.result_new), Number(next.waits), Number(next.asks_giver), answer, id)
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
        `UPDATE score_tasks SET wanted = 0, asks_start = NULL, start_at = NULL, due_at = NULL, updated_at = ?,
           status = CASE status WHEN 'ready' THEN 'todo' ELSE status END WHERE id = ?`,
      )
      .run(now, id)
    settle(w, id)
    say(w, id, 'skipped', 'Skipped', 'you')
    tellChildren(w, row)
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
      .prepare(
        // Its agent has begun: it isn't late any more.
        `UPDATE score_tasks SET run_id = ?1, due_at = iif(?1 IS NULL, due_at, NULL), answer = ?2, updated_at = ?3 WHERE id = ?4`,
      )
      .run(
        work.runId ?? row.run_id,
        work.answer === undefined ? row.answer : JSON.stringify(work.answer),
        now,
        id,
      )
  })
}
