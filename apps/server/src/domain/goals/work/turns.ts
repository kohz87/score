import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { engineOf, isCodingRuntime } from '../../../engines/engine-of.ts'
import { driverFor } from '../../../runtimes/coding/drivers.ts'
import { reserveMessageRun } from '../../message-runs.ts'
import { roomMembers } from '../../exchanges/actions.ts'
import { storeMessage } from '../../rooms.ts'
import { setPart } from '../door.ts'
import { chatAgent, goalRow, newestOrders, ordersInForce, roomOfGoal, updateGoal, type GoalRow } from '../store.ts' // prettier-ignore
import { withApp } from './findings.ts'
import { beginAsGuest } from './guest.ts'
import { openStep, runOfStep, stepAgain, stepGoes, stepHalted, stepHears, takeWords, workOfGoal, type Before, type StepRow } from './store.ts' // prettier-ignore
import { readFirst, withWords } from './words.ts'

// A step as a turn in the goal's room, its end by Score, and the lines in the chat (decision 241).

function reserve(
  sqlite: DatabaseSync,
  step: StepRow,
  at: { roomId: string; messageId: string } & Before,
  now: string,
): void {
  const id = reserveMessageRun(
    sqlite,
    {
      ...{ parentMessageId: at.messageId, chainId: at.messageId, roomId: at.roomId },
      ...{ agentId: step.agent_id, input: step.input, agents: roomMembers(sqlite, at.roomId) },
      // Score gives it, not the person: nobody can press "Try again" on it.
      ...{ hop: 1, retryNonce: randomUUID() },
    },
    now,
  )
  stepGoes(sqlite, step.n, id.slice('reply:'.length), at)
}

/** The turn of the step that waits. The caller's write; nothing when the goal doesn't run any more. */
export function giveTurn(
  sqlite: DatabaseSync,
  goalId: string,
  { tree, head }: { tree: string; head: string | null },
  now: string,
): DomainEventDraft[] {
  const goal = goalRow(sqlite, goalId)
  let step = openStep(sqlite, goalId)
  const work = workOfGoal(sqlite, goalId)
  if (goal.state !== 'running' || step?.state !== 'next' || step.part_id === null || !work)
    return []
  // Such as the answer to its question, written while the goal was paused.
  const words = takeWords(sqlite, goalId, now)
  const looks = newestOrders(sqlite, goalId).orders.screens[step.agent_id] === 'browser'
  const heard = withWords(step.input, words, work.word)
  const engine = engineOf(sqlite, step.agent_id)
  const above = work.brought.map(({ place }) => place).filter(isAbsolute)
  const first = readFirst(above)
  const isBlind = above.length > 0 && isCodingRuntime(engine) && driverFor(engine).missesAbove
  const said = isBlind && !heard.includes(first) ? `${first}\n\n${heard}` : heard
  if (said !== step.input) step = stepHears(sqlite, step, said)
  // Somebody else changed files in between: what was ticked doesn't hold any more.
  if (goal.commit_id !== tree) updateGoal(sqlite, goalId, { commit_id: tree }, now)
  const partId = step.part_id!
  const room = sqlite.prepare('SELECT room_id FROM goal_rooms WHERE job_id = ?').get(work.job_id)
  const roomId = String(room!['room_id'])
  const input = withApp(sqlite, { id: goalId, commit_id: tree }, step.input, looks)
  beginAsGuest(sqlite, step, { jobId: work.job_id, messageId: work.message_id })
  reserve(sqlite, { ...step, input }, { roomId, messageId: work.message_id, tree, head }, now)
  return setPart(sqlite, goalId, partId, {
    ...{ state: 'working', chat: { roomId, jobId: work.job_id } },
    ...(work.root === null ? {} : { copy: work.root }),
  })
}
/** The one short turn of a draft. */
export function giveDraftTurn(
  sqlite: DatabaseSync,
  goalId: string,
  at: { roomId: string; messageId: string },
  now: string,
): void {
  const step = openStep(sqlite, goalId)
  if (step?.state === 'next') reserve(sqlite, step, { ...at, tree: null, head: null }, now)
}

/**
 * Score ends the open turn: one that waits never begins and is given again after "Go on"; of one at work the run to stop is
 * returned. Any number of times.
 */
export function haltStep(
  sqlite: DatabaseSync,
  goalId: string,
): { agentId: string; runId: string } | null {
  const step = openStep(sqlite, goalId)
  if (step?.state !== 'going' || step.turn_id === null) return null
  const run = runOfStep(sqlite, step.turn_id)
  if (run?.state === 'active' && run.runId !== null) {
    stepHalted(sqlite, step.n)
    return { agentId: step.agent_id, runId: run.runId }
  }
  sqlite
    .prepare("UPDATE message_runs SET state = 'failed' WHERE turn_id = ? AND state = 'pending'")
    .run(step.turn_id)
  stepAgain(sqlite, step.n)
  return null
}

/** `round` null: the end of the goal. Only ids: the card reads the rest from the goal itself. */
export function sayInChat(
  sqlite: DatabaseSync,
  goal: GoalRow,
  round: number | null,
  now: string,
): DomainEventDraft[] {
  // In a room, who had the goal first in this round.
  const agentId = roomOfGoal(sqlite, goal)
    ? ordersInForce(sqlite, goal).orders.starts
    : chatAgent(sqlite, goal)
  if (agentId === null) return []
  return storeMessage(
    sqlite,
    {
      ...{ id: `goal:${goal.id}:${round ?? 'end'}`, roomId: goal.room_id, jobId: goal.job_id },
      ...{ author: { kind: 'agent', agentId }, to: [], refs: [], streaming: false, createdAt: now },
      parts: [{ kind: 'goal_note', goalId: goal.id, round }],
    },
    now,
  )
}
