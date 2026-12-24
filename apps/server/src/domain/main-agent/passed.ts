import type { PassedWork } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { strangersReached } from '../connector-sign-in/strangers.ts'
import { webReached } from '../score-agents/web-words.ts'
import { workOrigin } from '../work/origin.ts'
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
 * The turn of the main agent on Home that this run answers; null: any other run. It gives work out only for a person: what a
 * schedule or an app began in this chat can't.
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
       FROM message_runs WHERE run_id = ? AND agent_id = ? AND job_id = ? AND state = 'active' AND purpose IS NULL`,
    )
    .get(runId, agentId, main.jobId)
  const turn = GiverSchema.optional().parse(row)
  return turn && workOrigin(sqlite, turn) === 'person' ? turn : null
}

export const passedFor = (sqlite: DatabaseSync, chainId: string): number =>
  Number(
    sqlite.prepare('SELECT count(*) AS n FROM passed_tasks WHERE chain_id = ?').get(chainId)?.['n'],
  )

/**
 * Whether words of the web or of strangers have reached the giver's chat, and so may be what gives the work out. It holds for the
 * whole chat, as for memory. Asked in the transaction that makes the task: a tool is noted before it is run.
 */
export const outsideReached = (sqlite: DatabaseSync, { jobId }: Pick<Giver, 'jobId'>): boolean =>
  strangersReached(sqlite, { jobId }) || webReached(sqlite, jobId)

export function notePassed(
  sqlite: DatabaseSync,
  taskId: string,
  giver: Giver,
  held: boolean,
): void {
  sqlite
    .prepare(
      `INSERT INTO passed_tasks (task_id, agent_id, room_id, job_id, chain_id, message_id, held) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      taskId,
      giver.agentId,
      giver.roomId,
      giver.jobId,
      giver.chainId,
      giver.messageId,
      Number(held),
    )
}

/** The cards of a chat, oldest first. */
export const passedIn = (sqlite: DatabaseSync, jobId: string): PassedWork[] =>
  z
    .array(
      z.object({
        ...{ taskId: z.string(), messageId: z.string() },
        held: z.int().transform((value) => value === 1),
      }),
    )
    .parse(
      sqlite
        .prepare(
          `SELECT task_id AS taskId, message_id AS messageId, held FROM passed_tasks WHERE job_id = ?
           ORDER BY rowid DESC LIMIT ${SHOWN}`,
        )
        .all(jobId),
    )
    .reverse()
