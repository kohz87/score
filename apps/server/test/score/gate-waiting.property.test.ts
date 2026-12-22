import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { requestRunApproval } from '../../src/domain/approval-runs.ts'
import { AT, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { DANGEROUS, gateOn, openRun, tick } from './gate-helpers.ts'

// What the gate does to the approvals while a call waits: with errors of the database, and to rows of others.

engineSuite()

const statusOf = (db: ScoreDb, id: string) =>
  rows(db, 'SELECT status FROM approvals WHERE id = ?', id)[0]!['status']

/** A gate whose reads and writes can fail, counted from the moment `failAt` is called. */
function shaky() {
  const made = copyOf()
  const state = { count: 0, fail: new Set<number>(), failed: 0 }
  const step = () => {
    state.count += 1
    if (!state.fail.has(state.count)) return
    state.failed += 1
    throw new Error('The database is busy')
  }
  const db = new Proxy(made.db, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name, target)
      if (typeof value !== 'function') return value
      return (...args: unknown[]): unknown => {
        if (name === 'read') step()
        return Reflect.apply(value, target, args)
      }
    },
  })
  const ingest = {
    onCommitted: made.ingest.onCommitted.bind(made.ingest),
    submit: async (...args: Parameters<typeof made.ingest.submit>) => {
      step()
      return made.ingest.submit(...args)
    },
  }
  const failAt = (...at: number[]) => {
    state.count = 0
    state.fail = new Set(at)
  }
  return { world: gateOn(made, { db, ingest }), failAt, state }
}

test('an error while a call waits leaves no card that nobody listens to, and the run goes on (R3-7h)', async () => {
  const seen = { failed: 0, twice: 0, ran: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 8 }),
      fc.boolean(),
      fc.constantFrom('once', 'session', 'deny', 'wake', 'late'),
      async (at, twice, then) => {
        const { world, failAt, state } = shaky()
        const asked = world.shell(openRun(world.db, 'r'), DANGEROUS)
        await tick()
        const id = String(world.cards()[0]!['id'])
        failAt(at, ...(twice ? [at + 1] : []))
        if (then === 'late') world.clock.step()
        else if (then === 'wake') for (let i = 0; i < 4; i += 1) await world.falseWake(id)
        else await world.answer(then)
        const answer = await Promise.race([asked, tick().then(() => null)])
        // Only when nothing failed can it still wait.
        if (!answer) {
          expect(state.failed).toBe(0)
          return
        }
        expect(statusOf(world.db, id)).not.toBe('pending')
        expect(rows(world.db, 'SELECT status FROM runs')).toEqual([{ status: 'running' }])
        expect(await world.answer('once')).toBe(false)
        const ran = answer.do === 'run' ? 1 : 0
        expect([world.started.length, world.toolRows().length]).toEqual([ran, ran])
        if (state.failed > 0) expect(answer.do).toBe('refused')
        seen.failed += Number(state.failed > 0)
        seen.twice += Number(state.failed > 1)
        seen.ran += ran
      },
    ),
    { numRuns: 120 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5)
}, 60_000)

test('the hour of one card ends that card only: a Hermes approval is left to its own sweep', async () => {
  const world = gateOn()
  const asked = world.shell(openRun(world.db, 'r'), DANGEROUS)
  await tick()
  world.db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES ('h', 'lead', 'score', 'running', ?, ?)`,
    )
    .run(AT, AT)
  await world.ingest.submit({
    source: 'test',
    identity: 'hermes',
    apply: ({ sqlite, now }) =>
      requestRunApproval(
        sqlite,
        {
          ...{ id: 'hermes', profile: 'lead', runId: 'h', requestId: 'q', command: 'x' },
          ...{ description: 'x', choices: ['once', 'deny'], expiresAt: AT },
        },
        now,
      ),
  })
  expect(world.clock.step()).toBe(true)
  expect(await asked).toMatchObject({ do: 'refused' })
  expect(world.cards().map((card) => card['status'])).toEqual(['expired'])
  expect(statusOf(world.db, 'hermes')).toBe('pending')
})
