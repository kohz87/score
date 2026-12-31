import type { DatabaseSync } from 'node:sqlite'
import { TaskOutcomeSchema } from '@score/contract'
import { z } from 'zod'
import { isHermesRuntime, isRemovedAgent } from '../../engines/engine-of.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { bothEnds, fitReply, MARK_ROOM, saidParts } from '../said-reply.ts'
import { closeWork } from '../work/close-work.ts'
import { giverMayAnswer } from '../main-agent/giver.ts'
import { openingRun, TURNS_OF, workOpen } from './belongs.ts'
import { outstanding } from './given-work.ts'
import { lastLine, namesOutcome, type Said } from './last-line.ts'
import { readTaskRow, type TaskRow } from './rows.ts'
import { STOPPED } from './states.ts'
import { markTask, moveTask, noteWork, type MoveFacts } from './moves.ts'

// How a task ends (RT.R5-5). Everything is read from what is stored, so it doesn't matter when it is asked, or by whom:
// right after the last turn, at the next tick, or after a crash.

export { STOPPED }
export const RESTARTED = 'Score restarted while this was running.'
export const REMOVED = 'This agent was removed.'
const GONE = 'The chat this was done in is gone.'
const FAILED = 'The work failed.'
const REPLY_CHARS = 4_000

/** What `tasks.finish` or `tasks.block` said (`score_tasks.answer`). Without an outcome (before 0159) it says nothing clear. */
export const AnswerSchema = z.object({
  kind: z.enum(['finish', 'block']),
  text: z.string(),
  outcome: TaskOutcomeSchema.optional(),
  /** `block`: it can go on once this is answered. */
  question: z.boolean().optional(),
  choices: z.array(z.string()).optional(),
  /** `finish`: it doesn't wait for the work it gave out. */
  withoutWaiting: z.boolean().optional(),
})
export type TaskAnswer = z.infer<typeof AnswerSchema>

const LastTurnSchema = z.object({
  /** null: the turn never started. */
  status: z.string().nullable(),
  runtime: z.string().nullable(),
  agent: z.string(),
  error: z.string().nullable(),
  output: z.string().nullable(),
  stopped: z.int(),
  ended: z.string(),
  /** Its reply, or the newest part of it. */
  message: z.string(),
  /** null: the turn left no message. */
  parts: z.string().nullable(),
})

function lastTurn(sqlite: DatabaseSync, task: TaskRow) {
  const row = sqlite
    .prepare(
      `SELECT coalesce(r.status, nullif(m.state, 'failed')) AS status, r.runtime, m.agent_id AS agent, r.error, r.output, m.stop_requested_at IS NOT NULL AS stopped, m.message_id AS message, g.parts,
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
    part.kind === 'text' && part.text?.trim() ? [part.text.trimEnd()] : [],
  )

export const wasRemoved = (sqlite: DatabaseSync, agentId: string): boolean =>
  isRemovedAgent(sqlite, agentId) ||
  ['removed', 'deleting'].includes(lifecycleOf(sqlite, agentId)?.state ?? '')

type Ending = { move: 'finish' | 'fail' | 'stop' } & Omit<MoveFacts, 'work'>
const stopped: Ending = { move: 'stop', text: STOPPED, author: 'you' }
const failed = (text: string): Ending => ({ move: 'fail', text, need: 'failed' })

/** What the agent said with Score's tools. */
function saidOf({ kind, text, outcome, question, choices }: TaskAnswer): Omit<Ending, 'author'> {
  if (kind === 'block')
    return question
      ? { move: 'fail', text, need: 'question', choices }
      : { move: 'fail', text, need: 'couldnt', outcome: 'couldnt' }
  if (outcome === 'done') return { move: 'finish', text, outcome }
  return { move: 'finish', text, outcome, need: outcome ?? 'unclear' }
}

/**
 * How the agent's last reply says that it went, and the words for the card. Only the program's own words count, message by message: the line
 * of its last one, or, when that names no outcome at all, the last line that a message above it ended with. Only "done" isn't taken from
 * above once something was written after it: that may say that more was begun and failed, so the person looks. The last message is told whole first; what stands above it as far as there is room.
 */
function saidInReply(parts: string[], isOwn: boolean): { said: Said | null; text: string } {
  const at = isOwn ? parts.findLastIndex(namesOutcome) : -1
  const line = at < 0 ? null : lastLine(parts[at]!)
  const said = line?.outcome === 'done' && at < parts.length - 1 ? null : line
  if (said?.need === 'question') return { said, text: bothEnds(said.text, REPLY_CHARS) }
  const texts = parts.map((words, n) => {
    if (n === at && said) return said.text
    const isDone = n < parts.length - 1 && lastLine(words)?.outcome === 'done'
    return isDone ? lastLine(words)!.text : words
  })
  const from = said?.need ? at : parts.length - 1
  const join = (some: string[]) => some.filter(Boolean).join('\n\n')
  const above = join(texts.slice(0, from))
  const last = bothEnds(
    join(texts.slice(from)),
    above === '' ? REPLY_CHARS : REPLY_CHARS - MARK_ROOM,
  )
  return { said, text: fitReply({ last, above }, REPLY_CHARS) }
}

function endingOf(sqlite: DatabaseSync, task: TaskRow): Ending {
  const last = lastTurn(sqlite, task)
  const answer = task.answer === null ? null : AnswerSchema.parse(JSON.parse(task.answer))
  const author = task.assignee ?? 'score'
  // The person's Stop counts more than what the agent said before it: a next step must not start by itself then.
  if (last && (last.stopped === 1 || last.status === 'cancelled')) return stopped
  if (last && handOffStopped(sqlite, task, last.ended)) return stopped
  if (answer) return { ...saidOf(answer), author }
  if (!last) return failed(GONE)
  if (last.status === null) {
    // It never started: refused, and its message says why; or taken out of the queue, and there is no message.
    const why = textsOf(last.parts)[0]
    if (why !== undefined) return { move: 'fail', text: why, need: 'problem' }
    return task.assignee !== null && wasRemoved(sqlite, task.assignee) ? failed(REMOVED) : stopped
  }
  if (last.status === 'completed') {
    // Its first line keeps its place: an indented one is code.
    const reply = last.output?.trim() ? last.output.trimEnd() : textsOf(last.parts).join('\n')
    // Only the task's own agent speaks for it, not a teammate whose turn came last.
    const isOwn = last.agent === task.assignee
    const { said, text } = saidInReply(saidParts(sqlite, last.message, reply), isOwn)
    if (said?.outcome === 'done') return { move: 'finish', text, author, outcome: 'done' }
    if (said?.need)
      return {
        ...{ move: 'fail', text, author, need: said.need },
        ...{ choices: said.choices, outcome: said.outcome ?? undefined },
      }
    // Nobody said how it ended. It may have stopped halfway, so it is no success.
    return { move: 'finish', text: text.trim(), author, need: 'unclear' }
  }
  // Hermes' runs outlive a restart of Score: one that is lost has a reason of its own.
  if (last.status === 'interrupted' && !(isHermesRuntime(last.runtime) && last.error))
    return failed(RESTARTED)
  return failed(last.error ?? textsOf(last.parts).at(-1) ?? FAILED)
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
  // It gave work out that hasn't come back: its agent is free meanwhile, and hears of it here (`tell.ts`).
  const waits =
    move === 'finish' &&
    !(task.answer !== null && AnswerSchema.parse(JSON.parse(task.answer)).withoutWaiting) &&
    outstanding(sqlite, task).length > 0
  if (waits) return [...drafts, ...markTask(sqlite, taskId, { waits: true }, now).drafts]
  // It was said before the work came back, and nobody could be told of that work any more: no clear success.
  if (task.waits && facts.outcome === 'done') Object.assign(facts, { outcome: undefined, need: 'unclear' }) // prettier-ignore
  if (facts.need === 'question') facts.asksGiver = giverMayAnswer(sqlite, taskId)
  drafts.push(...moveTask(sqlite, taskId, move, now, facts).drafts)
  if (task.job_id !== null) drafts.push(...closeWork(sqlite, task.job_id, now))
  return drafts
}
