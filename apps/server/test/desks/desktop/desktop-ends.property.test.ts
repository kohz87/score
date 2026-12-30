import fc from 'fast-check'
import { setTimeout as wait } from 'node:timers/promises'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { ScreenKind } from '../../../src/desks/types.ts'
import { engineSuite } from '../../score/engine-helpers.ts'
import { GOOD, realSocket, shortFolder } from '../made-up.ts'
import { joinedDesktops } from './joined-desktop.ts'
import type { Answers } from './made-up-driver.ts'

// How a desktop goes off: by a person, by "Remove", or by itself, with the real keeper, lease and proxy.

engineSuite()
let socket: Awaited<ReturnType<typeof realSocket>>
beforeAll(async () => void (socket = await realSocket(shortFolder())))
afterAll(() => socket.close())

// Each look of the viewer at the disk takes a while here, as on a busy computer. The made-up time must not run on meanwhile.
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  const lstat = async (path: string) => {
    if (path !== '/') await wait(20)
    return real.lstat(path)
  }
  return { ...real, lstat }
})

const EVENTS = ['a step', 'a person takes it', 'a person gives it back', 'off', 'remove', 'crash', 'its line breaks', 'time', 'on'] as const // prettier-ignore

test('NEW DT-13, LD-24: no order of events opens the web to a desktop, also not while it goes off', async () => {
  const seen = new Map<string, number>()
  const story = fc.record({
    events: fc.array(fc.constantFrom(...EVENTS), { minLength: 2, maxLength: 9 }),
    slow: fc.boolean(),
    answers: fc.constantFrom<Answers>('good', 'missing'),
  })
  await fc.assert(
    fc.asyncProperty(story, async ({ events, slow, answers }) => {
      let kind: ScreenKind | null = 'desktop'
      const quietMs = slow ? Infinity : 20
      const boxes = Array.from({ length: 12 }, () => ({ ...GOOD, quietMs }))
      const s = joinedDesktops(socket.path, { boxes, answers: () => answers, kindOf: () => kind })
      const { keeper, joined, world } = s
      const { screens } = joined
      const under: Promise<unknown>[] = []
      const goes = (work: Promise<unknown>) => void under.push(work.catch(() => undefined))
      let taken: string | null = null
      await s.until(keeper.cleanUp())
      await s.open()
      // As the page of a person has it before there is anything to press.
      await s.watch()
      for (const event of ['a step', ...events]) {
        if (event === 'a step') goes(s.look())
        if (event === 'a person takes it')
          goes(
            screens
              .botScreenTake('builder', 'me')
              .then(
                (answer) => void (taken = 'ok' in answer && answer.ok ? answer.takeoverId : taken),
              ),
          )
        if (event === 'a person gives it back' && taken)
          goes(screens.botScreenHandBack('builder', 'me', taken))
        if (event === 'off') goes(keeper.stop('builder'))
        if (event === 'remove') {
          kind = null
          goes(keeper.stop('builder'))
        }
        if (event === 'crash') world.running()[0]?.end(12)
        if (event === 'its line breaks') s.drivers.at(-1)?.driver.end()
        if (event === 'time') await world.clock.pass(2000)
        if (event === 'on') {
          kind = 'desktop'
          goes(s.part.open('builder', s.user, new AbortController().signal))
        }
        for (let n = 0; n < 2; n += 1) {
          const status = await s.asks('builder')
          expect([0, 403], event).toContain(status)
          seen.set(String(status), (seen.get(String(status)) ?? 0) + 1)
          await world.clock.pass(150)
        }
      }
      await s.until(joined.close())
      await s.until(Promise.all(under))
      expect(s.web.connects).toEqual([])
      expect([s.errors, world.wrong]).toEqual([[], []])
    }),
    { numRuns: 60 },
  )
  for (const status of ['0', '403']) expect(seen.get(status), status).toBeGreaterThan(20)
}, 120_000)

test('a person who has a browser reaches the web, so the look above would see it', async () => {
  const s = joinedDesktops(socket.path, { kindOf: () => 'browser' })
  await s.until(s.keeper.cleanUp())
  await s.open()
  expect(await s.asks('builder')).toBe(403)
  await s.watch()
  // Not by the made-up clock: on a busy computer its time would be over before the made-up browser has answered.
  expect(await s.joined.screens.botScreenTake('builder', 'me')).toMatchObject({ ok: true })
  expect(await s.asks('builder')).toBe(200)
  await s.until(s.joined.close())
})

const ENDS = ['the line, then the box', 'the box, then the line', 'the box alone', 'the line alone', 'no answer', 'a wanted stop'] as const // prettier-ignore

const DRIVER_DIED = 'The program that operates the desktop ended by itself.'
const WHY: Record<(typeof ENDS)[number], string | null> = {
  'the line, then the box': DRIVER_DIED,
  'the box, then the line': DRIVER_DIED,
  'the box alone': DRIVER_DIED,
  'the line alone': 'The desktop ended by itself, or the program that operates it did.',
  'no answer':
    'The desktop didn’t answer in time, so Score turned it off. What was open on it is lost.',
  'a wanted stop': null,
}

test('NEW DT-15, LD-26: each end of a desktop by itself counts once, whichever part of it is seen first, and a wanted stop never', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...ENDS), { minLength: 1, maxLength: 6 }),
      async (ends) => {
        let answers: Answers = 'good'
        const s = joinedDesktops(socket.path, { requestMs: 25, answers: () => answers })
        const { keeper, world } = s
        await s.until(keeper.cleanUp())
        let crashes = 0
        for (const end of ends) {
          answers = end === 'no answer' ? 'missing' : 'good'
          await s.open()
          const look = s.look().then(
            () => 'seen',
            (error: { why: string }) => error.why,
          )
          expect(await look).toBe(end === 'no answer' ? 'late' : 'seen')
          // After no answer it is going already.
          const [box, driver] = [world.running()[0], s.drivers.at(-1)!.driver]
          const parts = {
            line: () => void driver.end(),
            box: () => box?.end(12),
          }
          const wanted = end === 'a wanted stop' ? keeper.stop('builder') : null
          const order = end === 'the box, then the line' || end === 'the box alone' ? ['box', 'line'] as const : ['line', 'box'] as const // prettier-ignore
          for (const part of end.endsWith('alone') ? order.slice(0, 1) : order) {
            parts[part]()
            await wait(1)
          }
          if (wanted) await s.until(wanted)
          if (!wanted) crashes += 1
          // Little time passes here: it would go off unused, or the crashes would be too long ago.
          const there = () =>
            keeper.state('builder').state === 'running' || world.rows.open().length > 0
          for (let n = 0; n < 300 && there(); n += 1) {
            await world.clock.pass(20)
            await wait(1)
          }
          await world.clock.pass(1000)
          const { state, reason } = keeper.state('builder')
          expect([end, state]).toEqual([end, crashes < 3 ? 'off' : 'unavailable'])
          const why = await keeper.endedBecause('builder')
          expect([end, why]).toEqual([end, WHY[end]])
          if (crashes < 3) continue
          expect(reason).toContain('third time in ten minutes')
          await expect(s.open()).rejects.toThrow('third time')
          break
        }
        await s.until(s.joined.close())
        expect([s.errors, world.wrong]).toEqual([[], []])
      },
    ),
    { numRuns: 40 },
  )
}, 120_000)

test('NEW DT-22: when memory ran out, the person who waits and the agent read that, though the line broke first', async () => {
  const s = joinedDesktops(socket.path, { answers: () => 'missing' })
  await s.until(s.keeper.cleanUp())
  await s.open()
  await s.watch()
  const step = s.look().catch((error: unknown) => error)
  await s.isAsked()
  const take = s.joined.screens.botScreenTake('builder', 'me')
  // Only one who waits already is told why; to one who comes later the desktop is just off.
  await vi.waitFor(() => expect(s.part.personDrives('builder')).toBe(true))
  s.drivers[0]!.driver.end()
  void s.world.clock.after(300).then(() => s.world.running()[0]!.end(137))
  const memory = expect.stringContaining('needed too much memory') as string
  expect(await s.until(take)).toMatchObject({ ok: false, message: memory })
  expect(await s.until(step)).toMatchObject({ why: 'gone', message: memory })
  await s.until(s.joined.close())
})

test('NEW DT-23: a person can take over while a program without a window starts, for which the driver waits 20 seconds', async () => {
  const s = joinedDesktops(socket.path, { answers: () => 'missing' })
  await s.until(s.keeper.cleanUp())
  await s.open()
  await s.watch()
  const start = s.part.operate('builder', s.user, new AbortController().signal, ({ desktop, ...step }) => desktop.open('quiet', [], step)) // prettier-ignore
  await s.isAsked()
  const take = s.joined.screens.botScreenTake('builder', 'me')
  // It waits for the program from here on: time that passed before would not count for it.
  await vi.waitFor(() => expect(s.part.personDrives('builder')).toBe(true))
  await s.world.clock.pass(20_000)
  const { driver, idOf } = s.drivers[0]!
  driver.write(`{"jsonrpc":"2.0","id":${idOf()},"result":{"content":[]}}\n`)
  expect(await take).toMatchObject({ ok: true })
  // It was told to end meanwhile, so the agent hears that a person came.
  expect(await start).toEqual({ whole: false })
  await s.until(s.joined.close())
})
