import type { JobSource } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { endJob } from '../../../src/domain/exchanges/decisions.ts'
import { takeCall } from '../../../src/domain/triggers/queue.ts'
import { skipQueued, startQueued } from '../../../src/domain/work/queue.ts'
import { exchangeHarness } from '../exchange-harness.ts'
import * as old from './old-queue.ts'
import { storeTrigger } from './work-helpers.ts'

// RT.R5-2: the queue that serves every kind of work does with trigger calls exactly what the triggers' own queue did.

type Queue = Pick<typeof old, 'takeCall' | 'startQueued' | 'skipQueued'>
const now: Queue = {
  takeCall: (sqlite, { team, ...call }, at) => takeCall(sqlite, { ...call, roomId: team }, at),
  startQueued,
  skipQueued,
}
type Op =
  | { do: 'call'; trigger: number }
  | { do: 'turn'; ok: boolean }
  | { do: 'end' }
  | { do: 'next' }
  | { do: 'skip'; at: number }
  | { do: 'delete'; trigger: number }
  | { do: 'lead'; is: 'ready' | 'setting_up' | 'nobody' }

const TRIGGERS = [`trg_${'a'.repeat(24)}`, `trg_${'b'.repeat(24)}`, `trg_${'c'.repeat(24)}`]
const TABLES = 'jobs messages message_runs room_queue trigger_calls job_sessions exchanges'.split(
  ' ',
)

function play(queue: Queue, ops: Op[]) {
  const h = exchangeHarness()
  try {
    for (const id of TRIGGERS) storeTrigger(h.db, id, h.tick())
    const gone = new Set<number>()
    let unwanted = 0
    const told: unknown[] = []
    const attempt = (work: () => unknown) => {
      try {
        told.push(work())
      } catch (error) {
        told.push(String(error))
      }
    }
    ops.forEach((op, n) => {
      const at = h.tick()
      const { sqlite } = h.db
      if (op.do === 'call') {
        // The route answers 410 for a deleted trigger before the queue hears of it.
        if (gone.has(op.trigger)) return
        const source: JobSource = {
          ...{ app: 'Portal', ref: `q${n}`, title: 'A question', link: null, missing: [] },
          triggerId: TRIGGERS[op.trigger]!,
        }
        const call = {
          ...{ team: 'team', triggerId: source.triggerId, webhookId: `w${n}`, source },
          ...{ title: `Call ${n}`, opening: `Answer ${n}.` },
        }
        attempt(() => h.db.tx(() => queue.takeCall(sqlite, call, at)))
      } else if (op.do === 'turn') {
        if (h.pending().length)
          attempt(() => h.finish(h.start('lead'), 'Done.', op.ok ? 'completed' : 'failed'))
      } else if (op.do === 'end') {
        const job = sqlite
          .prepare("SELECT id FROM jobs WHERE is_default = 0 AND state != 'closed' LIMIT 1")
          .get() as { id: string } | undefined
        if (job) attempt(() => h.db.tx(() => endJob(sqlite, job.id, at).drafts))
        attempt(() => h.db.tx(() => queue.startQueued(sqlite, 'team', at)))
      } else if (op.do === 'next')
        attempt(() => h.db.tx(() => queue.startQueued(sqlite, 'team', at)))
      else if (op.do === 'skip') {
        const rows = sqlite.prepare('SELECT id FROM room_queue ORDER BY rowid').all()
        const id = rows.length ? String(rows[op.at % rows.length]!.id) : 'q_none'
        attempt(() => h.db.tx(() => queue.skipQueued(sqlite, 'team', id, at)))
      } else if (op.do === 'delete') {
        gone.add(op.trigger)
        unwanted += sqlite
          .prepare('SELECT 1 FROM room_queue WHERE trigger_id = ?')
          .all(TRIGGERS[op.trigger]!).length
        sqlite
          .prepare('UPDATE triggers SET deleted_at = ? WHERE id = ?')
          .run(at, TRIGGERS[op.trigger]!)
      } else {
        sqlite
          .prepare("UPDATE rooms SET lead_agent_id = ? WHERE id = 'team'")
          .run(op.is === 'nobody' ? null : 'lead')
        sqlite
          .prepare("UPDATE agent_lifecycle SET state = ? WHERE agent_id = 'lead'")
          .run(op.is === 'setting_up' ? 'setting_up' : 'ready')
      }
    })
    const rows = TABLES.map((table) => h.db.sqlite.prepare(`SELECT * FROM ${table}`).all())
    return { told: nameless(told), rows: nameless(rows), started: rows[0]!.length - 1, unwanted }
  } finally {
    h.close()
  }
}

/** Every made-up id by the order in which it first turns up. */
function nameless(value: unknown): unknown {
  const seen = new Map<string, string>()
  const text = JSON.stringify(value).replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:job|q)_[0-9a-f]{24}|[0-9a-f]{32,64}/g,
    (id) => seen.get(id) ?? (seen.set(id, `#${seen.size}`), `#${seen.size - 1}`),
  )
  return JSON.parse(text)
}

const trigger = fc.nat({ max: TRIGGERS.length - 1 })
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: fc.constant('call' as const), trigger }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('turn' as const), ok: fc.boolean() }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('end' as const, 'next' as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('skip' as const), at: fc.nat({ max: 9 }) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('delete' as const), trigger }) },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant('lead' as const),
      is: fc.constantFrom('ready' as const, 'setting_up' as const, 'nobody' as const),
    }),
  },
)

test('any order of calls, turns, job ends, skips and deletions leaves the same rows and tells the same events', () => {
  const met = { started: 0, unwanted: 0 }
  fc.assert(
    fc.property(fc.array(op, { minLength: 4, maxLength: 40, size: 'max' }), (ops) => {
      const before = play(old, ops)
      const after = play(now, ops)
      expect(after).toEqual(before)
      met.started += after.started
      met.unwanted += after.unwanted
    }),
    { numRuns: 60 },
  )
  expect(Math.min(met.started, met.unwanted), JSON.stringify(met)).toBeGreaterThan(20)
}, 60_000)
