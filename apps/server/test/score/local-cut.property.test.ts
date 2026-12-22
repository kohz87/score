import fc from 'fast-check'
import { afterAll, expect, test } from 'vitest'
import { rmSync } from 'node:fs'
import { cleanUpLocal } from '../../src/runtimes/score/sandbox/local-cleanup.ts'
import { createLocalSandbox } from '../../src/runtimes/score/sandbox/local-run.ts'
import { MadeUpClock } from './docker-made-up.ts'
import { folder } from './files-helpers.ts'
import { LocalRows, localServer, localShell, MadeUpComputer } from './local-made-up.ts'

// R3-14a, R3-14b: cut a local command anywhere, then clean up.

const work = folder('score-local-')
afterAll(() => rmSync(work, { recursive: true, force: true }))

const time = fc.integer({ min: 0, max: 200 })
const plan = fc.record({
  ms: fc.oneof(fc.integer({ min: 0, max: 100 }), fc.constant(Infinity)),
  code: fc.constantFrom(0, 1, 7, 127, 137),
  begins: fc.constantFrom('ok', 'ok', 'ok', 'ok', 'no walls', 'no helper', 'not at all'),
  lingers: fc.constantFrom(0, 3, 40, Infinity),
  deaf: fc.constantFrom(0, 0, 1, 3),
})
const run = fc.record({
  timeoutMs: fc.integer({ min: 1, max: 200 }),
  stopAt: fc.option(time),
  closedAt: fc.option(time),
})
type Run = typeof run extends fc.Arbitrary<infer T> ? T : never

function world(p: ConstructorParameters<typeof MadeUpComputer>[1]) {
  const clock = new MadeUpClock()
  const computer = new MadeUpComputer(clock, { ...p })
  const rows = new LocalRows(computer)
  const unstored: number[] = []
  computer.onBegin = (pid) => {
    if (!rows.open().some((row) => row.process.pid === pid)) unstored.push(pid)
  }
  return { clock, computer, rows, unstored }
}
const openUntil = (clock: MadeUpClock, { closedAt }: Run) => ({
  runIsOpen: () => closedAt === null || clock.time < closedAt,
})

/** A world in which nothing ever begins would show nothing. */
let began = 0
const someBegan = () => {
  expect(began).toBeGreaterThan(30)
  began = 0
}

test('a server that dies anywhere: nothing began without its row, nothing is left, no other process is killed', async () => {
  const cut = fc.oneof(time, fc.constantFrom('before the row' as const, 'after the row' as const))
  const fate = fc.constantFrom(
    'survives',
    'dies with it',
    'number given again',
    'computer restarts',
  )
  await fc.assert(
    fc.asyncProperty(plan, run, cut, fate, async (p, r, at, what) => {
      const { clock, computer, rows, unstored } = world(p)
      const first = localServer(computer, rows, openUntil(clock, r))
      const { made } = first.deps.store
      first.deps.store.made = (row) => {
        if (at === 'before the row') first.die()
        made(row)
        if (at === 'after the row') first.die()
      }
      const sandbox = createLocalSandbox(first.deps)
      void sandbox.run(localShell(work, 'work', { timeoutMs: r.timeoutMs }))
      if (r.stopAt !== null) void clock.after(r.stopAt).then(() => void sandbox.stop('run'))
      await clock.pass(typeof at === 'number' ? at : 300)
      first.die()

      // One that was never let go sees the closed pipe and ends; the others may do what the kernel shouldn't let them.
      for (const pid of [...computer.processes.keys()])
        if (what !== 'survives' || !computer.began.includes(pid)) computer.remove(pid)
      if (what !== 'survives') computer.processes.clear()
      const others: number[] = []
      if (what === 'number given again' || what === 'computer restarts')
        for (const row of rows.rows.values()) others.push(computer.add(row.process.pid))
      if (what === 'computer restarts') {
        computer.boot = 'boot-2'
        // Even with the same start time.
        for (const row of rows.rows.values())
          computer.processes.get(row.process.pid)!.start = row.process.startTime
      }

      const second = localServer(computer, rows)
      const closed = new AbortController()
      await clock.until(cleanUpLocal({ ...second.deps, units: null, signal: closed.signal }))
      await clock.pass(120_000)
      expect(rows.open()).toEqual([])
      const running = [...computer.processes.keys()].filter((pid) => computer.began.includes(pid))
      expect(running.filter((pid) => !others.includes(pid))).toEqual([])
      expect(others.every((pid) => computer.processes.has(pid))).toBe(true)
      expect(computer.wrong).toEqual([])
      expect(unstored).toEqual([])
      began += computer.began.length
    }),
    { numRuns: 150 },
  )
  someBegan()
}, 60_000)

test('a run says only what is true, and in the end nothing of it is left', async () => {
  await fc.assert(
    fc.asyncProperty(plan, run, async (p, r) => {
      const { clock, computer, rows, unstored } = world(p)
      const { deps } = localServer(computer, rows, openUntil(clock, r))
      const sandbox = createLocalSandbox(deps)
      const running = sandbox.run(localShell(work, 'work', { timeoutMs: r.timeoutMs }))
      const stop =
        r.stopAt === null
          ? undefined
          : clock
              .after(r.stopAt)
              .then(() => sandbox.stop('run'))
              .then((outcome) => ({
                outcome,
                left: computer.processes.size,
                began: computer.began.length,
              }))
      const end = await clock.until(running)
      if (end.kind === 'unavailable') expect(computer.began).toEqual([])
      if (end.kind === 'exited') expect(end.code).toBe(p.code)
      const stopped = stop && (await clock.until(stop))
      if (stopped?.outcome === 'stopped') {
        expect(stopped.left).toBe(0)
        expect(computer.began).toHaveLength(stopped.began)
      }
      await clock.pass(120_000)
      expect(rows.open()).toEqual([])
      expect(computer.processes.size).toBe(0)
      expect(computer.wrong).toEqual([])
      expect(unstored).toEqual([])
      began += computer.began.length
    }),
    { numRuns: 200 },
  )
  someBegan()
}, 60_000)

test('units an earlier server left are killed first, and only those; until systemd answers, their agents wait', async () => {
  const { clock, computer, rows } = world({
    ms: Infinity,
    code: 0,
    begins: 'ok',
    lingers: 0,
    deaf: 0,
  })
  const pid = computer.add()
  const process = { pid, startTime: computer.started(pid)! }
  rows.made({ id: 'a', runId: 'run', agentId: 'builder', process })
  let answers = false
  const units = new Set(['old'])
  const killed: string[] = []
  const { deps } = localServer(computer, rows)
  const { blocked, listed } = await clock.until(
    cleanUpLocal({
      ...deps,
      signal: new AbortController().signal,
      units: {
        list: () => Promise.resolve(answers ? [...units] : null),
        kill(unit) {
          killed.push(unit)
          units.delete(unit)
          units.add('made since')
          return Promise.resolve()
        },
      },
    }),
  )
  expect([[...blocked], listed()]).toEqual([['builder'], false])
  answers = true
  await clock.pass(60_000)
  expect(listed()).toBe(true)
  expect(killed).toEqual(['old'])
  expect(rows.open()).toEqual([])
  expect(computer.processes.size).toBe(0)
})
