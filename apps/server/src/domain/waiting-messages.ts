import type { DatabaseSync } from 'node:sqlite'
import type { Job } from '@score/contract'
import { z } from 'zod'

const RowsSchema = z.array(z.object({ messageId: z.string(), agentId: z.string() }))

/** The person's messages of a job that no agent has read yet, and who will: gone as soon as that turn has begun. */
export const waitingMessages = (
  sqlite: DatabaseSync,
  jobId: string,
): NonNullable<Job['waitingMessages']> =>
  RowsSchema.parse(
    sqlite
      .prepare(
        `SELECT g.message_id AS messageId, t.agent_id AS agentId
         FROM message_runs t INDEXED BY message_runs_job_state JOIN turn_messages g ON g.turn_id = t.turn_id
         WHERE t.job_id = ? AND t.state = 'pending' ORDER BY g.rowid`,
      )
      .all(jobId),
  )
