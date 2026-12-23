import fc from 'fast-check'
import { expect, test } from 'vitest'
import { APP_REFRESH_EVERY_MS } from '@score/contract'
import { HttpError } from '../../src/errors.ts'
import { HOURLY, MIN, refreshDesk, type RefreshDesk } from './refresh-helpers.ts'

// RT.U3-5: two apps of one agent in one chat, under random openings, ticks, choices, failures, pauses and a clock that jumps.
// What must hold is read from the turns there are, not from `refresh.ts`.

const which = fc.constantFrom(0, 1)
const act = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('open' as const), app: which, windows: fc.constantFrom(1, 2, 3) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('press' as const), app: which }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant('tick' as const), minutes: fc.constantFrom(1, 5, 10, 61, 61, 61) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('jump' as const), minutes: fc.constantFrom(-300, -61, -5, 3000) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('begin' as const) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('turn' as const) }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant('end' as const), ok: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('choose' as const), app: which, how: fc.constantFrom('never' as const, 'on_open' as const, 'on_open' as const, HOURLY, HOURLY) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constantFrom('delete' as const, 'undelete' as const, 'undelete' as const, 'runJob' as const, 'removeJob' as const, 'enableJob' as const), app: which }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constantFrom('pause' as const, 'hold' as const), on: fc.constantFrom(true, false, false) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('look' as const), app: which }) },
) // prettier-ignore
type Act = typeof act extends fc.Arbitrary<infer T> ? T : never

const seen = { opened: 0, ticked: 0, refused: 0, deleted: 0, waited: 0 }

/** A refusal is an answer; anything else that is thrown is a fault. */
const allowed = async (work: () => Promise<unknown>) =>
  work().catch((error: unknown) => {
    if (!(error instanceof HttpError)) throw error
  })

async function play(
  d: RefreshDesk,
  ids: string[],
  one: Act,
  running: string[],
  gone: Set<string>,
  jobs: Map<string, string>,
) {
  const { apps, workflows } = d
  const id = 'app' in one ? ids[one.app]! : ''
  const job = id && !gone.has(id) ? d.job(id) : jobs.get(id)
  if (job) jobs.set(id, job)
  switch (one.do) {
    case 'open':
      return allowed(() =>
        Promise.all(Array.from({ length: one.windows }, () => apps.refresh(id, 'opened'))),
      )
    case 'press':
      return allowed(() => apps.refresh(id, 'asked'))
    case 'tick':
      d.clock.now += one.minutes * MIN
      return d.tick()
    case 'jump':
      d.clock.now += one.minutes * MIN
      return
    case 'begin': {
      const run = d.begin()
      if (run) running.push(run)
      return
    }
    case 'turn': {
      const run = d.begin()
      if (run) d.end(run)
      return
    }
    case 'end': {
      const run = running.shift()
      if (run) d.end(run, 'Said.', one.ok ? 'completed' : 'failed')
      return
    }
    case 'choose':
      return allowed(() => d.choose(id, one.how))
    case 'delete':
      return allowed(async () => {
        await apps.remove(id)
        gone.add(id)
      })
    case 'undelete':
      gone.delete(id)
      return allowed(() => apps.undelete(id))
    case 'runJob':
      return job ? allowed(() => workflows.runRoutine(job)) : undefined
    case 'removeJob':
      return job ? allowed(() => workflows.deleteRoutine(job)) : undefined
    case 'enableJob':
      return job ? allowed(() => workflows.patchRoutine(job, { enabled: true })) : undefined
    case 'pause':
      return d.pause(one.on)
    case 'hold':
      d.held.why = one.on ? 'Something is unclear.' : null
      return
    case 'look':
      return allowed(async () => {
        await d.send('GET', '/api/apps')
        await d.send('GET', `/api/apps/${id}/versions/1/page?still=1`)
        return [apps.read(id), apps.data(id)]
      })
  }
}

test('U3-5b, U3-5c: an app has one refresh at a time, opening starts one in 15 minutes, only a schedule or a person starts one, and none for a deleted app', async () => {
  const d = refreshDesk()
  await fc.assert(
    fc.asyncProperty(
      fc.array(act, { minLength: 10, maxLength: 50 }),
      fc.constantFrom('on_open' as const, HOURLY, HOURLY),
      async (acts, how) => {
        const ids = [await d.make(how, 'one'), await d.make(HOURLY, 'two')]
        const running: string[] = []
        const gone = new Set<string>()
        /** Also of an app that is deleted: its job could still be run or turned on. */
        const jobs = new Map<string, string>()
        /** When an opening last started a turn of each app, by the server's clock. */
        const openedAt = new Map<string, number>()
        let paused = false
        try {
          for (const one of acts) {
            const before = d.turns().length
            const modes = ids.map((id) => (gone.has(id) ? null : d.apps.read(id).refresh))
            if (one.do === 'pause') paused = one.on
            await play(d, ids, one, running, gone, jobs)
            const turns = d.turns()
            for (const id of ids) {
              const mine = turns.filter(({ input }) => input.includes(id))
              const open = mine.filter(({ state }) => state === 'pending' || state === 'active')
              expect(open.length, 'at once').toBeLessThanOrEqual(1)
            }
            for (const turn of turns.slice(before)) {
              const id = ids.find((each) => turn.input.includes(each))!
              expect(id, 'a turn of an app of an earlier story, which is deleted').toBeDefined()
              const mode = modes[ids.indexOf(id)]
              expect(gone.has(id), 'deleted').toBe(false)
              expect([paused, d.held.why]).toEqual([false, null])
              expect(['open', 'press', 'tick', 'runJob']).toContain(one.do)
              if (one.do === 'open') {
                expect(mode).toBe('on_open')
                const at = openedAt.get(id)
                if (at !== undefined)
                  expect(Math.abs(d.clock.now - at)).toBeGreaterThanOrEqual(APP_REFRESH_EVERY_MS)
                openedAt.set(id, d.clock.now)
                seen.opened++
              } else if (one.do === 'tick') {
                expect(mode).toMatchObject({ job: d.job(id) })
                seen.ticked++
              }
            }
            if (one.do === 'open' && turns.length === before) seen.refused++
            seen.deleted += gone.size
            seen.waited += Number(
              d.db.sqlite.prepare('SELECT count(*) AS n FROM room_queue').get()!['n'],
            )
            expect(d.errors).toEqual([])
          }
        } finally {
          // Nothing of this story is left for the next one.
          d.pause(false)
          d.held.why = null
          for (const id of ids) if (!gone.has(id)) await d.apps.remove(id)
          for (let run = running.pop(); run; run = running.pop()) d.end(run)
          for (let run = d.begin(); run; run = d.begin()) d.end(run)
          await d.tick()
        }
      },
    ),
    { numRuns: 80 },
  )
  // Otherwise the property said little.
  for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(20)
}, 120_000)
