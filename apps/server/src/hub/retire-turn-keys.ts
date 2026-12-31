import type { ScoreDb } from '../db/index.ts'
import { TOLD_THE_SAME } from '../domain/turn-messages.ts'

// Which keys of turns and messages are over. Two kinds say more than that something was done: whether a turn has read a message is
// told by the order of the turn's `input:` key and the message's `rooms` key (`domain/exchanges/step-ins.ts`). RT.U3-9: they went by
// age, or as soon as the turn had ended, and what a person wrote into a long turn was lost or told twice.

/** The turn whose key says what `t` was given: a retry was told what the first attempt was (`readUpTo`). */
const TOLD_AS = `coalesce((SELECT first.turn_id FROM message_runs first WHERE first.chain_id = t.chain_id
    AND first.parent_message_id = t.parent_message_id AND first.agent_id = t.agent_id
    AND ${TOLD_THE_SAME('first', 't')} AND t.hop = 0 ORDER BY first.rowid LIMIT 1), t.turn_id)`

/**
 * Whether anybody can still ask when the turn of the key `k` was given its input. While its job is at work, and a day longer:
 * whoever ends or posts next compares with the newest of the job. After that only for the last turn of an agent that
 * missed a message, which its next turn is told, however late that comes.
 */
const INPUT_IS_READ = `SELECT 1 FROM message_runs x WHERE x.turn_id = substr(k.identity, 7) AND x.job_id IS NOT NULL AND (
    k.created_at > ?
    OR EXISTS (SELECT 1 FROM message_runs t WHERE t.job_id = x.job_id AND t.purpose IS NULL AND t.state IN ('pending', 'active'))
    OR EXISTS (SELECT 1 FROM message_runs t JOIN messages reply ON reply.id = t.message_id
      WHERE t.job_id = x.job_id AND t.agent_id = x.agent_id AND t.state = 'completed' AND t.purpose IS NULL
        AND ${TOLD_AS} = x.turn_id
        AND NOT EXISTS (SELECT 1 FROM message_runs later WHERE later.job_id = t.job_id AND later.agent_id = t.agent_id
          AND later.state = 'completed' AND later.purpose IS NULL AND later.rowid > t.rowid
          AND NOT EXISTS (SELECT 1 FROM runs WHERE id = later.run_id AND runtime = 'score' AND output IS NULL))
        AND EXISTS (SELECT 1 FROM messages m JOIN ingest_keys posted ON posted.source = 'rooms' AND posted.identity = m.id
          WHERE m.job_id = t.job_id AND m.author_kind = 'you' AND m.deleted_at IS NULL AND m.created_at >= k.created_at
            AND posted.rowid > k.rowid AND (m.created_at, m.id) <= (reply.created_at, reply.id))))`

/** Whether the key `k` is of a person's message that a turn of its job is still compared with. */
export const ROOM_KEY_IS_READ = `k.source = 'rooms' AND EXISTS (SELECT 1 FROM messages m JOIN message_runs t ON t.job_id = m.job_id
    JOIN ingest_keys told ON told.source = 'routing' AND told.identity = 'input:' || t.turn_id AND told.rowid < k.rowid
  WHERE m.id = k.identity AND m.author_kind = 'you')`

/**
 * The same for Score's own runs and for the dispatcher. `score:<run>:<n>` (one per stored piece of a reply) goes once the
 * run is over or gone; its `admitted` and `end` keys stay as the per-run guard. A `routing` key names a turn and goes once
 * the turn has ended or is gone, not by age: a turn may stay queued for days. One that names no turn (an automatic
 * summary's) is never sent twice and goes after a day. When a turn was given its input is still asked after it (`INPUT_IS_READ`).
 */
export function reclaimTurnKeys(db: ScoreDb, batchSize: number, cutoff: string): number {
  const deleting = (which: string, ...args: string[]) => {
    let total = 0
    let changes: number
    do {
      changes = db.tx((sqlite) =>
        Number(
          sqlite
            .prepare(
              `DELETE FROM ingest_keys WHERE rowid IN (SELECT k.rowid FROM ingest_keys k WHERE ${which} LIMIT ?)`,
            )
            .run(...args, batchSize).changes,
        ),
      )
      total += changes
    } while (changes === batchSize)
    return total
  }
  return (
    deleting(
      `k.source >= 'score:' AND k.source < 'score;' AND k.identity GLOB 'score:*:[0-9]*'
       AND k.identity NOT GLOB 'score:*:*:*'
       AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.id = substr(k.identity, 7, instr(substr(k.identity, 7), ':') - 1)
                         AND r.status NOT IN ('completed', 'failed', 'cancelled', 'interrupted'))`,
    ) +
    deleting(
      `k.source = 'routing' AND CASE WHEN instr(k.identity, ':') = 0 THEN k.created_at <= ?
         ELSE NOT EXISTS (SELECT 1 FROM message_runs t WHERE t.turn_id = substr(k.identity, instr(k.identity, ':') + 1)
                            AND t.state IN ('pending', 'active'))
           AND NOT (k.identity GLOB 'input:*' AND EXISTS (${INPUT_IS_READ})) END`,
      ...[cutoff, cutoff],
    )
  )
}
