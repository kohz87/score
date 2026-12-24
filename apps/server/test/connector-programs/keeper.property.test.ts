import fc from 'fast-check'
import { expect, test } from 'vitest'
import { programRow } from '../../src/connector-programs/store.ts'
import { removeMcpServer } from '../../src/domain/mcp-servers/store.ts'
import { GOOD, madeUpPrograms, never, VALUE, type MadeUpProgram } from './made-up-programs.ts'

// NEW R3-11a: in any order of what people, agents, programs and the computer do, only what a person approved starts and is
// called, never two of one connector, and no process is left over.

/** Of a server that was killed while it worked. */
const DEAD = 'This server is dead'
const id = fc.constantFrom('one', 'two', 'three')
const plan: fc.Arbitrary<MadeUpProgram> = fc.record({
  begins: fc.oneof(
    { weight: 12, arbitrary: fc.constant('ok' as const) },
    fc.constantFrom('no walls' as const, 'no helper' as const, 'not at all' as const),
  ),
  greetMs: fc.constantFrom(1, 1, 10, 10, 5_000, Infinity),
  callMs: fc.constantFrom(1, 1, 500, Infinity),
  ms: fc.constantFrom(Infinity, Infinity, Infinity, 5, 2_000),
  polite: fc.boolean(),
})
const step = fc.oneof(
  { weight: 8, arbitrary: fc.record({ do: fc.constantFrom('call', 'call', 'test', 'learn'), id }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant('approve'), id }) },
  {
    weight: 2,
    arbitrary: fc.record({ do: fc.constantFrom('change', 'change', 'replace', 'remove'), id }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('pass'),
      ms: fc.constantFrom(0, 3, 6, 50, 50, 3_000, 9_000, 70_000, 700_000),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constantFrom('crash', 'crash', 'close', 'restart the computer'),
    }),
  },
)

test('only what was approved runs, one of each, and nothing is left over', async () => {
  let calls = 0
  let started = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 5, maxLength: 40 }),
      fc.array(plan, { maxLength: 12 }),
      fc.record({ lingers: fc.constantFrom(0, 20), deaf: fc.constantFrom(0, 0, 1, 4) }),
      async (steps, plans, kernel) => {
        const w = madeUpPrograms({ plans, kernel })
        let at = w.server()
        await w.clock.until(at.programs.cleanUp())
        for (const one of ['one', 'two', 'three']) {
          await w.add(at, one)
          w.approve(at, one)
        }
        let version = 1
        // One that a kill doesn't end at once can outlast Score as well.
        let killed = kernel.deaf > 0
        /** Once Score ended: nothing is left. After a kill something may be, and then its row says so to the next start. */
        const ended = () => {
          const rows = w.db.sqlite.prepare('SELECT pid FROM connector_program_runs').all()
          const left = w.living().filter(({ pid }) => !killed || !rows.some((one) => one['pid'] === pid)) // prettier-ignore
          expect(left).toEqual([])
          if (!killed) expect(rows).toEqual([])
        }
        const waits: Promise<unknown>[] = []
        /** Nobody waits for it now, and what it says may be anything but another error than those of a connector. */
        const goes = (work: Promise<unknown>) =>
          waits.push(
            work.catch((error: Error) => {
              if (error.message !== DEAD && !/^(?:McpError|ProgramRefusal)$/.test(error.name))
                throw error
            }),
          )
        for (const one of steps) {
          const { programs } = at
          const row = 'id' in one ? programRow(w.db.sqlite, one.id) : null
          if (one.do === 'pass' && 'ms' in one) await w.clock.pass(one.ms)
          if (one.do === 'crash' || one.do === 'restart the computer') {
            at.die()
            killed = true
            waits.length = 0
            if (one.do !== 'crash') {
              w.computer.boot = `boot-${(version += 1)}`
              w.computer.processes.clear()
            }
            at = w.server()
            goes(at.programs.cleanUp())
          }
          if (one.do === 'close') {
            await w.clock.until(Promise.all([programs.close(), ...waits.splice(0)]))
            ended()
            at = w.server()
            goes(at.programs.cleanUp())
          }
          if (!('id' in one) || !row) continue
          if (one.do === 'call') goes(programs.call(one.id, { name: 'say', args: {} }, () => programRow(w.db.sqlite, one.id)?.approved === true, never)) // prettier-ignore
          if (one.do === 'test') goes(programs.list(one.id))
          if (one.do === 'learn') goes(programs.learn(one.id))
          if (one.do === 'approve') programs.approve(one.id, row.digest)
          // The program of this computer is another file from now on.
          if (one.do === 'replace') w.disk.code = { ...w.disk.code, hash: `${version += 1}`.padStart(64, '0') } // prettier-ignore
          if (one.do === 'change')
            goes(
              programs.change(one.id, {
                ...{
                  command: 'made-up',
                  args: [one.id, `v${(version += 1)}`],
                  network: 'internet',
                },
                ...{ env: [{ name: 'TOKEN' }], folders: [] },
              }),
            )
          if (one.do === 'remove') {
            w.db.tx((sqlite) => removeMcpServer(sqlite, one.id, new Date().toISOString()))
            goes(programs.removed(one.id))
          }
        }
        await w.clock.until(Promise.all([at.programs.close(), ...waits]))
        ended()
        at = w.server()
        await w.clock.until(at.programs.cleanUp())
        await w.clock.pass(10_000)
        await w.clock.until(at.programs.close())
        expect(w.wrong).toEqual([])
        expect(w.errors).toEqual([])
        expect(w.computer.wrong).toEqual([])
        expect(w.living()).toEqual([])
        expect(w.db.sqlite.prepare('SELECT 1 FROM connector_program_runs').all()).toEqual([])
        calls += w.calls.length
        started += w.boxes.length
      },
    ),
    { numRuns: 400 },
  )
  console.info(`${started} starts, ${calls} calls`)
  // Else it proves nothing.
  expect(calls).toBeGreaterThan(50)
  expect(started).toBeGreaterThan(200)
}, 120_000)

test('nine at once: six run, and the quietest makes room', async () => {
  const w = madeUpPrograms()
  const at = w.server()
  await at.programs.cleanUp()
  const ids = Array.from({ length: 9 }, (_, n) => `c${n}`)
  for (const one of ids) {
    await w.add(at, one)
    w.approve(at, one)
    const say = at.programs.call(one, { name: 'say', args: {} }, () => true, never)
    expect(await w.clock.until(say)).toMatchObject({ kind: 'result' })
    await w.clock.pass(10)
  }
  expect(w.living().map(({ id: one }) => one)).toEqual(ids.slice(3))
  await w.clock.pass(11 * 60_000)
  expect(w.living()).toEqual([])
  expect(w.wrong).toEqual([])
  await w.clock.until(at.programs.close())
})

test('three crashes in ten minutes: it stays off until a person tests it', async () => {
  const w = madeUpPrograms({ plans: Array.from({ length: 4 }, () => ({ ...GOOD, greetMs: Infinity, ms: 5 })) }) // prettier-ignore
  const at = w.server()
  await at.programs.cleanUp()
  await w.add(at, 'one')
  w.approve(at, 'one')
  for (let n = 0; n < 6; n += 1)
    await expect(w.clock.until(at.programs.learn('one'))).rejects.toThrow('ended before')
  expect(w.boxes).toHaveLength(3)
  expect(at.programs.view(w.db.sqlite, 'one')).toMatchObject({
    problem: expect.stringContaining('Press Test') as string,
  })
  await expect(w.clock.until(at.programs.list('one'))).rejects.toThrow('ended before')
  await w.clock.until(at.programs.list('one'))
  expect(at.programs.view(w.db.sqlite, 'one')).toMatchObject({ running: true, problem: null })
  await w.clock.until(at.programs.close())
})

test('beside what an earlier start left, nothing starts: not before Score looked, and not while it is there', async () => {
  const w = madeUpPrograms({ kernel: { deaf: 0 } })
  const first = w.server()
  await first.programs.cleanUp()
  await w.add(first, 'one')
  w.approve(first, 'one')
  await w.clock.until(first.programs.list('one'))
  first.die()
  // It doesn't end at a kill.
  w.computer.plan.deaf = 1000
  const next = w.server()
  await expect(next.programs.list('one')).rejects.toThrow('still looking')
  await w.clock.until(next.programs.cleanUp())
  await expect(w.clock.until(next.programs.list('one'))).rejects.toThrow('may still be running')
  expect(w.boxes).toHaveLength(1)
  w.computer.plan.deaf = 0
  await w.clock.pass(10 * 60_000)
  await w.clock.until(next.programs.list('one'))
  expect(w.boxes).toHaveLength(2)
  expect(w.wrong).toEqual([])
  await w.clock.until(next.programs.close())
})

test('a value is in no answer, no command and nothing that is shown', async () => {
  const says = `the value is ${VALUE}, or ${JSON.stringify(VALUE)}`
  const w = madeUpPrograms({ plans: [{ ...GOOD, says }] })
  const at = w.server()
  await at.programs.cleanUp()
  await w.add(at, 'one', { args: ['one', 'v1'] })
  w.approve(at, 'one')
  await w.clock.until(at.programs.list('one'))
  const said = await w.clock.until(at.programs.call('one', { name: 'say', args: {} }, () => true, never)) // prettier-ignore
  expect(said.hidden).toContain(VALUE)
  const view = at.programs.view(w.db.sqlite, 'one')!
  expect(view).toMatchObject({ env: ['TOKEN'], said: 'ready with [redacted]' })
  expect(JSON.stringify(view)).not.toContain(VALUE)
  const rows = JSON.stringify(w.db.sqlite.prepare('SELECT * FROM connector_programs').all())
  expect(rows).not.toContain(VALUE)
  expect(w.wrong).toEqual([])
  await w.clock.until(at.programs.close())
})
