import { afterEach, beforeEach, expect, test } from 'vitest'
import { summariseJobs } from '../../src/domain/routing-summaries.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { exchangeHarness, type Harness } from './exchange-harness.ts'

// Review of RT.R2, finding 6: with automatic summaries on, the reply of a turn the person stopped could cross the
// threshold, and Stop was followed by one more paid turn.

let h: Harness
let ingest: Ingest
beforeEach(() => {
  h = exchangeHarness()
  ingest = createIngest(h.db)
  h.db.sqlite
    .prepare('UPDATE rooms SET auto_summary = ? WHERE id = ?')
    .run(JSON.stringify({ enabled: true, thresholdTokens: 2000 }), 'team')
})
afterEach(async () => {
  await ingest.close()
  h.close()
})
const LONG = 'word '.repeat(4000)
const running = () => {
  h.ask('lead', 'Write it all down.')
  return h.start('lead')
}
/** The turn's reply has just completed: how many summary turns are queued for it? */
async function summariesAfter(turnId: string): Promise<number> {
  const reply = h.db.sqlite
    .prepare('SELECT message_id AS id FROM message_runs WHERE turn_id = ?')
    .get(turnId) as { id: string }
  await summariseJobs({ db: h.db, ingest, closed: () => false }, new Set([reply.id]))
  return h.db.sqlite.prepare("SELECT 1 FROM message_runs WHERE purpose = 'summary'").all().length
}

test('a reply past the threshold gets its summary when nobody stopped it', async () => {
  const turn = running()
  h.finish(turn, LONG)
  expect(await summariesAfter(turn.turnId)).toBe(1)
})

test('no summary follows the job’s Stop, also when the turn completed anyway', async () => {
  const turn = running()
  h.stopJob()
  h.finish(turn, LONG)
  expect(await summariesAfter(turn.turnId)).toBe(0)
})

test('no summary follows the Stop of one reply', async () => {
  const turn = running()
  h.finish(turn, LONG, 'cancelled')
  h.db.sqlite.prepare("UPDATE runs SET status = 'cancelled' WHERE id = ?").run(turn.runId)
  expect(await summariesAfter(turn.turnId)).toBe(0)
})

test('no summary is written in a job that was closed or deleted', async () => {
  const turn = running()
  h.finish(turn, LONG)
  // As closing a named job leaves it; this room's own thread stands in for one.
  h.db.sqlite.prepare("UPDATE jobs SET state = 'closed' WHERE id = ?").run(h.job())
  expect(await summariesAfter(turn.turnId)).toBe(0)
  h.db.sqlite
    .prepare("UPDATE jobs SET state = 'open', deleted_at = 'now' WHERE id = ?")
    .run(h.job())
  expect(await summariesAfter(turn.turnId)).toBe(0)
})
