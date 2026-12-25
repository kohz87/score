import fc from 'fast-check'
import { expect, test } from 'vitest'
import { migrate } from '../../src/db/migrate.ts'
import { putTell, TELLS_MOST } from '../../src/telegram/tells.ts'
import { insertRow, migrationDir, open } from '../db-helpers.ts'

// Decision 231: at most 10 in any hour and 30 in any day, all agents together, and one line that says so.

const HOUR = 60 * 60_000
const T0 = Date.UTC(2026, 11, 25, 8)
const iso = (at: number) => new Date(at).toISOString()

test('however they come, no hour has more than ten and no day more than thirty', () => {
  const db = open()
  migrate(db, migrationDir)
  const { sqlite } = db
  const steps = fc.array(
    fc.record({
      agent: fc.constantFrom('lead', 'builder', 'reviewer'),
      wait: fc.oneof(
        { weight: 6, arbitrary: fc.integer({ min: 0, max: 60_000 }) },
        { weight: 3, arbitrary: fc.integer({ min: 0, max: HOUR + 5 }) },
        { weight: 1, arbitrary: fc.integer({ min: 0, max: 13 * HOUR }) },
      ),
      unlink: fc.nat(30).map((n) => n === 0),
    }),
    { minLength: 20, maxLength: 120 },
  )
  fc.assert(
    fc.property(steps, (all) => {
      sqlite.exec('DELETE FROM telegram_bot; DELETE FROM telegram_tells')
      const link = (at: string) =>
        insertRow(sqlite, 'telegram_bot', {
          ...{ one: 1, key_sealed: 'x', bot_id: 1, username: 'b', name: 'B', send_since: at },
          ...{ user_id: 7, user_name: 'Sam', linked_at: at },
        })
      link(iso(T0))
      let now = T0
      const went: number[] = []
      const within = (ms: number) => went.filter((at) => at > now - ms).length
      let lines = 0
      let unlinked = false
      for (const [n, { agent, wait, unlink }] of all.entries()) {
        now += wait
        if (unlink) {
          // A new link is no new count.
          sqlite.exec('DELETE FROM telegram_bot')
          link(iso(now))
          unlinked = true
        }
        const put = db.tx((tx) =>
          putTell(
            tx,
            {
              ...{ agentId: agent, turnId: `t${n}`, roomId: 'r', jobId: 'j', messageId: `m${n}` },
              ...{ text: `Words ${n}`, files: [], outside: false },
            },
            iso(now),
          ),
        )
        const full = within(HOUR) >= TELLS_MOST.hour || within(24 * HOUR) >= TELLS_MOST.day
        expect(put.put).toBe(full ? 'full' : 'new')
        if (put.put === 'new') went.push(now)
        else lines += 1
        expect(within(HOUR)).toBeLessThanOrEqual(10)
        expect(within(24 * HOUR)).toBeLessThanOrEqual(30)
      }
      const said = sqlite
        .prepare("SELECT created_at AS at, origin FROM telegram_outbox WHERE origin LIKE 'tells-full:%'")
        .all()
        .map((row) => ({ at: Date.parse(String(row['at'])), day: /:day:/.test(String(row['origin'])) })) // prettier-ignore
      if (!unlinked) expect(said.length > 0).toBe(lines > 0)
      for (const day of [true, false]) {
        const times = said.filter((one) => one.day === day).map(({ at }) => at)
        for (const [i, at] of times.entries())
          if (i > 0) expect(at - times[i - 1]!).toBeGreaterThanOrEqual(day ? 24 * HOUR : HOUR)
      }
    }),
    { numRuns: 150, endOnFailure: true },
  )
})
