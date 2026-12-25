import fc from 'fast-check'
import { expect, test } from 'vitest'
import { migrate } from '../../src/db/migrate.ts'
import type { Fault } from '../../src/fake/telegram.ts'
import { TelegramError } from '../../src/telegram/api.ts'
import { putOutbox } from '../../src/telegram/outbox.ts'
import { beginTell, putTell, setAgentsWrite, showTells } from '../../src/telegram/tells.ts'
import { migrationDir, open } from '../db-helpers.ts'
import { World } from '../telegram/world.ts'

// Decision 231: what an agent writes to the person goes to the linked person alone and at most once, wherever the process ends
// and whatever Telegram answers, and Score never claims more than is known.

const ME = { id: 4711, name: 'Sam' }
const NEXT = { id: 4712, name: 'Kim' }
const FAULTS: Fault[] = [
  ...(['refused', 'lost'] as const),
  { status: 500 },
  { status: 502 },
  { status: 200, body: { ok: 'maybe' } },
  { status: 429, body: { ok: false, parameters: { retry_after: 7 } } },
  { status: 429 },
  { status: 404 },
  { status: 400 },
]
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('tell' as const), files: fc.nat(2) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('killed' as const), after: fc.nat(8) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('crash' as const) }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant('fault' as const), skip: fc.nat(3), fault: fc.constantFrom(...FAULTS) }) },
  { weight: 6, arbitrary: fc.record({ do: fc.constant('tend' as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('later' as const), ms: fc.constantFrom(3000, 30_000, 2 * 3_600_000) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constantFrom('pauseAgent' as const, 'pauseAll' as const, 'off' as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('relink' as const) }) },
) // prettier-ignore

test('at most once, to the linked person only, and its state is true', async () => {
  const seen = { sent: 0, ended: 0, unknown: 0 }
  const db = open()
  migrate(db, migrationDir)
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 25 }), async (steps) => {
      db.sqlite.exec('DELETE FROM telegram_tells; DELETE FROM agent_pauses')
      const world = new World(db)
      await world.link(ME)
      let person = ME.id
      const faults: { skip: number; fault: Fault }[] = []
      world.telegram.before = ({ method }) => {
        if (!/^send/.test(method) || faults.length === 0) return undefined
        if ((faults[0]!.skip -= 1) >= 0) return undefined
        return faults.shift()!.fault
      }
      const tells = new Map<string, { text: string; person: number }>()
      const quiet = async (work: () => Promise<unknown>) => {
        try {
          await work()
        } catch (error) {
          if (!(error instanceof TelegramError)) throw error
        }
      }
      for (const [n, one] of steps.entries()) {
        switch (one.do) {
          case 'tell': {
            const text = `Words-${n}.`
            const files = Array.from({ length: one.files }, (_, i) => `f${n}-${i}.md`)
            const tell = { agentId: 'helper', turnId: `t${n}`, roomId: 'room-1', jobId: 'job-1' }
            const put = db.tx((tx) =>
              putTell(
                tx,
                { ...tell, messageId: `m${n}`, text, files, outside: false },
                world.iso(),
              ),
            )
            if (put.put === 'new') tells.set(put.id, { text, person })
            break
          }
          case 'killed':
            await quiet(() => world.killedIn(one.after, () => world.service.tend()))
            break
          case 'crash':
            await world.crash()
            break
          case 'fault':
            faults.push({ ...one })
            break
          case 'tend':
            await quiet(() => world.service.tend())
            world.now += 1000
            break
          case 'later':
            world.now += one.ms
            break
          case 'pauseAgent':
            db.sqlite
              .prepare(
                "INSERT OR IGNORE INTO agent_pauses (agent_id, paused_at) VALUES ('helper', ?)",
              )
              .run(world.iso())
            break
          case 'pauseAll':
            db.sqlite.prepare('UPDATE team_state SET paused_at = ?').run(world.iso())
            break
          case 'off':
            db.tx((tx) => setAgentsWrite(tx, false))
            break
          case 'relink': {
            world.unlink()
            const next = person === ME.id ? NEXT : ME
            faults.length = 0
            await world.link(next)
            person = next.id
          }
        }
      }
      faults.length = 0
      await world.settle()
      await world.service.tend()
      const states = new Map(
        db.sqlite
          .prepare('SELECT id, state FROM telegram_tells')
          .all()
          .map((row) => [String(row['id']), String(row['state'])]),
      )
      for (const [id, { text, person: whose }] of tells) {
        const there = world.telegram.sent.filter((sent) => sent.text.includes(text))
        const state = states.get(id)!
        expect(there.length, `${text} ${state}`).toBeLessThanOrEqual(1)
        for (const { chat } of there) expect(chat).toBe(whose)
        if (state === 'sent') expect(there, text).toHaveLength(1)
        if (state === 'ended') expect(there, text).toHaveLength(0)
        expect(state).not.toBe('waits')
        seen[state as keyof typeof seen] += 1
      }
      expect(db.sqlite.prepare('SELECT 1 FROM telegram_tells WHERE shown != state').all()).toEqual(
        [],
      )
    }),
    { numRuns: 120 },
  )
  // The stories get everywhere.
  for (const [state, times] of Object.entries(seen)) expect(times, state).toBeGreaterThan(5)
})

/** A world where the helper has just written "Done" to the person. */
async function doneWaits() {
  const db = open()
  migrate(db, migrationDir)
  const world = new World(db)
  await world.link(ME)
  const put = db.tx((tx) => {
    tx.prepare(
      `INSERT INTO messages (id, room_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at, job_id)
       VALUES ('m1', 'room-1', 'agent', 'helper', '[]', '[{"kind":"text","text":"Done","toTelegram":"waits"}]', '[]', 0, ?1, ?1, 'job-1')`,
    ).run(world.iso())
    return putTell(
      tx,
      {
        ...{ agentId: 'helper', turnId: 't', roomId: 'room-1', jobId: 'job-1', messageId: 'm1' },
        ...{ text: 'Done', files: [], outside: false },
      },
      world.iso(),
    )
  })
  expect(put.put).toBe('new')
  const parts = () =>
    JSON.parse(
      String(db.sqlite.prepare("SELECT parts FROM messages WHERE id = 'm1'").get()!['parts']),
    ) as unknown
  const done = () => world.telegram.sent.filter(({ text }) => text.includes('Done'))
  return { db, world, parts, done }
}

test('one that Telegram never answered for is not sent again, and its message in Score says so', async () => {
  const { db, world, parts, done } = await doneWaits()
  world.telegram.before = ({ method }) => (method === 'sendMessage' ? 'lost' : undefined)
  world.now += 2000
  await world.service.tend()
  world.telegram.before = () => undefined
  await world.settle()
  // In a running server the loop that sends wakes the one that shows it.
  await world.service.tend()
  expect(done()).toHaveLength(1)
  expect(parts()).toEqual([{ kind: 'text', text: 'Done', toTelegram: 'unknown' }])
  expect(db.tx((tx) => showTells(tx, world.iso()))).toEqual([])
})

test('what was begun when the process ended is not sent again, and holds up nothing behind it', async () => {
  const { db, world, parts, done } = await doneWaits()
  // What the process leaves behind that ended while it asked Telegram.
  const row = db.sqlite.prepare('SELECT n FROM telegram_outbox WHERE tell_id IS NOT NULL').get()!
  expect(db.tx((tx) => beginTell(tx, Number(row['n']), world.iso()))).toBe(true)
  // The database takes no second beginning, whoever asks.
  expect(() => db.tx((tx) => beginTell(tx, Number(row['n']), world.iso()))).toThrow(/begun before/)
  db.tx((tx) =>
    putOutbox(tx, { origin: 'next', body: { kind: 'text', text: 'Next' } }, world.iso()),
  )
  world.now += 2000
  await world.settle()
  await world.service.tend()
  expect(done()).toEqual([])
  expect(world.telegram.sent.some(({ text }) => text === 'Next')).toBe(true)
  expect(parts()).toEqual([{ kind: 'text', text: 'Done', toTelegram: 'unknown' }])
})

test('one that comes more than an hour late says so, a younger one doesn’t', async () => {
  const db = open()
  migrate(db, migrationDir)
  for (const [minutes, line] of [
    [59, null],
    [61, 'Late: this was written more than an hour ago.'],
    [200, 'Late: this was written more than 3 hours ago.'],
  ] as const) {
    db.sqlite.exec('DELETE FROM telegram_tells')
    const world = new World(db)
    await world.link(ME)
    const tell = { agentId: 'helper', turnId: 't', roomId: 'room-1', jobId: 'job-1' }
    db.tx((tx) =>
      putTell(
        tx,
        { ...tell, messageId: 'm', text: 'Done', files: [], outside: false },
        world.iso(),
      ),
    )
    world.now += minutes * 60_000
    await world.settle()
    const { text } = world.telegram.sent.at(-1)!
    expect(text).toBe(['helper in #one:', 'Done', ...(line ? [line] : [])].join('\n\n'))
  }
})
