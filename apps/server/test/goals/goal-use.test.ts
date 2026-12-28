import { afterEach, expect, test } from 'vitest'
import { lastStarted } from '../../src/domain/goals/store.ts'
import { goalWork } from '../../src/domain/goals/work/work-view.ts'
import { insertRow } from '../db-helpers.ts'
import { ROOM } from './helpers.ts'
import { ask, seen, world, type World } from './work-helpers.ts'

// Decision 241: a goal has no cap, so what it has used so far can always be seen, and it stays readable after the end.

let w: World
afterEach(() => w.close())

test('the use of every step counts, at API prices, and that of other turns doesn’t', async () => {
  w = await world({ end: { kind: 'rounds', rounds: 5 } })
  expect(seen(w).work.use).toBeNull()
  const tokens = (runId: string, input: number) =>
    insertRow(w.sqlite, 'coding_tokens', {
      ...{ run_id: runId, model: 'made-up', input_tokens: input, cached_tokens: 0 },
      ...{ cache_write_tokens: 0, output_tokens: 10 },
    })
  const running = () => String(w.sqlite.prepare("SELECT run_id FROM message_runs WHERE state = 'active'").get()!['run_id']) // prettier-ignore
  tokens(running(), 100)
  await w.end({ reply: ask('birch') })
  tokens(running(), 200)
  w.sqlite.prepare("INSERT INTO runs (id, profile, origin, status, started_at, updated_at, runtime) VALUES ('other', 'atlas', 'score', 'completed', '2026-12-22', '2026-12-22', 'codex')").run() // prettier-ignore
  tokens('other', 5000)
  const { use } = goalWork(w.sqlite, w.id, ({ input }) => ({ usd: input / 100, atMost: false }))
  expect(use).toEqual({ tokens: 320, price: { usd: 3 }, spentUsd: null, limits: [] })
  // A model without a price is never free.
  expect(goalWork(w.sqlite, w.id).use?.price).toEqual({ usd: null })
  w.sqlite.exec("DELETE FROM coding_tokens; DELETE FROM runs WHERE id = 'other'")
})

test('the newest goal that was started stays the chat’s after its end; a card alone never is', async () => {
  w = await world({}, false)
  const at = { roomId: ROOM, jobId: String(w.sqlite.prepare('SELECT job_id FROM goals WHERE id = ?').get(w.id)!['job_id']) } // prettier-ignore
  expect(lastStarted(w.sqlite, at)).toBeNull()
  await w.close()
  w = await world()
  expect(lastStarted(w.sqlite, at)).toBe(w.id)
  await w.endGoal()
  expect(lastStarted(w.sqlite, at)).toBe(w.id)
  expect(lastStarted(w.sqlite, { ...at, roomId: 'other' })).toBeNull()
})
