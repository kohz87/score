import type { AllJobsResponse, Job } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { setImmediate } from 'node:timers/promises'
import type { ScoreDb } from '../db/index.ts'
import { allJobRows } from '../domain/exchanges/store.ts'
import { jobFromRow } from '../domain/exchanges/job-view.ts'
import { snapshot } from '../hub/snapshot.ts'

/** So many jobs are read in one go (some 25 ms); others get their turn in between. */
const AT_ONCE = 100

/**
 * One read for the list of chats and the bell, however many rooms there are. It keeps the stream position of its start: what
 * changes while it is read comes again as an event, and a `job.upserted` says all of its job, so applying one twice is right.
 */
export function registerAllJobsRoute(app: FastifyInstance, db: ScoreDb): void {
  app.get('/api/jobs', async (): Promise<AllJobsResponse> => {
    const { asOfSeq, data } = snapshot(db, allJobRows)
    const items: Job[] = []
    for (let at = 0; at < data.rows.length; at += AT_ONCE) {
      if (at > 0) await setImmediate()
      const rows = data.rows.slice(at, at + AT_ONCE)
      // Each is checked against the contract as it is made.
      items.push(...db.read((sqlite) => rows.map((row) => jobFromRow(sqlite, row))))
    }
    return { asOfSeq, rooms: data.rooms, items }
  })
}
