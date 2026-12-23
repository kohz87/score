import type { CreateRepeatingJob, PatchRepeatingJob } from '@score/contract'
import { endJob } from '../../../src/domain/exchanges/decisions.ts'
import {
  endedFires,
  fireJob,
  settleFire,
  type FireOptions,
} from '../../../src/domain/repeating/fire.ts'
import {
  createRepeating,
  getJob,
  moveJob,
  patchRepeating,
} from '../../../src/domain/repeating/store.ts'
import { startQueued } from '../../../src/domain/work/queue.ts'
import { workWorld } from '../work/work-helpers.ts'

export const T0 = Date.parse('2026-12-21T08:00:00.000Z') // a Monday
export const MIN = 60_000
export const iso = (ms: number) => new Date(ms).toISOString()

export interface FireLine {
  due_at: string
  noted_at: string
  outcome: string
  reason: string | null
  missed: number
  by_hand: number
  job_id: string | null
  message_id: string | null
}

/** The chats of `workWorld` (`team`, `other`, builder's Direct chat `dm`) with a clock of its own and the real kinds. */
export function repeatingWorld(start = T0) {
  const w = workWorld()
  const { db, h } = w
  const r = {
    ...{ w, h, db, now: start },
    close: () => w.close(),
    at: () => iso(r.now),
    make: (change: Partial<CreateRepeatingJob> = {}, agentId = 'builder') =>
      db.tx((sqlite) =>
        createRepeating(
          sqlite,
          agentId,
          {
            ...{ title: 'Morning summary', prompt: 'Sum up yesterday.', schedule: '0 9 * * *' },
            ...{ timezone: 'UTC', ...change },
          },
          r.at(),
        ),
      ),
    patch: (id: string, change: PatchRepeatingJob) =>
      db.tx((sqlite) => patchRepeating(sqlite, id, change, r.at())),
    move: (id: string, agentId: string) => db.tx((sqlite) => moveJob(sqlite, id, agentId, r.at())),
    job: (id: string) => getJob(db.sqlite, id)!,
    fire: (id: string, dueAt: string, options: FireOptions = {}) =>
      db.tx((sqlite) => fireJob(sqlite, id, dueAt, r.at(), options)),
    runNow: (id: string) => r.fire(id, r.at(), { byHand: true, pressed: true })!,
    /** Goes to the job's next time and runs it. */
    next(id: string, options: FireOptions = {}) {
      const dueAt = r.job(id).nextRunAt!
      r.now = Date.parse(dueAt)
      return r.fire(id, dueAt, options)!
    },
    /** Stores every end, and starts what waited for a chat that this freed. */
    settle() {
      for (const fire of endedFires(db.sqlite)) db.tx((sqlite) => settleFire(sqlite, fire, r.at()))
      for (const roomId of ['team', 'other']) db.tx((sqlite) => startQueued(sqlite, roomId, r.at()))
    },
    /** One whole turn of the agent, and what follows from its end. */
    turn(status = 'completed', agentId = 'builder', output = 'Done.') {
      const turn = h.start(agentId)
      h.finish(turn, output, status)
      r.settle()
      return turn
    },
    stop(jobId: string) {
      db.tx((sqlite) => endJob(sqlite, jobId, r.at()))
    },
    fires: (id: string) =>
      db.sqlite
        .prepare('SELECT * FROM score_fires WHERE repeating_id = ? ORDER BY due_at')
        .all(id) as unknown as FireLine[],
    last: (id: string) => r.fires(id).at(-1)!,
    count: (sql: string, ...args: string[]) =>
      (db.sqlite.prepare(`SELECT count(*) AS n FROM ${sql}`).get(...args) as { n: number }).n,
  }
  return r
}
export type RepeatingWorld = ReturnType<typeof repeatingWorld>
