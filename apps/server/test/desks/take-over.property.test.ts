import type { BotInputEvent } from '@score/contract'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { MadeUpClock, realWork } from '../score/docker-made-up.ts'
import {
  deskFolder,
  everythingIn,
  rowsOf,
  scoreWorld,
  takeOverDb,
  takeOverServer,
} from './made-up-screen.ts'

// R6-7a, R6-7b, R6-7c: two people and two agents at one desk of Score's, in random orders, with crashes of the desk and of
// Score. The viewer, the take-over, the lease and the table are the real ones.

// The viewer asks the real disk who owns the socket.
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  const lstat = (path: string) => {
    const look = real.lstat(path)
    const done = () => realWork.delete(look)
    realWork.add(look)
    look.then(done, done)
    return look
  }
  return { ...real, lstat }
})

let folder: Awaited<ReturnType<typeof deskFolder>>
beforeAll(async () => {
  // A Score that dies in a story leaves its sweep behind, which a real one can't: after five real seconds it reached into
  // the table of a later story. The stories sweep by hand.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  folder = await deskFolder()
})
afterAll(() => {
  vi.useRealTimers()
  folder.close()
})

const PASSWORD = 'Zq7#made-up-Pw'
const TYPED: BotInputEvent[] = [...PASSWORD].flatMap((letter) => [
  { k: 'key', keysym: letter.codePointAt(0)!, down: true },
  { k: 'key', keysym: letter.codePointAt(0)!, down: false },
])
/** The page closes in the middle of a letter. */
const HALF: BotInputEvent[] = [{ k: 'key', keysym: 0x51, down: true }, { k: 'pointer', x: 1, y: 1, buttons: 1 }] // prettier-ignore

const who = fc.constantFrom('me', 'you')
const step = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: fc.constant('take'), who }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('type', 'half'), who, stolen: fc.boolean() }) }, // prettier-ignore
  {
    weight: 6,
    arbitrary: fc.record({ do: fc.constantFrom('beat', 'give back', 'give back', 'look'), who }),
  },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('call'), ms: fc.constantFrom(0, 2000, 40_000), deaf: fc.nat(9), stop: fc.boolean() }) }, // prettier-ignore
  { weight: 4, arbitrary: fc.record({ do: fc.constant('pass'), ms: fc.constantFrom(0, 1000, 6000, 40_000, 400_000, 1_900_000) }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: fc.constantFrom('desk ends', 'Score stops', 'Score dies') }) }, // prettier-ignore
)
interface Step {
  do: string
  who?: string
  stolen?: boolean
  ms?: number
  deaf?: number
  stop?: boolean
}
const seen = { taken: 0, refused: 0, sent: 0, lost: 0, called: 0, given: 0, restarts: 0 }

async function story(db: ScoreDb, steps: Step[]) {
  db.sqlite.exec('DELETE FROM bot_takeovers')
  const clock = new MadeUpClock()
  const wrong: string[] = []
  const open = new Set<Promise<unknown>>()
  const follow = (work: Promise<unknown>) => {
    open.add(work)
    void work.finally(() => open.delete(work))
  }
  let on = true
  let acting = 0
  const start = () => {
    const world = scoreWorld(clock, () => on)
    return { ...takeOverServer({ db, paths: folder.paths, clock, world, running: () => on }), lease: world.own! } // prettier-ignore
  }
  let server = start()
  let ids: Record<string, string> = {}

  /** Nobody drives while an agent's step runs, and every key came from a person's time. */
  const look = () => {
    if (acting > 0 && server.lease.lease('builder').holder === 'human') wrong.push('two drivers')
    for (const { lease } of server.input.splice(0))
      if (lease.holder !== 'human') wrong.push('input without a take-over')
  }
  const passing = async (ms: number) => {
    // The sweep runs every five seconds; for long times a coarser one is enough.
    const piece = Math.max(5000, ms / 20)
    for (let left = ms; left >= 0; left -= piece) {
      await clock.pass(Math.min(left, piece))
      await server.takeovers.tick()
      look()
    }
  }

  for (const one of steps) {
    const { takeovers, screens, lease } = server
    const person = one.who ?? 'me'
    const id = ids[one.stolen ? (person === 'me' ? 'you' : 'me') : person] ?? 'none'
    if (one.do === 'take') {
      follow(
        takeovers.take('builder', person).then((result) => {
          seen[result.ok ? 'taken' : 'refused'] += 1
          if (result.ok) ids[person] = result.control.takeoverId
        }),
      )
      await passing(0)
    } else if (one.do === 'type' || one.do === 'half') {
      const result = await screens.input('builder', person, id, one.do === 'type' ? TYPED : HALF)
      seen[result] += 1
      if (result === 'sent' && one.stolen) wrong.push('another session’s take-over was used')
    } else if (one.do === 'beat') takeovers.heartbeat('builder', person, id)
    else if (one.do === 'give back') {
      if (await takeovers.handBack('builder', person, id)) seen.given += 1
    } else if (one.do === 'look') {
      const frame = await screens.frame('builder', person)
      const { holder } = lease.lease('builder')
      const control = screens.control('builder')
      if ('png' in frame && holder === 'human' && control?.owner !== person)
        wrong.push('somebody else saw it')
    } else if (one.do === 'call') {
      const stop = new AbortController()
      // A step dies with its Score. Here the promise of a dead one goes on, and may even begin later: it is nobody's step.
      const alive = () => server.lease === lease
      follow(
        lease
          .act('builder', stop.signal, async ({ signal }) => {
            if (!alive()) return
            seen.called += 1
            acting += 1
            look()
            try {
              // One in ten hears no signal, for a while.
              const deaf = one.deaf === 0
              await clock.sleep(one.ms!, deaf ? new AbortController().signal : signal)
            } finally {
              look()
              if (alive()) acting -= 1
            }
          })
          .catch(() => undefined),
      )
      await clock.pass(0)
      if (one.stop) stop.abort(new Error('stopped'))
    } else if (one.do === 'pass') await passing(one.ms!)
    else if (one.do === 'desk ends') {
      on = false
      server.deskEnds()
      await passing(6000)
      on = true
    } else {
      seen.restarts += 1
      if (one.do === 'Score stops') await clock.until(server.takeovers.close())
      else await passing(0)
      // Its steps end with it, and so do its waits.
      await clock.pass(60_000)
      server.screens.close()
      look()
      server = start()
      acting = 0
      ids = {}
    }
    look()
  }
  // Nobody comes back: all of it ends by itself.
  await passing(3 * 60 * 60_000)
  await server.takeovers.tick()
  expect(wrong).toEqual([])
  expect(server.lease.lease('builder').holder).toBe('agent')
  expect(rowsOf(db).filter(({ state }) => state !== 'ended')).toEqual([])
  expect(open.size).toBe(0)
  const all = everythingIn(db)
  expect(all).not.toContain(PASSWORD)
  expect(all).not.toContain('keysym')
  await server.takeovers.close()
  server.screens.close()
}

test('one driver at most, input only from the one who took over, every take-over ends, nothing typed is kept', async () => {
  const db = takeOverDb()
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 25 }), (steps) => story(db, steps)),
    { numRuns: 300 },
  )
  for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(5)
}, 60_000)
