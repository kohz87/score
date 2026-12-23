import { APP_VERSIONS_MAX, type AppVersion } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { stepsFor, type Act, type Versions } from '../../src/apps/versions.ts'
import { HttpError } from '../../src/errors.ts'
import { desk, type Desk } from './helpers.ts'

// RT.U3-6: at 50 versions a new one takes the place of the oldest declined one. An accepted or a waiting one never goes by
// itself.

const propose = (server: Desk, id: string, html: string) =>
  server.apps.propose(id, { html, agentId: 'designer', runId: null, note: '' })

/** An app with 50 versions, of which the named ones are an agent's that were declined. */
async function full(server: Desk, declined: readonly number[]): Promise<string> {
  const { id } = await server.apps.create(server.put('timer.html', '1'))
  for (let n = 2; n <= APP_VERSIONS_MAX; n++)
    if (declined.includes(n)) {
      await propose(server, id, String(n))
      await server.apps.decide(id, n, 'decline')
    } else await server.apps.saveVersion(id, server.put('timer.html', String(n)))
  return id
}
const numbers = (server: Desk, id: string) =>
  server.apps.read(id).versions.map(({ n }) => n).sort((a, b) => a - b) // prettier-ignore
const upTo = (last: number, without: readonly number[]) =>
  Array.from({ length: last }, (_, i) => i + 1).filter((n) => !without.includes(n))

test('at 50 versions the oldest declined one makes room, for a person and for an agent', async () => {
  const server = desk()
  const id = await full(server, [4, 9])
  await server.apps.saveVersion(id, server.put('timer.html', 'more'))
  expect(numbers(server, id)).toEqual(upTo(51, [4]))
  await propose(server, id, 'mine')
  expect(numbers(server, id)).toEqual(upTo(52, [4, 9]))
  expect(server.apps.read(id)).toMatchObject({ version: 51, waiting: 52 })
  // Nothing declined is left, and what waits doesn't go for another.
  await expect(propose(server, id, 'other')).rejects.toMatchObject({ status: 409 })
  await expect(server.apps.saveVersion(id, server.put('timer.html', 'last'))).rejects.toMatchObject(
    { status: 409 },
  )
  expect(numbers(server, id)).toEqual(upTo(52, [4, 9]))
})

test('the only declined one makes room also when it is the newest, and when a person goes back to it', async () => {
  const server = desk()
  const id = await full(server, [50])
  const app = await server.apps.decide(id, 50, 'restore')
  expect(app).toMatchObject({ version: 51 })
  expect(app.versions[0]).toMatchObject({ n: 51, note: 'Back to version 50' })
  expect(server.apps.page(id, 51)).toBe('50')
  expect(numbers(server, id)).toEqual(upTo(51, [50]))
})

const state = fc.constantFrom<AppVersion['state']>('accepted', 'declined')
const versions = fc
  .record({
    states: fc.array(state, { minLength: APP_VERSIONS_MAX - 3, maxLength: APP_VERSIONS_MAX }),
    gaps: fc.array(fc.integer({ min: 1, max: 3 }), { minLength: 50, maxLength: 50 }),
    allAccepted: fc.boolean(),
    waits: fc.boolean(),
    pick: fc.nat(),
  })
  .map(({ states, gaps, allAccepted, waits, pick }): Versions => {
    let n = 0
    const all = states.map((drawn, i) => {
      n += gaps[i]!
      const one = allAccepted ? 'accepted' : drawn
      const last = i === states.length - 1
      return { n, sha256: String(n), state: last && waits ? ('waiting' as const) : one }
    })
    if (!all.some((one) => one.state === 'accepted')) all[0]!.state = 'accepted'
    const accepted = all.filter((one) => one.state === 'accepted')
    return { all, current: accepted[pick % accepted.length]!.n }
  })
const act = fc.oneof(
  fc.record({ do: fc.constantFrom('save' as const, 'propose' as const), sha256: fc.constant('new') }),
  fc.record({ do: fc.constant('restore' as const), n: fc.nat() }),
) // prettier-ignore

test('U3-6d: there are never more than 50, only the oldest declined one goes by itself, and only when there is no room', () => {
  const seen = { made: 0, full: 0 }
  fc.assert(
    fc.property(versions, act, ({ all, current }, drawn) => {
      const one: Act = 'n' in drawn ? { ...drawn, n: all[drawn.n % all.length]!.n } : drawn
      const declined = all.filter(({ state: is }) => is === 'declined').map(({ n }) => n)
      const isFull = all.length === APP_VERSIONS_MAX
      try {
        const steps = stepsFor({ all, current }, one)
        if (!steps?.add) return
        const gone = steps.forget
        expect(gone).toBe(isFull ? Math.min(...declined) : undefined)
        expect(all.length + 1 - (gone === undefined ? 0 : 1)).toBeLessThanOrEqual(APP_VERSIONS_MAX)
        if (gone !== undefined) seen.made++
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        const undecided = one.do === 'restore' && all.some(({ n, state: is }) => n === one.n && is === 'waiting') // prettier-ignore
        expect(undecided || (isFull && declined.length === 0)).toBe(true)
        if (isFull) seen.full++
      }
    }),
    { numRuns: 500 },
  )
  for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(5)
})
