import { expect, test } from 'vitest'
import { acceptUnknownCost } from '../../src/domain/exchanges/job-limits.ts'
import { sentenceOf } from '../../src/runtimes/score/sentences.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { copyOf, engineSuite, rows, runRow } from './engine-helpers.ts'
import { step, toolsWorld } from './tools-loop-helpers.ts'

// Under a spending limit one call of unknown cost used to end a Score agent's Direct chat for good: only a job's pause card
// took "go on", and a Direct chat has none.

engineSuite()

const jobId = (db: ScoreDb) =>
  String(rows(db, "SELECT id FROM jobs WHERE room_id = 'direct-builder'")[0]!['id'])

test('after an unknown cost the person can go on, and the next unknown one stops the chat again', async () => {
  const made = copyOf()
  made.db.sqlite.exec("UPDATE jobs SET spend_cap_usd = 5 WHERE room_id = 'direct-builder'")
  let unknown = true
  const world = toolsWorld({
    made,
    script: () => step('Hi.'),
    engine: {
      priceCall: () =>
        unknown ? { kind: 'unknown' } : { kind: 'reported', usd: 0.25, priceVersion: null },
    },
  })
  const turn = async () => {
    const runId = await world.start()
    await world.over(runId)
    return runRow(world.db, runId)
  }
  const accept = () =>
    made.ingest.submit({
      source: 'test',
      identity: `accept-${Math.random()}`,
      apply: ({ sqlite, now }) => acceptUnknownCost(sqlite, jobId(made.db), now),
    })
  expect(await turn()).toMatchObject({ status: 'completed', cost_kind: 'unknown' })
  const refused = { status: 'failed', error: sentenceOf('spend_unknown') }
  expect(await turn()).toMatchObject(refused)
  expect(world.provider.requests).toHaveLength(1)

  await accept()
  unknown = false
  expect(await turn()).toMatchObject({ status: 'completed', cost_usd: 0.25 })
  // The limit itself still holds, and so does the question about a later cost.
  unknown = true
  expect(await turn()).toMatchObject({ status: 'completed' })
  expect(await turn()).toMatchObject(refused)
  await accept()
  made.db.sqlite.exec("UPDATE jobs SET spend_cap_usd = 0.25 WHERE room_id = 'direct-builder'")
  expect(await turn()).toMatchObject({ status: 'failed', error: sentenceOf('spend_cap') })
})

test('no such job, a deleted one and a closed one take no answer', () => {
  const { db } = copyOf()
  const id = jobId(db)
  const accept = (which: string) => () =>
    db.tx((sqlite) => acceptUnknownCost(sqlite, which, '2026-12-22T01:00:00.000Z'))
  expect(accept('none')).toThrow('Couldn’t find that job.')
  db.sqlite.prepare("UPDATE jobs SET state = 'closed' WHERE id = ?").run(id)
  expect(accept(id)).toThrow('That job is closed')
  db.sqlite.prepare("UPDATE jobs SET state = 'open', deleted_at = 'then' WHERE id = ?").run(id)
  expect(accept(id)).toThrow('Couldn’t find that job.')
})
