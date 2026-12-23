import { afterEach, beforeEach, expect, test } from 'vitest'
import { whenItRepeats } from '../../../src/domain/repeating/words.ts'
import { repeatingRunner } from '../../../src/domain/repeating-runner.ts'
import { queuedTurns } from '../../../src/domain/routing-queue.ts'
import { createIngest, type Ingest } from '../../../src/hub/ingest.ts'
import { iso, MIN, repeatingWorld, T0, type RepeatingWorld } from './repeating-helpers.ts'

// RT.R5-3: the tick that does Score's own jobs, on a real write queue.

let r: RepeatingWorld
let ingest: Ingest
let errors: string[]
let dispatched: number
beforeEach(() => {
  r = repeatingWorld()
  ingest = createIngest(r.db, { clock: () => r.now })
  errors = []
  dispatched = 0
})
afterEach(async () => {
  await ingest.close()
  r.close()
})
const runner = (
  hold: string | null | (() => string | null) = null,
  submit: Ingest['submit'] = (observation) => ingest.submit(observation),
) =>
  repeatingRunner({
    ...{ db: r.db, ingest: { ...ingest, submit }, clock: () => r.now },
    orchestrator: { createWorkflowRun: () => Promise.reject(new Error('no recipes here')) },
    port: {
      ...{ engines: {} as never, readRoutineOutputs: async () => [] },
      executionHold: () => (typeof hold === 'function' ? hold() : hold),
    },
    dispatch: () => (dispatched += 1),
    onError: (message) => errors.push(message),
  })
const hourly = { schedule: 'every 1h', deliverTo: 'team' }

test('two runners tick at the same moment: each due time starts once', async () => {
  const ids = ['team', 'other', 'dm'].map((deliverTo) => r.make({ ...hourly, deliverTo }).id)
  r.now += 60 * MIN
  await Promise.all([runner().tick(), runner().tick(), runner().tick()])
  for (const id of ids) expect(r.fires(id).map((line) => line.outcome)).toEqual(['started'])
  expect([r.count('message_runs'), errors]).toEqual([3, []])
  expect(dispatched).toBeGreaterThan(0)
})

test('a tick stores ends first, so a job’s chat is free for its next time', async () => {
  const { id } = r.make(hourly)
  for (let n = 1; n <= 3; n += 1) {
    r.now = T0 + n * 60 * MIN
    await runner().tick()
    r.h.finish(r.h.start('builder'), 'Done.')
  }
  expect(r.fires(id).map((line) => line.outcome)).toEqual(['started', 'started', 'started'])
})

test('one job’s error is noted, redacted and stops no other; it isn’t tried again', async () => {
  const [bad, good] = [r.make(hourly).id, r.make({ ...hourly, deliverTo: 'other' }).id]
  r.db.sqlite.exec(`CREATE TEMP TRIGGER broken BEFORE INSERT ON jobs WHEN NEW.room_id = 'team'
    BEGIN SELECT RAISE(ABORT, 'broken password=hunter2hunter2'); END`)
  r.now += 60 * MIN
  await runner().tick()
  await runner().tick()
  expect(r.fires(bad)).toMatchObject([
    { outcome: 'failed', reason: 'Something went wrong in Score, so it didn’t start.' },
  ])
  expect(r.fires(good)).toMatchObject([{ outcome: 'started' }])
  expect(errors).toHaveLength(1)
  expect(errors[0]).toContain(bad)
  expect(errors[0]).not.toContain('hunter2')
  expect(r.count("messages WHERE room_id = 'team'")).toBe(0)
})

test('a held installation starts nothing and says so', async () => {
  const { id } = r.make(hourly)
  r.now += 60 * MIN
  await runner('This is a copy of another home.').tick()
  expect(r.last(id)).toMatchObject({
    ...{ outcome: 'skipped', reason: 'This is a copy of another home.' },
  })
  expect([r.count('message_runs'), dispatched]).toEqual([0, 0])
})

test.each(['close', 'hold', 'pause'] as const)(
  'R5-7d: a %s in the middle of a tick: the job under way is whole, and no other starts',
  async (what) => {
    const ids = ['team', 'other', 'dm'].map((deliverTo) => r.make({ ...hourly, deliverTo }).id)
    r.now += 60 * MIN
    let [closing, hold]: [boolean, string | null] = [false, null]
    const stopped = () => closing
    // As soon as the first job is stored, and before the tick goes on.
    let after = 0
    const submit: Ingest['submit'] = async (observation) => {
      const stored = await ingest.submit(observation)
      if (after || r.count("score_fires WHERE outcome = 'started'") === 0) return stored
      after += 1
      if (what === 'close') closing = true
      if (what === 'hold') hold = 'This is a copy of another home.'
      if (what === 'pause')
        r.db.sqlite.prepare("INSERT INTO agent_pauses VALUES ('builder', ?)").run(r.at())
      return stored
    }
    await runner(() => hold, submit).tick(stopped)
    const outcomes = ids.map((id) => r.fires(id).map((line) => line.outcome))
    const rest = what === 'close' ? [[], []] : [['skipped'], ['skipped']]
    expect(
      outcomes.sort((a, b) => Number(b[0] === 'started') - Number(a[0] === 'started')),
    ).toEqual([['started'], ...rest])
    expect([r.count('message_runs'), dispatched, errors]).toEqual([1, what === 'close' ? 0 : 1, []])
    if (what !== 'close') return
    // The next start does the others, on time.
    await runner().tick()
    for (const id of ids) expect(r.fires(id).map((line) => line.outcome)).toEqual(['started'])
  },
)

test('a clock that was years ahead: once it is right again, each job goes on with its schedule', async () => {
  const cron = { schedule: '0 * * * *', timezone: 'UTC' }
  const ids = [
    r.make(hourly).id,
    r.make({ ...cron, deliverTo: 'other' }).id,
    r.make({ schedule: '0 9 * * 1' }).id,
  ]
  const [first, , weekly] = ids as [string, string, string]
  const right = r.now
  r.now = Date.parse('2036-03-01T00:00:10.000Z')
  await runner().tick()
  // Somebody works with it for a while: runs, a job made and one changed under the wrong clock.
  for (let n = 0; n < 4; n += 1) {
    r.now += 60 * MIN
    await runner().tick()
    while (r.h.pending()[0]) r.turn()
  }
  const made = r.make({ ...hourly, deliverTo: 'other' }).id
  r.patch(first, { schedule: 'every 2h' })
  expect(r.job(weekly).nextRunAt!.slice(0, 4)).toBe('2036')
  r.now = right + 10 * MIN
  await runner().tick()
  expect(r.job(first).nextRunAt).toBe(iso(r.now + 120 * MIN))
  expect(r.job(ids[1]!).nextRunAt).toBe(iso(T0 + 60 * MIN))
  expect(r.job(weekly).nextRunAt).toBe(iso(T0 + 60 * MIN))
  expect(r.job(made).nextRunAt).toBe(iso(r.now + 60 * MIN))
  for (const id of ids) for (const line of r.fires(id)) expect(line.due_at <= r.at()).toBe(true)
  const before = r.fires(first).length
  r.now += 120 * MIN
  await runner().tick()
  expect(r.fires(first)).toHaveLength(before + 1)
  expect(r.last(first).outcome).toBe('started')
  expect(errors).toEqual([])
})

test('the server goes away between the commit and the start of the turn: it is started once, by the next one', async () => {
  const { id } = r.make(hourly)
  r.now += 60 * MIN
  // Nothing after the commit happened: no turn was dispatched.
  await runner().tick()
  expect(queuedTurns(r.db.sqlite)).toHaveLength(1)
  for (let n = 0; n < 3; n += 1) await runner().tick()
  r.now += 60 * MIN
  await runner().tick()
  expect(queuedTurns(r.db.sqlite)).toHaveLength(1)
  expect(r.fires(id).map((line) => line.outcome)).toEqual(['started', 'skipped'])
  r.turn()
  r.now += 60 * MIN
  await runner().tick()
  expect(r.count("messages WHERE author_kind = 'you'")).toBe(2)
})

test('500 jobs of which none is due: a tick is quick', async () => {
  const { id } = r.make(hourly)
  r.db.sqlite.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 499)
    INSERT INTO score_repeating SELECT 'rj_' || i, agent_id, title, prompt, schedule, timezone, room_id, model,
      spend_cap_usd, enabled, paused_reason, anchor_at, next_run_at, created_at, updated_at, removed_at
    FROM score_repeating, n WHERE id = '${id}'`)
  r.db.sqlite.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
    INSERT INTO score_fires (repeating_id, due_at, outcome, noted_at)
    SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', '+' || i || ' hours'), 'skipped', '' FROM score_repeating, n`)
  const { tick } = runner()
  await tick()
  const started = performance.now()
  for (let n = 0; n < 5; n += 1) await tick()
  const each = (performance.now() - started) / 5
  console.log(`tick, 500 jobs, 100,000 old times, none due: ${each.toFixed(1)} ms`)
  expect(each).toBeLessThan(1000)
})

test.each([
  ['0 9 * * 1', 'every Monday at 09:00'],
  ['5 17 * * 7', 'every Sunday at 17:05'],
  ['0 8 * * *', 'every day at 08:00'],
  ['30 8 * * 1-5', 'every weekday at 08:30'],
  ['0 8 1 * *', 'every month on day 1 at 08:00'],
  ['0 8 1 * 1', 'on the schedule “0 8 1 * 1”'],
  ['*/20 * * * *', 'on the schedule “*/20 * * * *”'],
  ['every 1d', 'every day'],
  ['every 2h', 'every 2 hours'],
  [`at ${iso(T0)}`, 'once, on 21 December 2026 at 16:00'],
])('%s reads "%s"', (schedule, words) => {
  expect(whenItRepeats(schedule, 'Asia/Singapore')).toBe(words)
})
