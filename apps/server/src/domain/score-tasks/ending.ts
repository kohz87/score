import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isHermesRuntime, isRemovedAgent } from '../../engines/engine-of.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { closeWork } from '../work/close-work.ts'
import { openingRun, TURNS_OF, workOpen } from './belongs.ts'
import { toldTools } from './opening.ts'
import { readTaskRow, type TaskRow } from './rows.ts'
import { moveTask, noteWork, type MoveFacts } from './store.ts'

// How a task ends (RT.R5-5). Everything is read from what is stored, so it doesn't matter when it is asked, or by whom:
// right after the last turn, at the next tick, or after a crash.

export const STOPPED = 'You stopped this.'
export const RESTARTED = 'Score restarted while this was running.'
export const REMOVED = 'This agent was removed.'
const GONE = 'The chat this was done in is gone.'
const FAILED = 'The work failed.'
const REPLY_CHARS = 500

/** What `tasks.finish` or `tasks.block` said (`score_tasks.answer`). */
export const AnswerSchema = z.object({ kind: z.enum(['finish', 'block']), text: z.string() })
export type TaskAnswer = z.infer<typeof AnswerSchema>

const LastTurnSchema = z.object({
  /** null: the turn never started. */
  status: z.string().nullable(),
  runtime: z.string().nullable(),
  error: z.string().nullable(),
  output: z.string().nullable(),
  stopped: z.int(),
  ended: z.string(),
  /** null: the turn left no message. */
  parts: z.string().nullable(),
})

function lastTurn(sqlite: DatabaseSync, task: TaskRow) {
  const row = sqlite
    .prepare(
      `SELECT coalesce(r.status, nullif(m.state, 'failed')) AS status, r.runtime, r.error, r.output, m.stop_requested_at IS NOT NULL AS stopped, g.parts,
              coalesce(r.ended_at, m.created_at) AS ended
       FROM message_runs m LEFT JOIN runs r ON r.id = m.run_id LEFT JOIN messages g ON g.id = m.message_id
       WHERE ${TURNS_OF} ORDER BY ended DESC, m.rowid DESC LIMIT 1`,
    )
    .get(task.job_id, task.message_id)
  return row === undefined ? null : LastTurnSchema.parse(row)
}

/** The person ended a hand-off that nobody was working on, so no turn says so. */
const handOffStopped = (sqlite: DatabaseSync, task: TaskRow, since: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM exchanges x JOIN jobs j ON j.id = x.job_id AND j.is_default = 0
       WHERE x.job_id = ? AND x.state = 'stopped' AND x.ended_reason = 'stopped by you' AND x.updated_at >= ? LIMIT 1`,
    )
    .get(task.job_id, since) !== undefined

const PartsSchema = z.array(z.object({ kind: z.string(), text: z.string().optional() }))
const textsOf = (parts: string | null): string[] =>
  PartsSchema.parse(JSON.parse(parts ?? '[]')).flatMap((part) =>
    part.kind === 'text' && part.text?.trim() ? [part.text.trim()] : [],
  )

export const wasRemoved = (sqlite: DatabaseSync, agentId: string): boolean =>
  isRemovedAgent(sqlite, agentId) ||
  ['removed', 'deleting'].includes(lifecycleOf(sqlite, agentId)?.state ?? '')

type Ending = { move: 'finish' | 'fail' } & Pick<MoveFacts, 'text' | 'author' | 'unsaid'>

/** Whether the agent was told to end the task with the tools. */
function hadTools(sqlite: DatabaseSync, { message_id }: TaskRow): boolean {
  const opening = sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(message_id)
  return opening !== undefined && toldTools(textsOf(String(opening['parts'])).at(-1) ?? '')
}

function endingOf(sqlite: DatabaseSync, task: TaskRow): Ending {
  const last = lastTurn(sqlite, task)
  const answer = task.answer === null ? null : AnswerSchema.parse(JSON.parse(task.answer))
  const author = task.assignee ?? 'score'
  // The person's Stop counts more than what the agent said before it: a next step must not start by itself then.
  if (last && (last.stopped === 1 || last.status === 'cancelled'))
    return { move: 'fail', text: STOPPED, author: 'you' }
  if (last && handOffStopped(sqlite, task, last.ended))
    return { move: 'fail', text: STOPPED, author: 'you' }
  if (answer)
    return { move: answer.kind === 'finish' ? 'finish' : 'fail', text: answer.text, author }
  if (!last) return { move: 'fail', text: GONE }
  if (last.status === null) {
    // It never started: refused, and its message says why; or taken out of the queue, and there is no message.
    const why = textsOf(last.parts)[0]
    if (why !== undefined) return { move: 'fail', text: why }
    return task.assignee !== null && wasRemoved(sqlite, task.assignee)
      ? { move: 'fail', text: REMOVED }
      : { move: 'fail', text: STOPPED, author: 'you' }
  }
  if (last.status === 'completed') {
    const reply = last.output?.trim() ? last.output.trim() : textsOf(last.parts).join('\n')
    const text = reply.slice(0, REPLY_CHARS).replace(/[\uD800-\uDBFF]$/, '')
    // An agent that has the tools and used neither may have stopped halfway.
    return { move: 'finish', text, author, unsaid: hadTools(sqlite, task) }
  }
  // Hermes' runs outlive a restart of Score: one that is lost has a reason of its own.
  if (last.status === 'interrupted' && !(isHermesRuntime(last.runtime) && last.error))
    return { move: 'fail', text: RESTARTED }
  return { move: 'fail', text: last.error ?? textsOf(last.parts).at(-1) ?? FAILED }
}

/** Stores the run that does the task, once its turn has started. */
export function noteRun(sqlite: DatabaseSync, taskId: string, now: string): DomainEventDraft[] {
  const task = readTaskRow(sqlite, taskId)
  if (task?.status !== 'running' || task.run_id !== null) return []
  const runId = openingRun(sqlite, task)
  return runId === null ? [] : noteWork(sqlite, taskId, { runId }, now).drafts
}

/**
 * Ends the task once nothing of it runs or waits, and closes its job in a group chat, so that the next one starts there.
 * Nothing happens before that, or a second time.
 */
export function settleTask(sqlite: DatabaseSync, taskId: string, now: string): DomainEventDraft[] {
  const task = readTaskRow(sqlite, taskId)
  if (task?.status !== 'running') return []
  const drafts = noteRun(sqlite, taskId, now)
  if (workOpen(sqlite, task)) return drafts
  const { move, ...facts } = endingOf(sqlite, task)
  drafts.push(...moveTask(sqlite, taskId, move, now, facts).drafts)
  if (task.job_id !== null) drafts.push(...closeWork(sqlite, task.job_id, now))
  return drafts
}
