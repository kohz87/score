import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { stopJob } from '../exchanges/decisions.ts'
import { stopTurns, TurnToStopSchema } from '../exchanges/exchange-stops.ts'
import { TURNS_OF } from './belongs.ts'
import { needTask, project } from './rows.ts'

/**
 * The person stops the work on a task from the board (RT.U1-40): the Stop of its job in a group chat, and in a Direct chat
 * that of the replies that belong to the task. The task moves only when all of its work has ended (`ending.ts`): it is
 * blocked then, with "You stopped this.". `running`: for the caller to stop at their engines.
 */
export function stopTask(
  sqlite: DatabaseSync,
  id: string,
  now: string,
): { drafts: DomainEventDraft[]; running: { agentId: string; runId: string }[] } {
  const task = needTask(sqlite, id)
  if (task.status !== 'running' || task.job_id === null || task.message_id === null)
    throw new HttpError(409, 'conflict', 'Nobody is working on this task any more.', {
      hermesStatus: task.status,
    })
  const job = sqlite.prepare('SELECT is_default FROM jobs WHERE id = ?').get(task.job_id)
  const { drafts, running } =
    job?.['is_default'] === 0
      ? stopJob(sqlite, task.job_id, now)
      : {
          drafts: [],
          running: stopTurns(
            sqlite,
            z.array(TurnToStopSchema).parse(
              sqlite
                .prepare(
                  `SELECT m.turn_id, m.state, m.run_id, m.agent_id FROM message_runs m
                   WHERE ${TURNS_OF} AND m.state IN ('pending', 'active')`,
                )
                .all(task.job_id, task.message_id),
            ),
            now,
          ),
        }
  // Its picture again, unchanged: a turn that hadn't begun ends without a word, and this wakes who ends the task.
  return { drafts: [...drafts, project(sqlite, id, now)], running }
}
