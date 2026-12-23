import fc from 'fast-check'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { DeskError, type DeskPaths } from '../../src/desks/types.ts'
import { GOOD, madeUpWorld, realSocket, shortFolder, type BoxPlan } from './made-up.ts'

// R6-3b, R6-3c, R6-3d: random orders of everything that can happen to desks, crashes of Score included.

let socket: Awaited<ReturnType<typeof realSocket>>
beforeAll(async () => void (socket = await realSocket(shortFolder())))
afterAll(() => socket.close())

const DESKS = ['lead', 'builder', 'reviewer', 'designer', 'shared']
const desk = fc.constantFrom(...DESKS)
const good = fc.constant(GOOD)
const plan: fc.Arbitrary<BoxPlan> = fc.oneof(
  good,
  good,
  fc.record({
    begins: fc.constantFrom('ok', 'ok', 'ok', 'no walls', 'no helper', 'not at all'),
    readyMs: fc.constantFrom(0, 100, Infinity),
    ms: fc.constantFrom(50, 5000, 400_000, Infinity),
    code: fc.constantFrom(10, 11, 12, 13, 137),
    quietMs: fc.constantFrom(0, 300, 20_000, Infinity),
  }),
)
const step = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: fc.constant('open'), desk, givesUp: fc.option(fc.nat(30_000)) }) }, // prettier-ignore
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('stop', 'stop', 'stop', 'crash', 'used', 'in use', 'try again', 'forget'), desk }) }, // prettier-ignore
  { weight: 4, arbitrary: fc.record({ do: fc.constant('pass'), ms: fc.constantFrom(0, 1, 30, 200, 6000, 25_000, 400_000, 1_000_000) }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: fc.constant('Score dies'), fate: fc.constantFrom('survives', 'dies with it', 'number given again') }) }, // prettier-ignore
)
type Step = {
  do: string
  desk?: string
  givesUp?: number | null
  ms?: number
  fate?: string
}

/** A world in which nothing happens would show nothing. */
const seen = { began: 0, gone: 0, unconfirmed: 0, waited: 0, idle: 0, restarts: 0 }

test('never more than three, never two of one desk, nothing without its row, nothing left, and gone is true', async () => {
  const kernel = fc.record({
    lingers: fc.constantFrom(0, 3, 40, Infinity),
    deaf: fc.constantFrom(0, 0, 1, 2, 3),
  })
  await fc.assert(
    fc.asyncProperty(
      fc.array(plan, { maxLength: 12 }),
      kernel,
      fc.array(step, { minLength: 3, maxLength: 25 }),
      async (plans, k, steps) => {
        const world = madeUpWorld(socket.path, [...plans], k)
        const { clock, computer, started, running, rows } = world
        const strangers: number[] = []
        const wrong = world.wrong
        let server = world.server()
        await clock.until(server.desks.cleanUp())

        const openOne = (id: string, givesUp: number | null | undefined) => {
          const { desks } = server
          const abort = new AbortController()
          if (typeof givesUp === 'number') void clock.after(givesUp).then(() => abort.abort())
          desks.open(id, abort.signal).then(
            (paths: DeskPaths) => {
              if (!paths.folder.endsWith(`/${id}/sockets`)) wrong.push('another desk’s sockets')
            },
            (error: unknown) => {
              if (!(error instanceof DeskError)) wrong.push(String(error))
            },
          )
          if (desks.state(id).reason?.startsWith('Three screens')) seen.waited += 1
        }
        const stopOne = (id: string) => {
          const before = started.filter((box) => box.desk === id)
          void server.desks.stop(id).then((outcome) => {
            seen[outcome] += 1
            if (outcome === 'gone' && before.some(world.lives))
              wrong.push('gone was said too early')
          })
        }

        for (const one of steps as Step[]) {
          const id = one.desk!
          if (one.do === 'open') openOne(id, one.givesUp)
          else if (one.do === 'stop') stopOne(id)
          else if (one.do === 'used') server.desks.used(id)
          else if (one.do === 'try again') server.desks.tryAgain(id)
          else if (one.do === 'forget')
            void server.desks.forget(id).then(
              () => running().some((box) => box.desk === id) && wrong.push('forgot a running one'),
              () => undefined,
            )
          else if (one.do === 'in use') {
            if (!world.inUse.delete(id)) world.inUse.add(id)
          } else if (one.do === 'crash')
            running()
              .find((box) => box.desk === id)
              ?.end(12)
          else if (one.do === 'pass') {
            const before = running().length
            await clock.pass(one.ms!)
            if (one.ms! > 900_000 && running().length < before) seen.idle += 1
            for (const box of running())
              if (
                server.desks.state(box.desk).state === 'off' &&
                !server.desks.state(box.desk).reason
              )
                // prettier-ignore
                wrong.push('off was said of a running one')
          } else {
            seen.restarts += 1
            server.die()
            const alive = [...computer.processes.keys()].filter((pid) => !strangers.includes(pid))
            for (const pid of alive)
              if (one.fate !== 'survives' || !computer.began.includes(pid)) computer.remove(pid)
            for (const pid of alive) if (one.fate !== 'survives') computer.processes.delete(pid)
            if (one.fate === 'number given again')
              for (const row of rows.open()) strangers.push(computer.add(row.process.pid))
            server = world.server()
            await clock.until(server.desks.cleanUp())
          }
        }

        world.inUse.clear()
        // Longer than all waiting desks need one after another.
        await clock.pass(3 * 60 * 60_000)
        seen.began += computer.began.length
        expect(wrong).toEqual([])
        expect(computer.wrong).toEqual([])
        expect(rows.open()).toEqual([])
        expect([...computer.processes.keys()].sort()).toEqual([...strangers].sort())
        expect([...world.listening]).toEqual([])
        for (const id of DESKS)
          expect(['off', 'unavailable']).toContain(server.desks.state(id).state)
      },
    ),
    { numRuns: 120 },
  )
  console.info(seen)
  // `unconfirmed` is rare here; desks.test.ts has one for certain.
  const { unconfirmed, ...often } = seen
  expect(unconfirmed).toBeGreaterThan(0)
  for (const count of Object.values(often)) expect(count).toBeGreaterThan(3)
}, 120_000)

test('closing ends all of them, whatever is under way, and starts nothing after it', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(plan, { maxLength: 6 }),
      fc.array(fc.tuple(desk, fc.nat(300)), { minLength: 1, maxLength: 8 }),
      async (plans, opens) => {
        const { clock, computer, rows, server, wrong } = madeUpWorld(socket.path, [...plans])
        const { desks } = server()
        await clock.until(desks.cleanUp())
        for (const [id, ms] of opens) {
          desks.open(id, new AbortController().signal).catch(() => undefined)
          await clock.pass(ms)
        }
        await clock.until(desks.close())
        expect([computer.processes.size, rows.open()]).toEqual([0, []])
        const { began } = computer
        const before = began.length
        await expect(desks.open('lead', new AbortController().signal)).rejects.toThrow('closing')
        await clock.pass(100_000)
        expect(began).toHaveLength(before)
        expect(wrong).toEqual([])
      },
    ),
    { numRuns: 60 },
  )
}, 60_000)
