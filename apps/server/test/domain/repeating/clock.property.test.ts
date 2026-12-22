import fc from 'fast-check'
import { expect, test } from 'vitest'
import { dueJobs, nextTime } from '../../../src/domain/repeating/due.ts'
import { endedFires, fireJob, settleFire } from '../../../src/domain/repeating/fire.ts'
import { correctJob, dueRows, jobsAhead, readRow } from '../../../src/domain/repeating/rows.ts'
import { HttpError } from '../../../src/errors.ts'
import { iso, MIN, repeatingWorld, type RepeatingWorld } from './repeating-helpers.ts'

// RT.R5-3, invariants R5-3a to R5-3d: jobs, clocks that jump, ticks at random times that die at any write, two runners.

const HOUR = 60 * MIN
const SCHEDULES = [
  '*/10 * * * *',
  '30 2 * * *',
  '0 * * * *',
  'every 7m',
  'every 3h',
  '15 1,3 * * *',
]
const ZONES = ['UTC', 'America/New_York', 'Europe/Berlin', 'Australia/Lord_Howe']
// The evenings before the clocks change, in spring and in autumn, in each of the three zones.
const STARTS = ['03-07', '10-31', '03-28', '10-24', '04-04', '10-03'].map((day) =>
  Date.parse(`2026-${day}T12:00:00.000Z`),
)
const CHATS = ['team', 'other', null]
const AGENTS = ['builder', 'builder', 'reviewer', 'designer']

type Op =
  | { do: 'wait' | 'back'; ms: number }
  | { do: 'ahead'; years: number; dieAt: number }
  | { do: 'due'; which: number; late: number }
  | { do: 'tick'; dieAt: number }
  | { do: 'twoTicks'; swap: boolean }
  | { do: 'edit'; which: number; change: 'schedule' | 'zone' | 'off' | 'on' | 'title'; to: number }
  | { do: 'runNow' | 'stop'; which: number }
  | { do: 'turn'; ok: boolean }

const which = fc.nat({ max: AGENTS.length - 1 })
const of = <T extends string>(...names: T[]) => fc.constantFrom(...names)
const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      do: of('wait'),
      ms: fc.oneof(fc.integer({ min: 1, max: 40 * MIN }), fc.constantFrom(5 * HOUR, 48 * HOUR)),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ do: of('back'), ms: fc.integer({ min: 1, max: 3 * HOUR }) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      ...{ do: of('ahead'), years: fc.integer({ min: 1, max: 10 }) },
      dieAt: fc.nat({ max: 4 }),
    }),
  },
  { weight: 6, arbitrary: fc.record({ do: of('due'), which, late: fc.nat({ max: 120_000 }) }) },
  { weight: 4, arbitrary: fc.record({ do: of('tick'), dieAt: fc.nat({ max: 4 }) }) },
  { weight: 3, arbitrary: fc.record({ do: of('twoTicks'), swap: fc.boolean() }) },
  {
    weight: 3,
    arbitrary: fc.record({
      ...{ do: of('edit'), which, to: fc.nat({ max: 5 }) },
      change: of('schedule', 'zone', 'off', 'on', 'title'),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: of('runNow', 'stop'), which }) },
  { weight: 7, arbitrary: fc.record({ do: of('turn'), ok: fc.boolean() }) },
)

class Died extends Error {}

function player(r: RepeatingWorld) {
  const met = { ran: 0, missed: 0, died: 0, edited: 0, twice: 0, ahead: 0 }
  const ids = AGENTS.map(
    (agentId, i) =>
      r.make({ schedule: SCHEDULES[i]!, timezone: ZONES[i]!, deliverTo: CHATS[i % 3]! }, agentId)
        .id,
  )
  // From when on each time of the job's present schedule must have a row.
  const since = new Map(ids.map((id) => [id, r.at()]))
  /** One write of a tick; `dies`: the process ends inside it, after everything was written and before the commit. */
  const write = (dies: boolean, apply: Parameters<typeof r.db.tx>[0]) =>
    r.db.tx((sqlite) => {
      const result = apply(sqlite)
      if (dies) throw new Died()
      return result
    })
  const fire = ({ id, dueAt }: { id: string; dueAt: string }, dies = false) => {
    const before = r.job(id)
    write(dies, (sqlite) => {
      const fired = fireJob(sqlite, id, dueAt, r.at())
      if (fired === null) return
      expect(before).toMatchObject({ enabled: true, nextRunAt: dueAt })
      met[fired.outcome === 'missed' ? 'missed' : 'ran'] += 1
      const late = r.now - Date.parse(dueAt)
      expect(late).toBeGreaterThanOrEqual(0)
      expect(late > 90_000, `${fired.outcome} after ${late} ms`).toBe(fired.outcome === 'missed')
    })
  }
  const due = () => dueJobs(dueRows(r.db.sqlite, r.at()), r.at())
  const tick = (dieAt: number) => {
    let writes = 0
    try {
      for (const job of jobsAhead(r.db.sqlite, r.at())) {
        r.db.tx((sqlite) => correctJob(sqlite, job, r.at()))
        // Not before its start, and nothing that was run or noted as missed until then comes again.
        const tomorrow = iso(r.now + 24 * HOUR)
        const known = r
          .fires(job.id)
          .flatMap((line) => [line.due_at, ...(line.outcome === 'missed' ? [line.noted_at] : [])])
        since.set(
          job.id,
          [r.at(), job.anchor, ...known.filter((at) => at <= tomorrow)].sort().at(-1)!,
        )
        met.ahead += 1
      }
      for (const one of endedFires(r.db.sqlite))
        write(++writes === dieAt, (sqlite) => settleFire(sqlite, one, r.at()))
      for (const one of due()) fire(one, ++writes === dieAt)
      r.settle()
    } catch (error) {
      if (!(error instanceof Died)) throw error
      met.died += 1
    }
  }
  const edit = (id: string, one: Extract<Op, { do: 'edit' }>) => {
    const before = readRow(r.db.sqlite, id)!
    const change = {
      schedule: { schedule: SCHEDULES[one.to]! },
      zone: { timezone: ZONES[one.to % ZONES.length]! },
      off: { enabled: false },
      on: { enabled: true },
      title: { title: `Job ${one.to}` },
    }[one.change]
    r.patch(id, change)
    const after = readRow(r.db.sqlite, id)!
    if (after.anchor_at === before.anchor_at && after.next_run_at === before.next_run_at) return
    met.edited += 1
    const last = r.fires(id).at(-1)?.due_at ?? ''
    since.set(id, last > r.at() ? last : r.at())
  }
  const step = (one: Op) => {
    const id = ids['which' in one ? one.which : 0]!
    if (one.do === 'wait') r.now += one.ms
    else if (one.do === 'back') r.now -= one.ms
    else if (one.do === 'ahead') {
      // The computer starts with a wrong clock, and later gets the right one.
      const right = r.now
      r.now += one.years * 365 * 24 * HOUR
      tick(one.dieAt)
      r.now = right
      tick(0)
      for (const job of ids.map((each) => readRow(r.db.sqlite, each)!))
        if (job.enabled) expect(Date.parse(job.next_run_at!)).toBeLessThan(r.now + 3 * 24 * HOUR)
    } else if (one.do === 'due') {
      r.now = Math.max(r.now, Date.parse(r.job(id).nextRunAt ?? r.at()) + one.late)
      tick(0)
    } else if (one.do === 'tick') tick(one.dieAt)
    else if (one.do === 'twoTicks') {
      // Both have looked before either writes.
      const [first, second] = [due(), due()]
      met.twice += first.length
      for (const [i, own] of first.entries())
        for (const each of one.swap ? [second[i]!, own] : [own, second[i]!]) fire(each)
    } else if (one.do === 'edit') edit(id, one)
    else if (one.do === 'runNow') r.runNow(id)
    else if (one.do === 'stop') {
      const jobId = r.fires(id).findLast((line) => line.outcome === 'started')?.job_id
      if (!jobId || r.count('jobs WHERE id = ? AND is_default = 1', jobId)) return
      try {
        r.stop(jobId)
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
      }
    } else if (one.do === 'turn') {
      const agentId = r.h.pending()[0]?.agent_id
      if (agentId) r.h.finish(r.h.start(agentId), 'Done.', one.ok ? 'completed' : 'failed')
    }
  }
  const check = () => {
    for (const id of ids) {
      const row = readRow(r.db.sqlite, id)!
      const lines = r.fires(id)
      // A run by hand may overtake a time that is due just then.
      const planned = lines.filter((line) => !line.by_hand)
      if (row.enabled) expect(row.next_run_at! > (planned.at(-1)?.due_at ?? '')).toBe(true)
      else if (row.paused_reason !== null) {
        // R5-3d: only failures turn it off here, three of them, and the last says why.
        const failures = lines.filter((line) => line.outcome === 'failed')
        expect(failures.length).toBeGreaterThanOrEqual(3)
        expect(row.paused_reason).toContain(failures.at(-1)!.reason)
      }
      // R5-3a: every run has one row, one message and one turn that the message started.
      const started = lines.flatMap((line) => line.message_id ?? [])
      expect(new Set(started).size).toBe(started.length)
      for (const messageId of started)
        expect(r.count('message_runs WHERE chain_id = ?', messageId)).toBe(1)
      // R5-3c.
      const live = started.filter((messageId) =>
        r.count("message_runs WHERE chain_id = ? AND state IN ('pending', 'active')", messageId),
      )
      const waiting = r.count('room_queue WHERE trigger_id = ?', id)
      expect(live.length + waiting).toBeLessThanOrEqual(1)
      expect(lines.filter((line) => line.outcome === 'waiting').length).toBe(waiting)
      // Since its last edit: a row for each time of the present schedule, and for no other.
      if (!row.enabled) continue
      const isTime = ({ due_at }: { due_at: string }) =>
        iso(nextTime(row, new Date(Date.parse(due_at) - 1))!.getTime()) === due_at
      const recent = lines.filter((line) => line.due_at > since.get(id)!)
      expect(recent.filter((line) => !line.by_hand && !isTime(line))).toEqual([])
      // Run by hand at the very moment it is due: that is this time's row.
      const own = recent.filter((line) => line.due_at < row.next_run_at! && isTime(line))
      if (own.some((line) => line.missed >= 100)) continue
      const rows = own.reduce((sum, line) => sum + (line.missed || 1), 0)
      let times = 0
      for (let next = new Date(since.get(id)!); times <= rows; times += 1) {
        next = nextTime(row, next)!
        if (iso(next.getTime()) >= row.next_run_at!) break
      }
      expect(times).toBe(rows)
    }
    const messages = r.count("messages WHERE author_kind = 'you'")
    expect(messages).toBe(r.count('score_fires WHERE message_id IS NOT NULL'))
  }
  return { step, check, met }
}

test('each time has one row and runs once at most, never late, whatever jumps, dies or runs twice', () => {
  const total = { ran: 0, missed: 0, died: 0, edited: 0, twice: 0, ahead: 0 }
  fc.assert(
    fc.property(
      fc.constantFrom(...STARTS),
      fc.array(op, { minLength: 5, maxLength: 35, size: 'max' }),
      (start, ops) => {
        const r = repeatingWorld(start)
        try {
          const { step, check, met } = player(r)
          for (const one of ops) {
            step(one)
            check()
          }
          for (const key of Object.keys(met) as (keyof typeof met)[]) total[key] += met[key]
        } finally {
          r.close()
        }
      },
    ),
    { numRuns: 80 },
  )
  expect(Math.min(...Object.values(total)), JSON.stringify(total)).toBeGreaterThan(20)
}, 60_000)
