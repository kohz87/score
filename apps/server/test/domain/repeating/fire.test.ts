import { afterEach, beforeEach, expect, test } from 'vitest'
import { failFire, settleFire } from '../../../src/domain/repeating/fire.ts'
import { removeRepeating } from '../../../src/domain/repeating/store.ts'
import { deleteRoom } from '../../../src/domain/room-delete.ts'
import { rewindingRooms } from '../../../src/domain/room-rewinding.ts'
import { closeJob, reopenJob } from '../../../src/domain/exchanges/job-life.ts'
import { setTeamPaused } from '../../../src/domain/team-pause.ts'
import { skipQueued } from '../../../src/domain/work/queue.ts'
import { iso, MIN, repeatingWorld, T0, type RepeatingWorld } from './repeating-helpers.ts'

// RT.R5-3: what one time of a repeating job starts, why it doesn't, and how its end is stored.

let r: RepeatingWorld
beforeEach(() => {
  r = repeatingWorld()
})
afterEach(() => {
  rewindingRooms.clear()
  r.close()
})
const hourly = { schedule: 'every 1h', deliverTo: 'team' }
const waiting = () => r.count('room_queue')

test('a time becomes a turn of the agent in the chat, which knows that it runs by itself', () => {
  const { id } = r.make({
    schedule: '0 9 * * 1',
    deliverTo: 'team',
    model: { model: 'small', provider: 'vendor' },
  })
  const fired = r.next(id)
  expect(fired).toMatchObject({ outcome: 'started', reason: null })
  expect(r.h.pending()).toEqual([
    {
      agent_id: 'builder',
      input:
        'Sum up yesterday.\n\nThis runs by itself: every Monday at 09:00. Nobody may be there to answer.',
      exchange_id: null,
    },
  ])
  const job = r.db.sqlite
    .prepare('SELECT source, spend_cap_usd FROM jobs WHERE id = ?')
    .get(fired.jobId)!
  // No cap, also with a model of unknown price.
  expect(job.spend_cap_usd).toBeNull()
  expect(JSON.parse(String(job.source))).toMatchObject({
    ...{ kind: 'schedule', triggerId: id, app: 'Repeats', ref: 'every Monday at 09:00' },
  })
  expect(r.db.sqlite.prepare('SELECT model, provider FROM message_runs').get()).toEqual({
    ...{ model: 'small', provider: 'vendor' },
  })
  expect(r.job(id)).toMatchObject({
    ...{ nextRunAt: iso(T0 + (7 * 24 + 1) * 60 * MIN), lastRunAt: iso(T0 + 60 * MIN) },
    lastFire: { at: iso(T0 + 60 * MIN), outcome: 'started', reason: null, jobId: fired.jobId },
  })
})

test('a time runs once; one of an old schedule, or of a job that is off or removed, doesn’t run', () => {
  const { id } = r.make(hourly)
  const first = r.job(id).nextRunAt!
  r.next(id)
  expect(r.fire(id, first)).toBeNull()
  const second = r.job(id).nextRunAt!
  r.now = Date.parse(second) - 1
  r.patch(id, { schedule: 'every 2h' })
  r.now += 1
  expect(r.fire(id, second)).toBeNull()
  r.now = Date.parse(r.job(id).nextRunAt!)
  const third = r.at()
  r.patch(id, { enabled: false })
  expect(r.fire(id, third)).toBeNull()
  r.db.tx((sqlite) => removeRepeating(sqlite, id, r.at()))
  expect(r.fire(id, r.at(), { byHand: true })).toBeNull()
  expect(r.fires(id)).toHaveLength(1)
})

test('found after 90 seconds a time is missed, with how many, and never run', () => {
  const { id } = r.make(hourly)
  r.now = T0 + 60 * MIN + 90_000
  expect(r.fire(id, iso(T0 + 60 * MIN))!.outcome).toBe('started')
  r.now = T0 + 120 * MIN + 90_001
  expect(r.fire(id, iso(T0 + 120 * MIN))).toMatchObject({
    ...{ outcome: 'missed', reason: 'Score wasn’t running at that time.' },
  })
  r.now = T0 + 330 * MIN
  expect(r.fire(id, iso(T0 + 180 * MIN))!.reason).toBe(
    '3 runs were missed while Score wasn’t running.',
  )
  expect(r.last(id).missed).toBe(3)
  expect([r.h.pending().length, r.job(id).nextRunAt]).toEqual([1, iso(T0 + 360 * MIN)])
})

test('once: after its run, also one that has to wait, and after it was missed, the job is off and still there', () => {
  const at = `at ${iso(T0 + 10 * MIN)}`
  const [ran, late, waits] = [0, 1, 2].map(
    () => r.make({ schedule: at, deliverTo: 'team' }).id,
  ) as [string, string, string]
  expect(r.next(ran).outcome).toBe('started')
  expect(r.fire(waits, r.at())!.outcome).toBe('waiting')
  r.now += 5 * MIN
  expect(r.fire(late, iso(T0 + 10 * MIN))!.outcome).toBe('missed')
  for (const id of [ran, late, waits])
    expect(r.job(id)).toMatchObject({
      enabled: false,
      pausedReason: expect.stringContaining('one time'),
    })
  r.turn()
  expect(r.last(waits).outcome).toBe('started')
})

test('a busy chat lets it wait; turned off, removed, moved or skipped meanwhile, it never starts', () => {
  const busy = r.make(hourly, 'lead')
  r.runNow(busy.id)
  const ids = [0, 1, 2, 3, 4].map(() => r.make(hourly).id)
  const [off, removed, moved, skipped, wanted] = ids as [string, string, string, string, string]
  r.now = Date.parse(r.job(off).nextRunAt!)
  for (const id of ids)
    expect(r.fire(id, r.at())).toMatchObject({ outcome: 'waiting', jobId: null })
  r.patch(off, { enabled: false })
  r.db.tx((sqlite) => removeRepeating(sqlite, removed, r.at()))
  r.patch(moved, { deliverTo: 'other' })
  const item = r.db.sqlite.prepare('SELECT id FROM room_queue WHERE trigger_id = ?').get(skipped)!
  r.db.tx((sqlite) => skipQueued(sqlite, 'team', String(item.id), r.at()))
  r.turn('completed', 'lead')
  const ends = ids.map((id) => [r.last(id).outcome, r.last(id).reason])
  expect(ends).toEqual([
    ['skipped', 'This job was turned off.'],
    ['skipped', 'This job was removed.'],
    ['skipped', 'This job works in another chat now.'],
    ['skipped', 'You skipped this.'],
    ['started', null],
  ])
  expect(r.h.pending()).toHaveLength(1)
  expect(r.job(wanted).lastFire!.outcome).toBe('started')
})

test('one unfinished run at a time: queued, waiting for the person or still talking', () => {
  const { id } = r.make(hourly)
  r.next(id)
  expect(r.next(id)).toMatchObject({ outcome: 'skipped', reason: 'The last run hasn’t finished.' })
  const turn = r.h.start('builder')
  r.h.act(turn, { action: 'ask', to: 'reviewer', question: 'Is this right?' })
  r.h.finish(turn, 'Asked.')
  r.settle()
  expect(r.next(id).outcome).toBe('skipped')
  r.turn('completed', 'reviewer', 'Yes.')
  expect(r.next(id).outcome).toBe('skipped')
  r.turn()
  expect(r.next(id).outcome).toBe('started')
})

test('nobody there: each run’s job closes, after an answer, a failure and a Stop, and the next one runs', () => {
  const { id } = r.make(hourly)
  const state = (jobId: string | null) =>
    r.db.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(jobId)!.state
  for (const [end, outcome] of [
    ['completed', 'started'],
    ['failed', 'failed'],
    ['stop', 'failed'],
    ['completed', 'started'],
  ] as const) {
    const { jobId } = r.next(id)
    expect(r.last(id).outcome).toBe('started')
    if (end === 'stop') {
      const turn = r.h.start('builder')
      r.stop(jobId!)
      r.h.finish(turn, '', 'cancelled')
      r.settle()
      expect(r.last(id).reason).toBe('You stopped this.')
    } else r.turn(end)
    expect([r.last(id).outcome, state(jobId)]).toEqual([outcome, 'closed'])
  }
})

test('a job somebody reopens after the run stays open, and what is said in it changes nothing', () => {
  const { id } = r.make(hourly)
  const { jobId } = r.next(id)
  r.turn()
  const line = r.last(id)
  r.db.tx((sqlite) => reopenJob(sqlite, jobId!, r.at()))
  r.settle()
  r.db.tx((sqlite) => settleFire(sqlite, { id, dueAt: line.due_at }, r.at()))
  expect(r.db.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(jobId)!.state).toBe('open')
  expect(r.last(id)).toEqual(line)
  r.db.tx((sqlite) => closeJob(sqlite, jobId!, r.at()))
})

test('three failures in a row turn it off and say why; a Stop doesn’t count, and turning it on starts anew', () => {
  const { id } = r.make(hourly)
  const fail = () => {
    r.next(id)
    r.turn('failed', 'builder', '')
  }
  fail()
  r.next(id)
  r.turn()
  fail()
  fail()
  const { jobId } = r.next(id)
  r.stop(jobId!)
  r.settle()
  expect([r.last(id).reason, r.job(id).enabled]).toEqual(['You stopped this.', true])
  fail()
  expect(r.last(id)).toMatchObject({ outcome: 'failed', reason: 'This run failed' })
  expect(r.job(id)).toMatchObject({
    ...{ enabled: false, nextRunAt: null },
    pausedReason: 'It failed three times in a row. The last time: This run failed',
  })
  expect(r.patch(id, { enabled: true }).pausedReason).toBeNull()
  fail()
  fail()
  expect(r.job(id).enabled).toBe(true)
  fail()
  expect(r.job(id).enabled).toBe(false)
})

test('a restart of Score in the middle of a run is shown, and never counts towards turning the job off', () => {
  const { id } = r.make(hourly)
  const end = (status: string) => {
    r.next(id)
    const turn = r.h.start('builder')
    r.h.finish(turn, '', status)
    // The helper stores every end but a clean one as failed.
    r.db.sqlite.prepare('UPDATE runs SET status = ? WHERE id = ?').run(status, turn.runId)
    r.settle()
  }
  for (let n = 0; n < 5; n += 1) end('interrupted')
  expect(r.last(id)).toMatchObject({
    outcome: 'failed',
    reason: 'Score restarted while this was running.',
  })
  expect(r.job(id).enabled).toBe(true)
  // The agent's own failures count as before, whatever restarts lie between them.
  for (const status of ['failed', 'interrupted', 'failed', 'interrupted']) end(status)
  expect(r.job(id).enabled).toBe(true)
  end('failed')
  expect(r.job(id)).toMatchObject({ enabled: false, nextRunAt: null })
})

test('a pause: nothing starts and nothing piles up', () => {
  const { id } = r.make(hourly)
  r.db.tx((sqlite) => setTeamPaused(sqlite, r.at()))
  expect(r.next(id)).toMatchObject({ outcome: 'skipped', reason: 'Paused from Score.' })
  r.db.tx((sqlite) => setTeamPaused(sqlite, null))
  r.db.sqlite.prepare("INSERT INTO agent_pauses VALUES ('builder', ?)").run(r.at())
  for (let n = 0; n < 4; n += 1) expect(r.next(id).outcome).toBe('skipped')
  expect(r.runNow(id).outcome).toBe('skipped')
  r.db.sqlite.exec('DELETE FROM agent_pauses')
  expect([r.count('message_runs'), waiting(), r.job(id).enabled]).toEqual([0, 0, true])
  expect(r.next(id).outcome).toBe('started')
})

test('a chat that takes nothing just now: the reason is stored, nothing else is written', () => {
  const { id } = r.make(hourly)
  const why = (expected: string, options = {}) => {
    const { outcome, reason, drafts } = r.next(id, options)
    expect([outcome, drafts.length, r.count('jobs WHERE is_default = 0')]).toEqual([expected, 0, 0])
    return reason
  }
  // What passes by itself is no failure of the job, however often it comes (review R45 B, 11).
  const hold = 'This is a copy of another home.'
  for (let n = 0; n < 4; n += 1) expect(why('skipped', { hold })).toBe(hold)
  const lifecycle = (state: string) =>
    r.db.sqlite
      .prepare("UPDATE agent_lifecycle SET state = ? WHERE agent_id = 'builder'")
      .run(state)
  lifecycle('setting_up')
  for (let n = 0; n < 4; n += 1) expect(why('skipped')).toBe('This agent isn’t ready yet.')
  lifecycle('ready')
  expect(r.job(id)).toMatchObject({ enabled: true, lastFire: { outcome: 'skipped' } })
  r.db.sqlite.exec("UPDATE rooms SET archived = 1 WHERE id = 'team'")
  for (let n = 0; n < 3; n += 1) expect(why('failed')).toBe('This chat is archived.')
  expect(r.job(id).pausedReason).toContain('This chat is archived.')
})

test('a chat that is being rewound: the run waits for it', () => {
  const { id } = r.make(hourly)
  rewindingRooms.add('team')
  expect(r.next(id)).toMatchObject({ outcome: 'waiting', reason: null })
  r.settle()
  expect(r.last(id).outcome).toBe('waiting')
  rewindingRooms.clear()
  r.settle()
  expect(r.last(id).outcome).toBe('started')
})

test('run now: also when it is off; the schedule stays as it is, and it doesn’t run twice at once', () => {
  const { id, nextRunAt } = r.make(hourly)
  expect(r.runNow(id).outcome).toBe('started')
  expect(r.runNow(id)).toMatchObject({
    outcome: 'skipped',
    reason: 'The last run hasn’t finished.',
  })
  expect(r.job(id).nextRunAt).toBe(nextRunAt)
  r.turn()
  r.patch(id, { enabled: false })
  const busy = r.make(hourly, 'lead')
  r.runNow(busy.id)
  expect(r.runNow(id).outcome).toBe('waiting')
  r.turn('completed', 'lead')
  expect(r.last(id)).toMatchObject({ outcome: 'started', by_hand: 1 })
  expect(r.job(id).enabled).toBe(false)
})

test('a deleted chat: the job goes on in the Direct chat, one with a spending limit is turned off', () => {
  const [plain, capped] = [r.make(hourly), r.make({ ...hourly, spendCapUsd: 1 })]
  r.next(plain.id)
  expect(r.fire(capped.id, r.at())!.outcome).toBe('waiting')
  r.h.finish(r.h.start('builder'), 'Done.')
  r.db.tx((sqlite) => deleteRoom(sqlite, 'team', '#team', r.at()))
  r.settle()
  expect(r.last(plain.id).outcome).toBe('started')
  expect(r.last(capped.id)).toMatchObject({ outcome: 'skipped', reason: 'Its chat was deleted.' })
  const { jobId } = r.next(plain.id)
  expect(
    r.db.sqlite.prepare('SELECT room_id, is_default FROM jobs WHERE id = ?').get(jobId),
  ).toEqual({ room_id: 'dm', is_default: 1 })
  expect(r.next(capped.id).outcome).toBe('failed')
  expect(r.job(capped.id)).toMatchObject({
    ...{
      enabled: false,
      pausedReason: 'Its chat was deleted, and a spending limit needs a group chat.',
    },
  })
})

test('a removed agent: off at once, with the reason; one without a Direct chat gets it on first use', () => {
  const [gone, fresh] = [r.make(), r.make({}, 'designer')]
  r.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'removed' WHERE agent_id = 'builder'")
  expect(r.next(gone.id)).toMatchObject({ outcome: 'failed', reason: 'This agent was removed.' })
  expect(r.job(gone.id)).toMatchObject({ enabled: false, pausedReason: 'This agent was removed.' })
  expect(r.fire(fresh.id, r.at())!.outcome).toBe('started')
  const rooms = "rooms WHERE kind = 'direct' AND lead_agent_id = 'designer'"
  expect(r.count(rooms)).toBe(1)
  r.turn('completed', 'designer')
  expect([r.next(fresh.id).outcome, r.count(rooms)]).toEqual(['started', 1])
})

test('talk in the Direct chat is no part of a run: it holds nothing back and its failure doesn’t count', () => {
  const { id } = r.make({ schedule: 'every 1h' })
  const talk = (text: string) => {
    r.h.ask('builder', text)
    r.db.sqlite.exec("UPDATE messages SET room_id = 'dm', job_id = NULL WHERE id LIKE 'm%'")
    r.db.sqlite.exec(`UPDATE message_runs SET room_id = 'dm',
      job_id = (SELECT id FROM jobs WHERE room_id = 'dm') WHERE parent_message_id LIKE 'm%'`)
    // The harness has a clock of its own.
    r.db.sqlite
      .prepare(
        "UPDATE message_runs SET created_at = ? WHERE state = 'pending' AND created_at < '2026-12'",
      )
      .run(r.at())
  }
  for (let n = 0; n < 4; n += 1) {
    talk('Before.')
    const talking = r.h.start('builder')
    expect(r.next(id).outcome).toBe('started')
    talk('After.')
    r.h.finish(talking, '', 'failed')
    r.turn()
    // Still talking: the run itself has ended.
    expect(r.h.pending().map((turn) => turn.input)).toEqual(['After.'])
    r.turn('failed')
  }
  expect(r.fires(id).map((line) => line.outcome)).toEqual(Array(4).fill('started'))
  expect(r.job(id)).toMatchObject({ enabled: true, spendCapUsd: null })
})

test('a spending limit is each run’s own', () => {
  const { id } = r.make({ ...hourly, spendCapUsd: 2 })
  const cap = (jobId: string | null) =>
    r.db.sqlite.prepare('SELECT spend_cap_usd, spent_nanos FROM jobs WHERE id = ?').get(jobId)
  const first = r.next(id)
  const turn = r.h.start('builder')
  r.db.sqlite.prepare('UPDATE runs SET cost_usd = 2.5 WHERE id = ?').run(turn.runId)
  r.h.finish(turn, '', 'failed')
  r.settle()
  const second = r.next(id)
  expect(cap(first.jobId)).toEqual({ spend_cap_usd: 2, spent_nanos: 2_500_000_000 })
  expect(cap(second.jobId)).toEqual({ spend_cap_usd: 2, spent_nanos: 0 })
})

test('a fault in Score is stored once for its time, and never over a time that somebody took', () => {
  const { id } = r.make(hourly)
  const dueAt = r.job(id).nextRunAt!
  r.now = Date.parse(dueAt)
  for (let n = 0; n < 2; n += 1)
    r.db.tx((sqlite) => failFire(sqlite, id, dueAt, 'Something went wrong.', r.at()))
  expect(r.fires(id)).toMatchObject([{ outcome: 'failed', reason: 'Something went wrong.' }])
  expect(r.job(id).nextRunAt).toBe(iso(T0 + 120 * MIN))
  r.next(id)
  r.db.tx((sqlite) => failFire(sqlite, id, iso(T0 + 120 * MIN), 'Late.', r.at()))
  expect(r.last(id).outcome).toBe('started')
})
