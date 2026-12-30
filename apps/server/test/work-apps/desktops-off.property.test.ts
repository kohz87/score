import fc from 'fast-check'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { TURNED_OFF } from '../../src/desks/desks.ts'
import { desktopUsers } from '../../src/engines/own-desktops.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { desktopsOff } from '../../src/http/desktops-off.ts'
import { removeDriver } from '../../src/http/linux-desktop.ts'
import { type ServerDesks } from '../../src/start-server-desks.ts'
import { storeProfile } from '../engines/engines-helpers.ts'
import { again, never, screens, use } from './world.ts'

vi.mock('../../src/desks/desktop/driver/made-up.ts', async (original) => {
  const real = await original<typeof import('../../src/desks/desktop/driver/made-up.ts')>()
  return { ...real, fakeDriver: () => real.fakeDriver(20) }
})

// LD-21, LD-22: "Remove" of what operates a desktop, at any moment of a coding agent's turn and of one of Score's own agents.

const what = fc.constantFrom('nothing', 'starts', 'a step runs', 'a person has it', 'on, unused')
const story = fc.record({
  ...{ coding: what, own: what, after: fc.nat(30) },
  /** Somebody presses once more meanwhile. */
  twice: fc.boolean(),
  restart: fc.boolean(),
  on: fc.constantFrom('atlas', 'helper'),
})
const seen = new Map<string, number>()
const count = (name: string) => seen.set(name, (seen.get(name) ?? 0) + 1)

/** An answer, or that there was none: nothing here may hang. */
const inTime = <T>(work: Promise<T>) =>
  Promise.race([work, wait(3000, 'it hangs' as const, { ref: false })])
const user = { agentId: 'helper', sessionId: 's-helper', runId: 'run-helper' }

test('it ends every desktop at once, tells the turns, and nothing is on again by itself', async () => {
  let s = await screens({ desktop: ['atlas'] })
  const { sqlite } = s
  storeProfile(s.db, 'helper', 'score')
  await fc.assert(
    fc.asyncProperty(story, async ({ coding, own, after, twice, restart, on }) => {
      sqlite.exec(
        "UPDATE coding_agents SET desktop = id = 'atlas'; UPDATE agent_profiles SET desktop = 1 WHERE id = 'helper'",
      )
      const partOf = (desks: ServerDesks) =>
        desks.make({ mayLeave: () => Promise.resolve(false), allowPort: () => false })
      const off = () =>
        desktopsOff({
          ...{ db: s.db, ingest: s.w.ingest, desks: s.desks, coding: { screens: s.made } },
          ...{ port: { engines: { listAgents: () => Promise.resolve([]) } } as unknown as EnginePort }, // prettier-ignore
          ...{ endScreen: undefined, onError: (error) => s.errors.push(error) },
        })
      let part = partOf(s.desks)
      const turn = s.begin()!
      const asked: Promise<unknown>[] = []
      const step = () =>
        part.operate('helper', user, never, (on) => on.desktop.type('ä'.repeat(2000), on))
      const open = () => part.open('helper', user, never)
      const take = async (id: string) => {
        // As their page does before there is anything to press.
        await s.desks.screens.botScreenStatus(id, 'me')
        const taken = await s.desks.screens.botScreenTake(id, 'me')
        expect(taken).toMatchObject({ ok: true })
      }

      if (coding !== 'nothing' && coding !== 'starts') await use(turn, 'look')
      if (own !== 'nothing' && own !== 'starts') await open()
      if (coding === 'a person has it') await take('atlas')
      if (own === 'a person has it') await take('helper')
      if (coding !== 'nothing' && coding !== 'on, unused')
        asked.push(use(turn, coding === 'starts' ? 'open_app' : 'type', coding === 'starts' ? { path: '/' } : { text: 'ä'.repeat(2000) })) // prettier-ignore
      if (own === 'starts') asked.push(open().catch((error: unknown) => error))
      if (own === 'a step runs') asked.push(step().catch((error: unknown) => error))
      if (own === 'a person has it') asked.push(part.waitForAgent('helper', never))
      count('coding: ' + coding)
      count('own: ' + own)
      await wait(after)

      const removals = [removeDriver(s.desks.driver, off())]
      // From the press on nothing starts.
      expect(part.unready('desktop')).not.toBeNull()
      if (twice) removals.push(removeDriver(s.desks.driver, off()))
      expect(await inTime(Promise.all(removals))).not.toBe('it hangs')
      const isOff = () => {
        expect(desktopUsers(sqlite)).toEqual([])
        expect(s.desks.running()).toEqual([])
        expect(s.begin()).toBeNull()
      }
      isOff()
      // The page of a person who had it asks again and again, and hears that it is off.
      for (const id of ['atlas', 'helper'])
        expect(await s.desks.screens.botScreenStatus(id, 'me')).not.toMatchObject({ state: 'human' }) // prettier-ignore
      for (const answer of asked) expect(await inTime(answer)).not.toBe('it hangs')
      // The turns go on without it, and are told so.
      expect(await inTime(use(turn, 'look'))).toMatchObject({
        failed: true,
        text: 'A person removed this desktop or switched it off meanwhile. Go on without it.',
      })
      await expect(open()).rejects.toThrow(TURNED_OFF)
      expect(await inTime(turn.end())).toBeUndefined()

      // Set up again, and after a restart of Score, all of them stay off.
      const setUp = async () => {
        s.desks.driver.fetch()
        await expect.poll(() => s.desks.driver.now().state, { interval: 5 }).toBe('ready')
      }
      await setUp()
      isOff()
      if (restart) {
        s = await again(s)
        part = partOf(s.desks)
        isOff()
      }
      await expect(open()).rejects.toThrow(TURNED_OFF)
      // Until the person turns one on: that one, and no other.
      sqlite.exec(`UPDATE ${on === 'atlas' ? 'coding_agents' : 'agent_profiles'} SET desktop = 1 WHERE id = '${on}'`) // prettier-ignore
      const next = s.begin()
      expect(next !== null).toBe(on === 'atlas')
      if (next) expect((await use(next, 'look')).failed).toBeUndefined()
      else await open()
      expect(s.desks.running()).toEqual([on])
      expect(s.errors).toEqual([])
      await next?.end()
      await part.stop('helper')
      if (s.desks.driver.now().state !== 'ready') await setUp()
    }),
    { numRuns: 40, endOnFailure: true },
  )
  await s.close()
  for (const [name, times] of seen) expect(times, name).toBeGreaterThan(1)
  expect(seen.size).toBe(10)
}, 120_000)
