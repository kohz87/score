import type { PassedWork } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { AsksStart } from '../score-tasks/needs.ts'
import { workOrigin } from '../work/origin.ts'
import { taskOfJob } from './giver.ts'
import { mainAgent } from './main.ts'

// What the main agent gave to others from Home. Which task it is and whom it goes back to is stored here; how it stands, the
// task says itself.

/** So many for one message of the person: what they start with a sentence stays something they can look over. */
export const PASSED_PER_MESSAGE = 10
const SHOWN = 200

const GiverSchema = z.object({
  agentId: z.string(),
  roomId: z.string(),
  jobId: z.string(),
  chainId: z.string(),
  messageId: z.string(),
})
export type Giver = z.infer<typeof GiverSchema>

/**
 * The turn of the main agent that this run answers, in its own chat with the person or on a task of its own (RT.U5-6); null: any
 * other run. It gives work out only for a person: what a schedule or an app began can't.
 */
export function homeTurn(
  sqlite: DatabaseSync,
  { agentId, runId }: { agentId: string; runId: string },
): Giver | null {
  const main = mainAgent(sqlite)
  if (main?.agentId !== agentId) return null
  const row = sqlite
    .prepare(
      `SELECT agent_id AS agentId, room_id AS roomId, job_id AS jobId, chain_id AS chainId, message_id AS messageId
       FROM message_runs WHERE run_id = ? AND agent_id = ? AND job_id IS NOT NULL AND state = 'active' AND purpose IS NULL`,
    )
    .get(runId, agentId)
  const turn = GiverSchema.optional().parse(row)
  const here = turn && (turn.roomId === main.roomId || taskOfJob(sqlite, turn.jobId)?.open)
  return here && workOrigin(sqlite, turn) === 'person' ? turn : null
}

export const passedFor = (sqlite: DatabaseSync, chainId: string): number =>
  Number(
    sqlite.prepare('SELECT count(*) AS n FROM passed_tasks WHERE chain_id = ?').get(chainId)?.['n'],
  )

/** For each message of the person: what they start with a sentence stays something they can look over. */
export function assertNotFull(sqlite: DatabaseSync, chainId: string): void {
  if (passedFor(sqlite, chainId) >= PASSED_PER_MESSAGE)
    throw new HttpError(
      429,
      'rate_limited',
      `${PASSED_PER_MESSAGE} tasks were given out for this message, and that is the limit, so this one was not made. Tell the person what is left, and ask whether to go on.`,
    )
}

/** `asks`: why it waits for the person; left out: it starts by itself. */
export function notePassed(
  sqlite: DatabaseSync,
  taskId: string,
  giver: Giver,
  asks: AsksStart | undefined,
): void {
  sqlite
    .prepare(
      `INSERT INTO passed_tasks (task_id, agent_id, room_id, job_id, chain_id, message_id, held, by_rule) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      taskId,
      giver.agentId,
      giver.roomId,
      giver.jobId,
      giver.chainId,
      giver.messageId,
      Number(asks !== undefined),
      Number(asks === 'rule'),
    )
}

/** The cards of a chat, oldest first. */
export const passedIn = (sqlite: DatabaseSync, jobId: string): PassedWork[] =>
  z
    .array(
      z.object({
        ...{ taskId: z.string(), messageId: z.string() },
        held: z.int().transform((value) => value === 1),
        byRule: z.int().transform((value) => value === 1),
      }),
    )
    .parse(
      sqlite
        .prepare(
          `SELECT task_id AS taskId, message_id AS messageId, held, by_rule AS byRule FROM passed_tasks WHERE job_id = ?
           ORDER BY rowid DESC LIMIT ${SHOWN}`,
        )
        .all(jobId),
    )
    .reverse()
