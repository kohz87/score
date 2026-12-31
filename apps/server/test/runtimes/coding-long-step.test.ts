import { ChatRunningResponseSchema, type LongWork, type RunningItem } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { migrate } from '../../src/db/index.ts'
import { WorkState } from '../../src/runtimes/coding/long-work/work-state.ts'
import { readWork, SAVE_EVERY_MS, WorkKeeper } from '../../src/runtimes/coding/long-work/work-store.ts' // prettier-ignore
import { migrationDir, open } from '../db-helpers.ts'
import { allEnded, begin, nothingLeft, until, untilAsked, answer, cards, stop } from './coding-long-helpers.ts' // prettier-ignore
import {
  beforeEachHarness,
  db as score,
  request,
  roomId,
  runs,
  say,
} from './coding-units-runtime-helpers.ts'

// What each sub-agent of a long turn does now, and which of them waits for the person's yes.

beforeEach(beforeEachHarness)
afterEach(async () => {
  vi.useRealTimers()
  await nothingLeft()
})

const AT = '2026-01-01T00:00:00.000Z'
const started = (id: string) => ({
  ...{ type: 'system', subtype: 'task_started', task_id: id, description: `do ${id}` },
  task_type: 'local_agent',
})
const does = (id: string, description: string, calls = 1) => ({
  ...{ type: 'system', subtype: 'task_progress', task_id: id, description },
  usage: { total_tokens: 10, tool_uses: calls },
})
const items = async (): Promise<RunningItem[]> => {
  const answer = await request('GET', `/api/coding-agents/at-work?roomId=${roomId}`)
  return ChatRunningResponseSchema.parse(answer.json()).running.items
}

test('only the own agent that the program named waits for a yes, and only while it does', async () => {
  await begin()
  await say('@coder [long:own-agents]')
  await untilAsked()
  await vi.waitFor(async () =>
    expect(await items()).toMatchObject([{ id: 'own1', state: 'running', step: null, asks: true }]),
  )
  await answer(cards()[0]!.id, 'once')
  // Now the turn itself asks, for the very same: that is nothing of its own agent.
  await until(() => expect(cards()).toHaveLength(2))
  await vi.waitFor(async () => {
    const [own] = await items()
    expect(own).toMatchObject({ id: 'own1', state: 'running' })
    expect(own).not.toHaveProperty('asks')
  })
  await answer(cards()[1]!.id, 'deny')
  await allEnded()
})

/** Of the first own agent, each time that something is written down: whether it runs, and whether it waits. */
function writtenDown(): () => string[] {
  score.sqlite.exec(`CREATE TEMP TABLE written (state TEXT);
    CREATE TEMP TRIGGER writes AFTER UPDATE ON main.coding_work BEGIN INSERT INTO written VALUES (new.state); END`)
  return () => {
    const rows = score.sqlite.prepare('SELECT state FROM temp.written ORDER BY rowid').all()
    return rows.flatMap((row) => {
      const { agents } = JSON.parse(String(row['state'])) as LongWork
      return agents.slice(0, 1).map(({ state, asks }) => `${state}${asks ? ' asks' : ''}`)
    })
  }
}

test('a no ends the waiting of the own agent that asked, and it runs on', async () => {
  await begin()
  const written = writtenDown()
  await say('@coder [long:own-agents]')
  await untilAsked()
  await vi.waitFor(async () => expect((await items())[0]).toMatchObject({ asks: true }))
  await answer(cards()[0]!.id, 'deny')
  await until(() => expect(cards()).toHaveLength(2))
  expect(cards()[0]).toMatchObject({ status: 'denied' })
  await vi.waitFor(async () => {
    const [own] = await items()
    expect(own).toMatchObject({ id: 'own1', state: 'running' })
    expect(own).not.toHaveProperty('asks')
  })
  await answer(cards()[1]!.id, 'deny')
  await allEnded()
  expect(written().slice(written().lastIndexOf('running asks') + 1)).toContain('running')
})

test('Stop while an own agent waits: at once it waits no more, and then it is stopped', async () => {
  await begin()
  const written = writtenDown()
  await say('@coder [long:own-agents]')
  await untilAsked()
  await vi.waitFor(async () => expect((await items())[0]).toMatchObject({ asks: true }))
  await stop()
  await allEnded()
  const after = written().slice(written().lastIndexOf('running asks') + 1)
  expect(after[0]).toBe('running')
  expect(after.at(-1)).toBe('stopped')
  expect(cards()[0]!.status).not.toBe('pending')
  expect(readWork(score.sqlite, runs()[0]!.id)?.agents).toMatchObject([{ id: 'own1', state: 'stopped' }]) // prettier-ignore
  expect(JSON.stringify(await items())).not.toContain('asks')
})

test('a card that stays after its time holds nobody: its own agent goes on', async () => {
  await begin({ askTimes: { waitMs: 150 } })
  await say('@coder [long:own-agents]')
  await untilAsked()
  await vi.waitFor(async () => expect((await items())[0]).toMatchObject({ asks: true }))
  await vi.waitFor(async () => expect((await items())[0]).not.toHaveProperty('asks'))
  expect(cards()[0]).toMatchObject({ status: 'pending' })
  await stop().catch(() => undefined)
  await allEnded()
})

test('however many questions one has open, it waits as long as one of them does, and no other one does', () => {
  const moves = fc.array(fc.tuple(fc.constantFrom('a', 'b', 'gone'), fc.boolean()))
  fc.assert(
    fc.property(moves, (all) => {
      const work = new WorkState('run')
      for (const id of ['a', 'b']) work.record(started(id), AT)
      const open = { a: 0, b: 0, gone: 0 }
      const said = () => work.value(AT).agents.map(({ id, asks }) => [id, asks === true])
      for (const [id, waits] of all) {
        if (!waits && open[id] === 0) continue
        open[id] += waits ? 1 : -1
        const before = said()
        const changed = work.asks(id, waits)
        expect(said()).toEqual([['a', open.a > 0], ['b', open.b > 0]]) // prettier-ignore
        expect(changed).toBe(JSON.stringify(before) !== JSON.stringify(said()))
      }
      work.asks('a', true)
      work.end(AT)
      expect(said().flat()).not.toContain(true)
    }),
  )
})

function keeping() {
  const db = open()
  migrate(db, migrationDir)
  const sqlite: DatabaseSync = db.sqlite
  sqlite.exec('PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON')
  sqlite.exec(
    `INSERT INTO runs (id, profile, status, origin, started_at, updated_at) VALUES ('run', 'coder', 'running', 'score', '${AT}', '${AT}')`,
  )
  const told: number[] = []
  const keeper = new WorkKeeper('run', {
    submit: (apply) => {
      const drafts = apply(sqlite, new Date().toISOString())
      told.push(...drafts.filter(({ type }) => type === 'long-work.changed').map(() => Date.now()))
      return Promise.resolve()
    },
  })
  return { sqlite, told, keeper }
}

test('a busy sub-agent tells every open page at most once in two seconds, and its newest step is reached', () => {
  vi.useFakeTimers()
  const { sqlite, told, keeper } = keeping()
  const waits = fc.array(fc.nat(900), { minLength: 1, maxLength: 60 })
  keeper.record(started('a'))
  let n = 0
  fc.assert(
    fc.property(waits, (all) => {
      vi.advanceTimersByTime(SAVE_EVERY_MS)
      told.length = 0
      for (const wait of all) {
        keeper.record(does('a', `Reading ${++n}.md`, n))
        vi.advanceTimersByTime(wait)
      }
      vi.advanceTimersByTime(SAVE_EVERY_MS)
      for (const [at, time] of told.entries())
        if (at > 0) expect(time - told[at - 1]!).toBeGreaterThanOrEqual(SAVE_EVERY_MS)
      expect(readWork(sqlite, 'run')?.agents[0]?.doing).toBe(`Reading ${n}.md`)
    }),
    { numRuns: 40 },
  )
  keeper.end()
})

test('that one begins or ends to wait is told at once; its steps still come at most once in two seconds', () => {
  vi.useFakeTimers()
  const { sqlite, told, keeper } = keeping()
  const moves = fc.array(fc.tuple(fc.constantFrom('step', 'step', 'waits'), fc.nat(900)), { minLength: 1, maxLength: 60 }) // prettier-ignore
  keeper.record(started('a'))
  let [n, waits] = [0, false]
  fc.assert(
    fc.property(moves, (all) => {
      vi.advanceTimersByTime(SAVE_EVERY_MS)
      told.length = 0
      const turns = new Set<number>()
      for (const [what, wait] of all) {
        // Nothing else happens in the same moment.
        vi.advanceTimersByTime(1)
        if (what === 'step') keeper.record(does('a', `Reading ${++n}.md`, n))
        else {
          keeper.asks('a', (waits = !waits))
          turns.add(Date.now())
          expect(told.at(-1)).toBe(Date.now())
          // The newest step goes with it.
          const [own] = readWork(sqlite, 'run')!.agents
          expect([own!.asks === true, own!.doing]).toEqual([waits, n === 0 ? null : `Reading ${n}.md`]) // prettier-ignore
        }
        vi.advanceTimersByTime(wait)
      }
      vi.advanceTimersByTime(SAVE_EVERY_MS)
      for (const [at, time] of told.entries())
        if (at > 0 && !turns.has(time))
          expect(time - told[at - 1]!).toBeGreaterThanOrEqual(SAVE_EVERY_MS)
    }),
    { numRuns: 40 },
  )
  keeper.end()
})

test('a step is hidden and cut as its line in the window “Open”', () => {
  const secret = `sk-ant-api03-${'a1B2'.repeat(20)}`
  const hidden = `${secret.slice(0, 20)}\x1b[31m${secret.slice(20)}`
  const work = new WorkState('run')
  work.record(started('a'), AT)
  for (const words of [
    `Running curl -H ${hidden}\n x`,
    `Reading ${'long/'.repeat(300)}${hidden}`,
  ]) {
    work.record(does('a', words), AT)
    const { doing } = work.value(AT).agents[0]!
    expect(doing!.length).toBeLessThanOrEqual(500)
    expect(doing).not.toContain('a1B2')
    expect(doing).not.toContain('\x1b')
    expect(work.agentOutput('a')!.text.split('\n').at(-1)).toBe(doing)
  }
})

test('after a crash nobody waits any more', () => {
  const { sqlite, keeper } = keeping()
  keeper.record(started('a'))
  keeper.asks('a', true)
  expect(readWork(sqlite, 'run')?.agents[0]).toMatchObject({ state: 'running', asks: true })
  sqlite.exec("UPDATE runs SET status = 'failed'")
  expect(readWork(sqlite, 'run')?.agents[0]).toMatchObject({ state: 'stopped', doing: null })
  expect(readWork(sqlite, 'run')?.agents[0]?.asks).toBeUndefined()
  keeper.end()
})
