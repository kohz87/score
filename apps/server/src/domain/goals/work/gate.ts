import type { ExchangeAction } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { redact } from '../../../redact.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { parseScoreAction } from '@score/contract'
import { goalEvent, goalRow } from '../store.ts'
import type { StepRow } from './store.ts'

// Who may work in the room of a goal (decision 241): the one turn of the goal's open step, while the goal runs. It is asked before a
// turn is admitted and as the last thing before its program starts, so nothing starts there after Stop.

export const NOT_AT_WORK =
  'The goal isn’t at work, so nothing starts here. Write in the goal’s own chat.'
export const NOT_ENDED =
  'Score couldn’t make sure that the last program in the goal’s copy has ended, so no other one starts there. Look on that agent’s page, then go on.'

/** Of any other turn in the chat: the goal's files are the chat's files. */
export const GOAL_AT_WORK =
  'A goal is at work in this chat, so nothing else starts in its files. Write what you want here: the goal reads it. Or end the goal first.'
export const GOAL_STILL_ENDS =
  'The last program of this chat’s goal is still ending, so nothing else starts in its files yet. Try again in a moment.'

/** A program of the goal's room or of its chat, of any agent, that may still write although its run is over. */
const UNPROVEN = `SELECT 1 FROM coding_launches l JOIN message_runs m ON m.run_id = l.run_id
    WHERE m.job_id IN (?1, ?3) AND m.turn_id != ?2 AND l.phase NOT IN ('ended', 'settled') AND l.waiver = 0
  UNION ALL SELECT 1 FROM coding_processes p JOIN message_runs m ON m.run_id = p.run_id
    WHERE m.job_id IN (?1, ?3) AND m.turn_id != ?2 LIMIT 1`

/** Null: it may start, or it belongs to no goal. */
export function goalRefusal(sqlite: DatabaseSync, turnId: string): string | null {
  const turn = sqlite
    .prepare(
      `SELECT m.job_id, r.chat_job_id AS chat, m.agent_id, s.state AS step, s.agent_id AS agent, s.part_id AS part, g.state AS goal
       FROM message_runs m JOIN goal_rooms r ON r.room_id = m.room_id
       LEFT JOIN goal_steps s ON s.turn_id = m.turn_id LEFT JOIN goals g ON g.id = s.goal_id WHERE m.turn_id = ?`,
    )
    .get(turnId)
  if (!turn) return inChatOfGoal(sqlite, turnId)
  const wanted = turn['part'] === null ? 'filling' : 'running'
  if (turn['step'] !== 'going' || turn['agent'] !== turn['agent_id'] || turn['goal'] !== wanted)
    return NOT_AT_WORK
  return sqlite.prepare(UNPROVEN).get(String(turn['job_id']), turnId, String(turn['chat'])) ===
    undefined
    ? null
    : NOT_ENDED
}

/** One writer at a time also means: no ordinary turn of the chat beside the goal, however it was asked for. */
function inChatOfGoal(sqlite: DatabaseSync, turnId: string): string | null {
  const turn = sqlite
    .prepare(
      `SELECT r.job_id AS room, EXISTS (SELECT 1 FROM goals g WHERE g.job_id = m.job_id AND g.state IN ('waiting', 'running', 'paused')) AS goal
       FROM message_runs m LEFT JOIN goal_rooms r ON r.chat_job_id = m.job_id
       WHERE m.turn_id = ? AND m.job_id IS NOT NULL AND m.orchestration_attempt_id IS NULL`,
    )
    .get(turnId)
  if (!turn) return null
  if (turn['goal'] === 1) return GOAL_AT_WORK
  if (turn['room'] === null) return null
  return sqlite.prepare(UNPROVEN).get(String(turn['room']), turnId, null) === undefined
    ? null
    : GOAL_STILL_ENDS
}

/** A draft of the card only looks (decision 241): whatever the agent may do elsewhere. */
export const onlyLooks = (sqlite: DatabaseSync, turnId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM goal_steps WHERE turn_id = ? AND part_id IS NULL').get(turnId) !==
  undefined

const withoutKeys = (actions: ExchangeAction[]) =>
  JSON.stringify(actions, (key, value: unknown) =>
    typeof value === 'string' && key !== 'to' && key !== 'action' ? redact(value) : value,
  )

/** In the write that ends the turn: what it said is kept with the step, and the runner reads it from there. */
export function settleGoalTurn(
  sqlite: DatabaseSync,
  step: StepRow,
  said: {
    status: string
    /** Its last reply alone, as its prompt promises (`backInput`): not what stands above a message that it read meanwhile. */
    reply: string
    coding: boolean
    staged: () => ExchangeAction[]
  },
  now: string,
): { events: DomainEventDraft[]; ignored: string | null } {
  const block = said.coding ? parseScoreAction(said.reply) : null
  const actions = !block
    ? said.staged()
    : block.kind === 'action'
      ? [block.action]
      : block.kind === 'asks'
        ? block.asks
        : []
  sqlite
    .prepare(
      "UPDATE goal_steps SET state = 'ended', status = ?, reply = ?, actions = ?, ended_at = ? WHERE n = ? AND state = 'going'",
    )
    .run(said.status, redact(said.reply), withoutKeys(actions), now, step.n)
  return {
    events: [goalEvent(goalRow(sqlite, step.goal_id))],
    ignored: block?.kind === 'invalid' ? block.notice : null,
  }
}
