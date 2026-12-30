import fc from 'fast-check'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, expect, test } from 'vitest'
import type { DeskProxyDeps } from '../../../src/desks/proxy/desk-proxy.ts'
import { joinDesks, type JoinedDesks } from '../../../src/desks/desk-join.ts'
import { createFakeDesks } from '../../../src/desks/fake-desks.ts'
import { copyOf, engineSuite, realClock } from '../../score/engine-helpers.ts'
import { openRun } from '../../score/gate-helpers.ts'
import { madeUpDriver, type Answers, type Asked } from './made-up-driver.ts'
import { DESKTOP_LIMITS } from '../../../src/desks/desktop/types.ts'

// Whose hands are on a Linux desktop (decision 263), with the real lease and take-over; the box and what operates it are made up.

engineSuite()
const made: JoinedDesks[] = []
afterEach(async () => {
  for (const joined of made.splice(0)) await joined.close()
})
const never = new AbortController().signal
const SITE = 'https://any.example:443'

function world(plans: Answers[] = [], onAsked?: (asked: Asked) => void, late = 60) {
  const { db } = copyOf()
  const fake = createFakeDesks({ sharedOn: () => true, kindOf: () => 'desktop' })
  const drivers: ReturnType<typeof madeUpDriver>[] = []
  let way!: Pick<DeskProxyDeps, 'asked'>
  const joined = joinDesks({
    ...{ db, clock: realClock, nameOf: (id) => id, viewer: { connect: fake.screen } },
    desktopLimits: { ...DESKTOP_LIMITS, requestMs: late },
    keeper: fake.keeper,
    connect() {
      const driver = madeUpDriver(plans, onAsked)
      driver.state.typingMs = 5
      drivers.push(driver)
      return driver.socket
    },
    proxy(parts) {
      way = parts
      return { listen: () => Promise.resolve(), close: () => Promise.resolve() }
    },
    onError(error) {
      throw error
    },
  })
  made.push(joined)
  const part = joined.appPart(() => null)
  const user = openRun(db, 'r1', 'builder', 's-builder')
  const take = async () => {
    const result = await joined.screens.botScreenTake('builder', 'me')
    if (!result.ok) throw new Error(result.message)
    return () => joined.screens.botScreenHandBack('builder', 'me', result.takeoverId)
  }
  return { joined, part, user, take, drivers, asked: (id: string) => way.asked(id, SITE) }
}

const meanwhile = fc.record({ after: fc.nat(25), plan: fc.constantFrom<Answers>('good', 'late') })
test('NEW LD-10: nothing of an agent happens on its desktop while a person has it, whenever they take it, also what came late', async () => {
  let taken = 0
  let hung = 0
  await fc.assert(
    fc.asyncProperty(fc.array(meanwhile, { minLength: 1, maxLength: 3 }), async (turns) => {
      let person = false
      const wrong: string[] = []
      const { joined, part, user, take, drivers } = world(
        turns.map(({ plan }) => plan),
        ({ tool }) => void (person && wrong.push(tool)),
      )
      await part.open('builder', user, never)
      for (const { after } of turns) {
        const long = part
          .operate('builder', user, never, (step) => step.desktop.type('ä'.repeat(400), step))
          .catch((error: unknown) => error)
        await wait(after)
        const back = await take().catch((error: Error) => error.message)
        if (typeof back === 'string') {
          // It no longer answered, so it is off, and the person is told so (NEW DT-17).
          expect(back).toMatch(/didn’t answer in time|isn’t running/)
          expect(await long).toMatchObject({ why: 'late' })
          await expect.poll(() => joined.keeper.pathsOf('builder')).toBeNull()
          expect(await joined.keeper.endedBecause('builder')).toContain('didn’t answer in time')
          hung += 1
          await part.open('builder', user, never)
          continue
        }
        person = true
        // Nothing that was asked still goes on.
        expect(drivers.at(-1)?.openNow() ?? 0).toBe(0)
        expect(await part.operate('builder', user, never, () => Promise.resolve(1))).toBeNull()
        await long
        await wait(5)
        person = false
        taken += 1
        await back()
        const told = await part.operate('builder', user, never, (step) =>
          Promise.resolve(step.personWas),
        )
        expect(told).toEqual({ whole: true, answer: true })
      }
      expect(wrong).toEqual([])
      await part.stop('builder')
    }),
    { numRuns: 25 },
  )
  expect(taken).toBeGreaterThan(12)
  expect(hung).toBeGreaterThan(3)
}, 60_000)

test('NEW DT-17: a person who waits for a desktop that hangs is told why, as soon as it is off', async () => {
  const { joined, part, user } = world(['missing'], undefined, 300)
  await part.open('builder', user, never)
  const step = part
    .operate('builder', user, never, ({ desktop, ...step }) => desktop.look(step))
    .catch((error: unknown) => error)
  await wait(20)
  const from = performance.now()
  const answer = await joined.screens.botScreenTake('builder', 'me')
  expect(answer).toMatchObject({
    ...{ ok: false, code: 'unavailable' },
    message: expect.stringContaining('didn’t answer in time') as string,
  })
  expect(performance.now() - from).toBeLessThan(2000)
  expect(await step).toMatchObject({ why: 'late' })
  expect(joined.keeper.pathsOf('builder')).toBeNull()
})

test('NEW LD-11: Stop, or a person, ends long typing within two seconds', async () => {
  const { part, user, take, drivers } = world([], undefined, 12_000)
  await part.open('builder', user, never)
  const type = (signal: AbortSignal) =>
    part
      .operate('builder', user, signal, (step) => step.desktop.type('ä'.repeat(4000), step))
      .catch((error: unknown) => error)
  const stop = new AbortController()
  const first = type(stop.signal)
  await wait(100)
  let from = performance.now()
  stop.abort()
  expect(await first).toMatchObject({ why: 'stopped' })
  expect(performance.now() - from).toBeLessThan(2000)
  const typed = drivers[0]!.asked.length
  await wait(50)
  expect(drivers[0]!.asked).toHaveLength(typed)

  const second = type(never)
  await wait(100)
  from = performance.now()
  const back = await take()
  expect(performance.now() - from).toBeLessThan(2000)
  expect(await second).toMatchObject({ why: 'stopped' })
  await back()
})

test('a desktop has no way to the web, not even while a person has it', async () => {
  const { part, user, take, asked } = world()
  await part.open('builder', user, never)
  expect(await asked('builder')).toBe(false)
  const back = await take()
  expect(await asked('builder')).toBe(false)
  await back()
})

test('NEW DT-7: when Score can’t reach what operates a desktop, the desktop goes off, so its state is true', async () => {
  // As when a program of the box has taken the line before Score did.
  const { part, joined, user, drivers } = world(['ends'])
  await part.open('builder', user, never)
  const look = part.operate('builder', user, never, ({ desktop, ...step }) => desktop.look(step))
  await expect(look).rejects.toMatchObject({ why: 'gone' })
  await expect.poll(() => joined.keeper.pathsOf('builder')).toBeNull()
  expect(joined.keeper.state('builder')).toMatchObject({ state: 'off' })
  // The next one is a new desktop with a line of its own.
  await part.open('builder', user, never)
  const again = await part.operate('builder', user, never, ({ desktop, ...step }) => desktop.look(step)) // prettier-ignore
  expect([again?.whole, drivers.length]).toEqual([true, 2])
  await part.stop('builder')
  expect(joined.keeper.pathsOf('builder')).toBeNull()
})
